import type { WorkspaceBucket, WorkspaceRecord, WorkspaceRecordPage, WorkspaceRecords, WorkspaceRecordStore } from '../types'
import { projectSurfaceSchema } from '../../schemas'
import { projectManifestKey } from './project-keys'
import { WorkspaceStorageError } from './storage-error'

export const WORKSPACE_RECORD_PREFIX = 'workspace-record:'
export const WORKSPACE_BUCKETS = ['templates', 'conversations', 'preferences'] as const

const credentialKey = /^(?:api[-_]?key|authorization|password|secret|credential|accessToken|refreshToken|connectionString)$/iu

function invalid(message: string): never {
  throw new WorkspaceStorageError('STORAGE_INVALID', message)
}

function recordObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    invalid('Expected workspace record data.')
  return value as Record<string, unknown>
}

function bucketPrefix(bucket: WorkspaceBucket): string {
  if (!WORKSPACE_BUCKETS.includes(bucket))
    invalid('Unknown workspace record category.')
  return `${WORKSPACE_RECORD_PREFIX}${bucket}:`
}

export function workspaceRecordKey(bucket: WorkspaceBucket, key: string): string {
  if (typeof key !== 'string' || !key.trim() || key.length > 512 || key.includes('\0'))
    invalid('Workspace record identifier is invalid.')
  return bucketPrefix(bucket) + encodeURIComponent(key)
}

export function parseWorkspaceRecordKey(key: string): { bucket: WorkspaceBucket, id: string } {
  const bucket = WORKSPACE_BUCKETS.find(bucket => key.startsWith(bucketPrefix(bucket)))
  if (!bucket)
    invalid('Unknown workspace record category.')
  const id = decodeURIComponent(key.slice(bucketPrefix(bucket).length))
  if (workspaceRecordKey(bucket, id) !== key)
    invalid('Workspace record identifier is not canonical.')
  return { bucket, id }
}

export function assertWorkspaceRecordValue(bucket: WorkspaceBucket, key: string, value: unknown): void {
  workspaceRecordKey(bucket, key)
  function visit(value: unknown, depth: number): void {
    if (depth > 96)
      invalid('Workspace record nesting exceeds the supported limit.')
    if (value === null || typeof value === 'boolean' || typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)))
      return
    if (!value || typeof value !== 'object' || (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype))
      invalid('Workspace records must contain JSON data.')
    for (const [name, child] of Object.entries(value)) {
      if (['__proto__', 'prototype', 'constructor'].includes(name) || (bucket === 'preferences' && credentialKey.test(name)))
        invalid('This field cannot be stored in workspace records.')
      visit(child, depth + 1)
    }
  }
  if (bucket === 'preferences') {
    if (credentialKey.test(key.split(/[.:/]/u).at(-1)!))
      invalid('Credentials must be configured on the server.')
    if (key.startsWith('config-form.ai-chat.model:')) {
      const choice = recordObject(value)
      if (typeof choice.profile !== 'string' || typeof choice.model !== 'string'
        || Object.keys(choice).some(name => !['profile', 'model', 'reasoning'].includes(name))
        || (choice.reasoning !== undefined && typeof choice.reasoning !== 'string')) {
        invalid('Invalid model preference.')
      }
    }
  }
  if (bucket === 'templates') {
    const entry = recordObject(value)
    const manifest = recordObject(entry.manifest)
    const preview = recordObject(manifest.preview)
    const related = entry.relatedSurfaces ?? []
    if (manifest.id !== key || !key.startsWith('custom-') || !Array.isArray(related))
      invalid('Stored template identifier is invalid.')
    const surfaces = [entry.surface, ...related].map(surface => projectSurfaceSchema.safeParse(surface))
    const ids = surfaces.flatMap(surface => surface.success ? [surface.data.id] : [])
    if (ids.length !== surfaces.length || new Set(ids).size !== ids.length || !ids.includes(String(preview.surfaceId)))
      invalid('Stored template has an invalid page or preview reference.')
  }
  if (bucket === 'conversations') {
    const entry = recordObject(value)
    if (!Array.isArray(entry.sessions) || typeof entry.activeId !== 'string' || (entry.revision !== undefined && typeof entry.revision !== 'string'))
      invalid('Invalid Agent history.')
    const ids = entry.sessions.map((session: unknown) => {
      const item = recordObject(session)
      if (typeof item.id !== 'string' || !Number.isFinite(item.created)
        || !Array.isArray(item.turns) || !Array.isArray(item.pending) || !item.draft) {
        invalid('Invalid Agent session.')
      }
      return item.id
    })
    if (new Set(ids).size !== ids.length || (ids.length > 0 && !ids.includes(entry.activeId)))
      invalid('Invalid Agent session reference.')
  }
  visit(value, 0)
}

export function createWorkspaceRecords(store: WorkspaceRecordStore): WorkspaceRecords {
  return {
    get: (bucket, key) => store.getItem(workspaceRecordKey(bucket, key)),
    async list<T>(bucket: WorkspaceBucket, query: { after?: string, limit?: number } = {}): Promise<WorkspaceRecordPage<T>> {
      const prefix = bucketPrefix(bucket)
      const limit = query.limit ?? 100
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 250)
        invalid('Workspace page size must be between 1 and 250.')
      const after = query.after === undefined ? undefined : workspaceRecordKey(bucket, query.after)
      const keys = await store.keys({ prefix, after, limit: limit + 1 })
      const page = keys.slice(0, limit)
      const values = await store.getItems<T>(page)
      return {
        records: page.flatMap(key => values[key] == null ? [] : [{ key: parseWorkspaceRecordKey(key).id, value: values[key] }]),
        ...(keys.length > limit ? { next: parseWorkspaceRecordKey(page.at(-1)!).id } : {}),
      }
    },
    async write(bucket, records) {
      bucketPrefix(bucket)
      if (records.length > 1000)
        invalid('A workspace record batch can contain at most 1,000 entries.')
      const writes = records.map(({ key, value }) => {
        const storageKey = workspaceRecordKey(bucket, key)
        if (value !== null)
          assertWorkspaceRecordValue(bucket, key, value)
        return { key: storageKey, value }
      })
      const keys = writes.map(write => write.key)
      if (new Set(keys).size !== keys.length)
        invalid('A workspace record batch contains repeated identifiers.')
      if (keys.length) {
        const projects = bucket === 'conversations' ? records.filter(entry => entry.value !== null).map(entry => projectManifestKey(entry.key)) : []
        await store.updateItems([...keys, ...projects], (stored) => {
          if (projects.some(key => stored.get(key) == null))
            throw new WorkspaceStorageError('STORAGE_CONFLICT', 'The project for this Agent conversation is no longer available.')
          for (const [index, { expectedRevision }] of records.entries()) {
            if (expectedRevision === undefined)
              continue
            const current = stored.get(keys[index]!)
            const revision = current == null ? null : recordObject(current).revision ?? null
            if (revision !== expectedRevision)
              throw new WorkspaceStorageError('STORAGE_CONFLICT', 'The record was changed in another window.')
          }
          return writes
        })
      }
    },
  }
}

export async function listAllWorkspaceRecords<T = unknown>(records: WorkspaceRecords, bucket: WorkspaceBucket): Promise<WorkspaceRecord<T>[]> {
  const all: WorkspaceRecord<T>[] = []
  let after: string | undefined
  do {
    const page = await records.list<T>(bucket, { after })
    all.push(...page.records)
    after = page.next
  } while (after !== undefined)
  return all
}
