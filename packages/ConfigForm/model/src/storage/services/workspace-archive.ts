import type { ArchiveEntry, StoredDraftValue, StoredProjectValue, WorkspaceArchive, WorkspaceArchiveCounts, WorkspaceArchiveResult, WorkspaceImportOptions, WorkspaceRecordStore } from '../types'
import { assertFormalSnapshotStorageIdentity, isStoredRecord, loadStoredProjectSnapshotFromValues, parseStoredManifest, parseStoredResourceBytes } from './project-codec'
import { isProjectManifestStorageKey, projectIdFromManifestStorageKey, projectManifestKey, projectResourceBytesKey } from './project-keys'
import { sha256ContentHash } from './project-resource-bytes'
import { readStoredRecoveryDraft, storedRecoveryDraftIds } from './recovery-drafts'
import { uniqueSnapshots } from './repository'
import { WorkspaceStorageError } from './storage-error'
import { assertWorkspaceRecordValue, parseWorkspaceRecordKey, WORKSPACE_RECORD_PREFIX } from './workspace-records'

export const WORKSPACE_REQUEST_MIB = 128
export const WORKSPACE_MAX_RECORDS = 150_000
export const WORKSPACE_MAX_BYTES = WORKSPACE_REQUEST_MIB * 1024 * 1024

const selection = { prefixes: ['project-document:', 'project-recovery-draft:', WORKSPACE_RECORD_PREFIX] }

export function encodeWorkspaceBytes(bytes: Uint8Array): string {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  return btoa(binary)
}

export function decodeWorkspaceBytes(value: string): Uint8Array {
  if (typeof value !== 'string' || value.length % 4 !== 0 || /[^a-z0-9+/=]/iu.test(value))
    throw new WorkspaceStorageError('STORAGE_INVALID', 'Expected canonical base64 data.')
  try {
    const binary = atob(value)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index++)
      bytes[index] = binary.charCodeAt(index)
    if (encodeWorkspaceBytes(bytes) === value)
      return bytes
  }
  catch { /* Invalid base64 is reported through the storage contract. */ }
  throw new WorkspaceStorageError('STORAGE_INVALID', 'Expected canonical base64 data.')
}

function archiveEntries(values: ReadonlyMap<string, unknown>): ArchiveEntry[] {
  return [...values].filter(([, value]) => value !== null).sort(([a], [b]) => a < b ? -1 : Number(a > b)).map(([key, value]) => {
    if (isStoredRecord(value) && value.kind === 'resource-bytes' && value.bytes instanceof Uint8Array) {
      const { bytes, ...metadata } = value
      return { key, value: metadata, binary: encodeWorkspaceBytes(bytes) }
    }
    return { key, value }
  })
}

async function archiveChecksum(records: ArchiveEntry[]): Promise<string> {
  return await sha256ContentHash(new TextEncoder().encode(JSON.stringify(records)))
}

async function createArchive(records: ArchiveEntry[]): Promise<WorkspaceArchive> {
  return { format: 'config-form-workspace', version: 1, records, checksum: await archiveChecksum(records) }
}

function invalid(message: string): never {
  throw new WorkspaceStorageError('STORAGE_INVALID', message)
}

function storageGroup(key: string): string {
  if (key.startsWith(WORKSPACE_RECORD_PREFIX)) {
    parseWorkspaceRecordKey(key)
    return key
  }
  const match = /^(?:project-document|project-recovery-draft):[^:]+:/u.exec(key)
  if (!match)
    invalid('Workspace backup contains an unknown record.')
  return match[0]
}

function toStoredMap(records: ArchiveEntry[]): Map<string, unknown> {
  const result = new Map<string, unknown>()
  for (const entry of records) {
    if (!isStoredRecord(entry) || typeof entry.key !== 'string' || entry.key.length > 2048
      || !Object.hasOwn(entry, 'value') || entry.value === null || result.has(entry.key)) {
      invalid('Workspace backup contains an invalid or duplicate record.')
    }
    storageGroup(entry.key)
    if (entry.binary !== undefined) {
      if (!isStoredRecord(entry.value) || entry.value.kind !== 'resource-bytes'
        || entry.key.startsWith(WORKSPACE_RECORD_PREFIX) || Object.hasOwn(entry.value, 'bytes')) {
        invalid('Workspace backup contains unexpected binary data.')
      }
      result.set(entry.key, { ...entry.value, bytes: decodeWorkspaceBytes(entry.binary) })
    }
    else {
      result.set(entry.key, entry.value)
    }
  }
  return result
}

