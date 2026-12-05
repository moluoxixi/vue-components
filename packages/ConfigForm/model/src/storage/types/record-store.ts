export interface WorkspaceRecordQuery {
  prefix: string
  after?: string
  limit?: number
}

export interface WorkspaceRecordSelection {
  prefixes: readonly string[]
  additionalKeys?: readonly string[]
}

export interface WorkspaceRecordChange<T> {
  key: string
  value: T | null
}

export type WorkspaceRecordUpdater<T> = (values: ReadonlyMap<string, T | null>) => readonly WorkspaceRecordChange<T>[]

export interface WorkspaceRecordStore {
  check: () => Promise<void>
  close: () => void
  keys: (query?: WorkspaceRecordQuery) => Promise<string[]>
  getItem: <T = unknown>(key: string) => Promise<T | null>
  getItems: <T = unknown>(keys: string[]) => Promise<Record<string, T | null>>
  readPrefix: <T = unknown>(selection: WorkspaceRecordSelection) => Promise<ReadonlyMap<string, T>>
  updateItems: <T>(keys: string[], update: WorkspaceRecordUpdater<T>) => Promise<unknown>
  updatePrefix: <T>(selection: WorkspaceRecordSelection, update: WorkspaceRecordUpdater<T>) => Promise<void>
}
