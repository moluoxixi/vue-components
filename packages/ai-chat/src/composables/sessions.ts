import type { ChatSession, ChatSessionOptions, ChatTurn } from '../types'
import { computed, reactive, ref, shallowRef } from 'vue'

export function useChatSessions<Turn extends ChatTurn, Draft, Pending>(options: ChatSessionOptions<Turn, Draft, Pending>) {
  type Session = ChatSession<Turn, Draft, Pending>
  let key = options.key
  const sessions = shallowRef<Session[]>([])
  const activeId = ref('')
  const ready = ref(false)
  let loadGeneration = 0
  let writing: Promise<void> | undefined
  let persisted = { data: '' }
  const saveErrors = new Map<string, unknown>()

  function snapshot(): string {
    return JSON.stringify({ activeId: activeId.value, sessions: options.serialize?.(sessions.value) ?? sessions.value })
  }

  function create(): string {
    const record = reactive({ id: crypto.randomUUID(), created: Date.now(), turns: [], draft: options.newDraft(), pending: [] }) as Session
    sessions.value = [record, ...sessions.value]
    activeId.value = record.id
    return record.id
  }

  function selectAvailable(preferredId?: string): void {
    const available = sessions.value.filter(item => !item.archived)
    const next = available.find(item => item.id === preferredId) ?? available[0]
    activeId.value = next?.id ?? create()
  }

  function restore(nextKey = key): Promise<void> {
    const generation = ++loadGeneration
    key = nextKey
    ready.value = false
    sessions.value = []
    create()

    function apply(value: string | null): void {
      if (generation !== loadGeneration)
        return
      const state = JSON.parse(value ?? '{}') as { activeId?: string, sessions?: Session[] }
      sessions.value = Array.isArray(state.sessions)
        ? state.sessions.filter(item => item?.id && item.draft && Array.isArray(item.turns) && Array.isArray(item.pending)).map((item) => {
            for (const turn of item.turns) {
              if (turn.state === 'working')
                turn.state = 'stopped'
            }
            return reactive(item) as Session
          })
        : []
      selectAvailable(state.activeId)
      persisted = { data: snapshot() }
      ready.value = true
    }

    function failed(): void {
      if (generation === loadGeneration)
        options.onStorageError?.()
    }

    const read = () => options.storage?.read(nextKey) ?? null
    if (writing)
      return writing.then(read).then(apply).catch(failed)
    try {
      const value = read()
      if (typeof value === 'string' || value === null)
        apply(value)
      else
        return value.then(apply).catch(failed)
    }
    catch { failed() }
    return Promise.resolve()
  }

  function select(id: string): void {
    if (sessions.value.some(item => item.id === id && !item.archived))
      activeId.value = id
  }

  function setArchived(id: string, archived: boolean): void {
    const session = sessions.value.find(item => item.id === id)
    if (!session)
      return
    session.archived = archived
    if (archived && activeId.value === id)
      selectAvailable()
  }

  function remove(id: string): void {
    sessions.value = sessions.value.filter(item => item.id !== id)
    if (activeId.value === id)
      selectAvailable()
  }

  function save(): Promise<void> {
    if (!ready.value || !options.storage)
      return Promise.resolve()
    const storage = options.storage
    const target = key
    const baseline = persisted
    function failed(error: unknown): void {
      saveErrors.set(target, error)
      if (key === target)
        options.onStorageError?.()
    }
    try {
      const data = snapshot()
      // Compare after preceding writes settle, including edits followed immediately by undo.
      const write = () => {
        if (data === baseline.data && !saveErrors.has(target))
          return
        return storage.write(target, data)
      }
      function saved(): void {
        baseline.data = data
        saveErrors.delete(target)
      }
      const result = writing ? writing.then(write) : write()
      if (result === undefined) {
        saved()
        return Promise.resolve()
      }
      const pending = Promise.resolve(result).then(saved, failed)
      writing = pending
      void pending.then(() => {
        if (writing === pending)
          writing = undefined
      })
      return pending
    }
    catch (error) { failed(error) }
    return Promise.resolve()
  }

  async function flush(): Promise<void> {
    await writing
    if (saveErrors.size)
      throw saveErrors.values().next().value
  }

  void restore()
  const current = computed(() => sessions.value.find(item => item.id === activeId.value)!)
  return { sessions, current, activeId, ready, restore, create, select, setArchived, remove, save, flush }
}
