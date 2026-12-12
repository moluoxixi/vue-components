export type WorkspaceStorageErrorCode
  = | 'STORAGE_UNAVAILABLE'
    | 'STORAGE_QUOTA'
    | 'STORAGE_CONFLICT'
    | 'STORAGE_INVALID'
    | 'STORAGE_CORRUPT'
    | 'STORAGE_TOO_LARGE'

export interface ArchiveEntry {
  key: string
  value: unknown
  binary?: string
}

export interface WorkspaceArchive {
  version: 1
  format: 'config-form-workspace'
  records: ArchiveEntry[]
  checksum: string
}

export interface WorkspaceArchiveCounts {
  projects: number
  pages: number
  versions: number
  templates: number
  resources: number
  bytes: number
  conversations: number
  messages: number
  drafts: number
  preferences: number
}

export interface WorkspaceImportOptions {
  expectedTarget: string
  replaceConflicts?: boolean
  /** Restore only the groups affected by a transfer, checking both ends of the transaction. */
  rollback?: { addedGroups: string[], previousChecksum: string }
}

export type WorkspaceArchiveResult = Pick<WorkspaceArchive, 'checksum'> & { counts: WorkspaceArchiveCounts }

export type WorkspaceBucket = 'templates' | 'conversations' | 'preferences'

export interface WorkspaceRecord<T = unknown> {
  key: string
  value: T
}

export interface WorkspaceRecordPage<T = unknown> {
  records: WorkspaceRecord<T>[]
  next?: string
}

export interface WorkspaceRecordWrite extends WorkspaceRecord {
  /** Compare inside the write transaction. A null revision expects an absent or unversioned record. */
  expectedRevision?: string | null
}

export interface WorkspaceRecords {
  get: <T = unknown>(bucket: WorkspaceBucket, key: string) => Promise<T | null>
  list: <T = unknown>(bucket: WorkspaceBucket, query?: { after?: string, limit?: number }) => Promise<WorkspaceRecordPage<T>>
  write: (bucket: WorkspaceBucket, records: readonly WorkspaceRecordWrite[]) => Promise<void>
}
