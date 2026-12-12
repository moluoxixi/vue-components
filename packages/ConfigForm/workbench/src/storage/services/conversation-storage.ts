import type { ChatStorage } from '@moluoxixi/ai-chat'
import type { StorageAdapter } from '../types'
import { WorkspaceStorageError } from '@moluoxixi/config-form-model'

interface Session {
  id: string
  conflictCopy?: true
}

interface History {
  revision?: string
  activeId: string
  sessions: Session[]
}

interface Snapshot {
  local: History | null
  stored: History | null
  copies: Map<string, string>
}

function same(a?: Session, b?: Session): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}

function mergeHistory(base: Snapshot, next: History, remote: History | null) {
  const copies = new Map(base.copies)
  const previous = new Map(base.local?.sessions.map(item => [item.id, item]))
  const stored = new Map(remote?.sessions.map(item => [item.id, item]))
  const added: Session[] = []
  let conflict = false
  function mapped(item: Session): Session {
    const id = copies.get(item.id)
    return id ? { ...item, id, conflictCopy: true } : item
  }

  // Only apply local edits. Leave sessions created, archived or removed in other tabs alone.
  for (const item of next.sessions) {
    const old = previous.get(item.id)
    previous.delete(item.id)
    if (same(item, old))
      continue
    let updated = mapped(item)
    const current = stored.get(updated.id)
    if (same(current, updated))
      continue
    if (!same(current, old && mapped(old))) {
      // Keep the other tab's ID stable and keep editing our copy on subsequent autosaves.
      copies.set(item.id, crypto.randomUUID())
      updated = mapped(item)
      conflict = true
    }
    if (stored.has(updated.id))
      stored.set(updated.id, updated)
    else
      added.push(updated)
  }
  for (const item of previous.values()) {
    const old = mapped(item)
    if (!stored.has(old.id) || same(stored.get(old.id), old))
      stored.delete(old.id)
    else
      conflict = true
    copies.delete(item.id)
  }

  const sessions = [...added, ...stored.values()]
  const preferred = copies.get(next.activeId) ?? next.activeId
  const activeId = sessions.some(item => item.id === preferred) ? preferred : sessions[0]?.id ?? ''
  return { value: { activeId, sessions, revision: crypto.randomUUID() }, copies, conflict }
}

export function createConversationStorage(
  ensureStorage: () => Promise<Pick<StorageAdapter, 'records'>>,
  onConflict: (key: string) => void,
): ChatStorage {
  const snapshots = new Map<string, Snapshot>()
  return {
    async read(key) {
      const { records } = await ensureStorage()
      const stored = await records.get<History>('conversations', key)
      snapshots.set(key, { stored, local: stored, copies: new Map() })
      return stored ? JSON.stringify(stored) : null
    },
    async write(key, data) {
      const base = snapshots.get(key)
      if (!base)
        throw new WorkspaceStorageError('STORAGE_INVALID', 'Load the conversation before editing it.')
      const { records } = await ensureStorage()
      const next: History = JSON.parse(data)
      let remote = base.stored
      for (let attempt = 0; ; attempt++) {
        const { value, copies, conflict } = mergeHistory(base, next, remote)
        try {
          await records.write('conversations', [{ key, value, expectedRevision: remote?.revision ?? null }])
        }
        catch (error) {
          if (attempt >= 2 || !(error instanceof WorkspaceStorageError) || error.code !== 'STORAGE_CONFLICT')
            throw error
          remote = await records.get<History>('conversations', key)
          continue
        }
        snapshots.set(key, { local: next, stored: value, copies })
        if (conflict)
          onConflict(key)
        return
      }
    },
  }
}