export function countWorkspaceArchive(archive: WorkspaceArchive): WorkspaceArchiveCounts {
  const counts: WorkspaceArchiveCounts = { projects: 0, pages: 0, versions: 0, templates: 0, resources: 0, bytes: 0, conversations: 0, messages: 0, drafts: 0, preferences: 0 }
  for (const entry of archive.records) {
    if (isProjectManifestStorageKey(entry.key)) {
      const manifest = parseStoredManifest(entry.value)
      counts.projects++
      counts.pages += manifest.snapshot.project.surfaceOrder.length
      counts.versions += manifest.versions.length
    }
    else if (entry.key.startsWith('project-recovery-draft:') && entry.key.endsWith(':manifest')) {
      counts.drafts++
    }
    else if (entry.key.startsWith(WORKSPACE_RECORD_PREFIX)) {
      const { bucket } = parseWorkspaceRecordKey(entry.key)
      if (bucket === 'conversations' && isStoredRecord(entry.value) && Array.isArray(entry.value.sessions)) {
        counts.conversations += entry.value.sessions.length
        counts.messages += entry.value.sessions.reduce((count: number, session: { turns: unknown[] }) => count + session.turns.length, 0)
      }
      else if (bucket === 'templates') {
        counts.templates++
      }
      else if (bucket === 'preferences') {
        counts.preferences++
      }
    }
    if (entry.binary !== undefined && isStoredRecord(entry.value) && typeof entry.value.byteLength === 'number') {
      counts.resources++
      counts.bytes += entry.value.byteLength
    }
  }
  return counts
}

async function verifyRecords(values: Map<string, unknown>): Promise<void> {
  const manifests = new Set([...values.keys()].filter(isProjectManifestStorageKey))
  const verifiedResources = new Set<string>()
  for (const key of manifests) {
    const manifest = parseStoredManifest(values.get(key))
    const id = projectIdFromManifestStorageKey(key)
    for (const snapshot of uniqueSnapshots(manifest)) {
      assertFormalSnapshotStorageIdentity(snapshot, id)
      const { document } = loadStoredProjectSnapshotFromValues(values as Map<string, StoredProjectValue>, snapshot)
      for (const resource of Object.values(document.resources)) {
        if (resource.kind !== 'embedded')
          continue
        const resourceKey = projectResourceBytesKey(id, resource.id, resource.contentHash)
        if (verifiedResources.has(resourceKey))
          continue
        const record = await parseStoredResourceBytes(values.get(resourceKey), { projectId: id, resourceId: resource.id, contentHash: resource.contentHash })
        if (record.byteLength !== resource.byteLength)
          invalid('Workspace backup contains a resource with an incorrect length.')
        verifiedResources.add(resourceKey)
      }
    }
  }
  const drafts = new Map<string, StoredDraftValue>()
  for (const [key, value] of values) {
    if (key.startsWith(WORKSPACE_RECORD_PREFIX)) {
      const { bucket, id } = parseWorkspaceRecordKey(key)
      if (bucket === 'conversations' && !manifests.has(projectManifestKey(id)))
        invalid('Workspace backup contains an Agent conversation for a missing project.')
      assertWorkspaceRecordValue(bucket, id, value)
    }
    else if (key.startsWith('project-recovery-draft:')) {
      drafts.set(key, value as StoredDraftValue)
    }
    else if (!manifests.has(`${storageGroup(key)}manifest`)) {
      invalid('Workspace backup contains data for a missing project.')
    }
  }
  for (const id of storedRecoveryDraftIds(drafts))
    await readStoredRecoveryDraft(drafts, id)
}

export async function readWorkspaceArchive(store: WorkspaceRecordStore): Promise<WorkspaceArchive> {
  const values = new Map(await store.readPrefix(selection))
  await verifyRecords(values)
  return await createArchive(archiveEntries(values))
}

function jsonBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength
}

// The same backup must fit the HTTP request even when restored to a database later.
export function workspaceImportBytes(archive: WorkspaceArchive, options?: WorkspaceImportOptions): number {
  return jsonBytes({ action: 'import', archive, expectedTarget: archive.checksum, replaceConflicts: false, ...options })
}

function sizeError(): never {
  throw new WorkspaceStorageError('STORAGE_TOO_LARGE', 'A workspace backup part must fit 150,000 records and a 128 MiB import request.')
}

export async function validateWorkspaceArchive(input: unknown): Promise<WorkspaceArchive> {
  if (isStoredRecord(input) && Array.isArray(input.records)
    && (input.records.length > WORKSPACE_MAX_RECORDS || workspaceImportBytes(input as unknown as WorkspaceArchive) > WORKSPACE_MAX_BYTES)) {
    sizeError()
  }
  return validateWorkspaceSnapshot(input)
}

// A live database may be larger than an individual, independently restorable backup.
export async function validateWorkspaceSnapshot(input: unknown): Promise<WorkspaceArchive> {
  if (!isStoredRecord(input) || input.format !== 'config-form-workspace' || input.version !== 1
    || typeof input.checksum !== 'string' || !Array.isArray(input.records)) {
    invalid('Unsupported or incomplete ConfigForm workspace backup.')
  }
  const result = input as unknown as WorkspaceArchive
  const values = toStoredMap(result.records)
  if (result.checksum !== await archiveChecksum(archiveEntries(values)))
    throw new WorkspaceStorageError('STORAGE_CORRUPT', 'Workspace backup checksum does not match its data.')
  await verifyRecords(values)
  return result
}

function groups(archive: WorkspaceArchive): Map<string, ArchiveEntry[]> {
  const result = new Map<string, ArchiveEntry[]>()
  for (const entry of archive.records) {
    const identity = storageGroup(entry.key)
    const existing = result.get(identity)
    if (existing)
      existing.push(entry)
    else
      result.set(identity, [entry])
  }
  return result
}

export function conflictingWorkspaceGroups(source: WorkspaceArchive, target: WorkspaceArchive): string[] {
  const targetGroups = groups(target)
  return [...groups(source)].flatMap(([name, content]) => targetGroups.has(name)
    && JSON.stringify(targetGroups.get(name)) !== JSON.stringify(content)
    ? [name]
    : [])
}

function backupGroup(entry: ArchiveEntry): string {
  if (entry.key.startsWith(WORKSPACE_RECORD_PREFIX)) {
    const { bucket, id } = parseWorkspaceRecordKey(entry.key)
    if (bucket === 'conversations')
      return storageGroup(projectManifestKey(id))
  }
  return storageGroup(entry.key)
}

export async function createWorkspaceBackupParts(
  archive: WorkspaceArchive,
  limits = { records: WORKSPACE_MAX_RECORDS, bytes: WORKSPACE_MAX_BYTES },
): Promise<WorkspaceArchive[]> {
  const maxRecords = Math.min(WORKSPACE_MAX_RECORDS, limits.records)
  const maxBytes = Math.min(WORKSPACE_MAX_BYTES, limits.bytes)
  if (archive.records.length <= maxRecords && workspaceImportBytes(archive) <= maxBytes)
    return [await validateWorkspaceArchive(archive)]
  await validateWorkspaceSnapshot(archive)
  const units = new Map<string, ArchiveEntry[]>()
  for (const entry of archive.records) {
    const id = backupGroup(entry)
    const unit = units.get(id) ?? []
    unit.push(entry)
    units.set(id, unit)
  }
  const parts: WorkspaceArchive[] = []
  const overhead = workspaceImportBytes({ ...archive, records: [] })
  let records: ArchiveEntry[] = []
  let bytes = overhead
  async function finish(): Promise<void> {
    if (records.length) {
      records.sort((a, b) => a.key < b.key ? -1 : Number(a.key > b.key))
      parts.push(await validateWorkspaceArchive(await createArchive(records)))
      records = []
      bytes = overhead
    }
  }
  for (const unit of units.values()) {
    const length = jsonBytes(unit) - 2
    if (unit.length > maxRecords || overhead + length > maxBytes)
      sizeError()
    if (records.length + unit.length > maxRecords || bytes + length + Number(records.length > 0) > maxBytes)
      await finish()
    bytes += length + Number(records.length > 0)
    for (const entry of unit)
      records.push(entry)
  }
  await finish()
  return parts
}

export async function prepareWorkspaceRollback(source: WorkspaceArchive, target: WorkspaceArchive, expectedTarget: string) {
  const incoming = groups(source)
  const existing = groups(target)
  const addedGroups = [...incoming.keys()].filter(name => !existing.has(name))
  // A conversation needs its owning project in the standalone restore payload.
  const owners = new Set(source.records.map(backupGroup))
  const archive = await createArchive(target.records.filter(entry => owners.has(storageGroup(entry.key)) || incoming.has(storageGroup(entry.key))))
  const options = { expectedTarget, replaceConflicts: true, rollback: { addedGroups, previousChecksum: target.checksum } }
  if (archive.records.length > WORKSPACE_MAX_RECORDS || workspaceImportBytes(archive, options) > WORKSPACE_MAX_BYTES)
    sizeError()
  return { archive, options }
}

function mergeRecords(source: WorkspaceArchive, target: WorkspaceArchive, removed = new Set<string>()): ArchiveEntry[] {
  const imported = groups(source)
  return target.records.filter((entry) => {
    const group = storageGroup(entry.key)
    return !imported.has(group) && !removed.has(group)
  }).concat(source.records)
}

export async function previewWorkspaceImport(source: WorkspaceArchive, target: WorkspaceArchive): Promise<WorkspaceArchiveResult> {
  const result = await createArchive(archiveEntries(toStoredMap(mergeRecords(source, target))))
  return { checksum: result.checksum, counts: countWorkspaceArchive(result) }
}

export async function importWorkspaceArchive(
  store: WorkspaceRecordStore,
  input: unknown,
  options: WorkspaceImportOptions,
): Promise<WorkspaceArchiveResult> {
  const source = await validateWorkspaceArchive(input)
  const target = await readWorkspaceArchive(store)
  if (options.expectedTarget !== target.checksum)
    throw new WorkspaceStorageError('STORAGE_CONFLICT', 'The target workspace changed. Review its data and try again.')
  if (!options.replaceConflicts && conflictingWorkspaceGroups(source, target).length)
    throw new WorkspaceStorageError('STORAGE_CONFLICT', 'The target contains a different copy of the same data.')
  const rollback = options.rollback
  if (rollback && (!options.replaceConflicts || !Array.isArray(rollback.addedGroups)
    || !rollback.addedGroups.every(name => typeof name === 'string') || typeof rollback.previousChecksum !== 'string')) {
    invalid('Invalid workspace restore request.')
  }
  const merged = toStoredMap(mergeRecords(source, target, new Set(rollback?.addedGroups)))
  await verifyRecords(merged)
  const result = await createArchive(archiveEntries(merged))
  if (rollback && result.checksum !== rollback.previousChecksum)
    throw new WorkspaceStorageError('STORAGE_CONFLICT', 'Restoring this transfer would change other workspace data.')
  const old = new Map(target.records.map(entry => [entry.key, JSON.stringify(entry)]))
  const next = new Map(result.records.map(entry => [entry.key, JSON.stringify(entry)]))
  await store.updatePrefix(selection, (current) => {
    if (JSON.stringify(archiveEntries(current)) !== JSON.stringify(target.records))
      throw new WorkspaceStorageError('STORAGE_CONFLICT', 'The target workspace changed before the import was committed.')
    return [
      ...[...merged].flatMap(([key, value]) => old.get(key) === next.get(key) ? [] : [{ key, value }]),
      ...target.records.flatMap(({ key }) => merged.has(key) ? [] : [{ key, value: null }]),
    ]
  })
  return { checksum: result.checksum, counts: countWorkspaceArchive(result) }
}
