import type { WorkspaceRecordSelection, WorkspaceRecordStore, WorkspaceRecordUpdater } from '@moluoxixi/config-form-model'
import { existsSync, lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createWorkspaceRecords, ProjectRepositoryError, StoredProjectRecoveryDraftStore, StoredProjectRepository, WorkspaceStorageError } from '@moluoxixi/config-form-model'
import { migrateWorkspaceDatabase } from './sqlite-schema'
import { createWorkspaceBlobFiles } from './workspace-blob-files'
import { replayWorkspaceFile } from './workspace-file-import'

interface SQLiteRecord {
  key: string
  value: string
  blobs: string
}

function selected(key: string, selection: WorkspaceRecordSelection): boolean {
  return selection.prefixes.some(prefix => key.startsWith(prefix)) || selection.additionalKeys?.includes(key) === true
}

function bucketOf(key: string): string {
  const names = key.split(':', 2)
  return names[0] === 'workspace-record' ? `${names[0]}:${names[1]}` : names[0]!
}

export async function openSqliteWorkspace(directory: string) {
  mkdirSync(resolve(directory), { recursive: true })
  const root = realpathSync(directory)
  const metadata = join(root, '.configform')
  mkdirSync(metadata, { recursive: true, mode: 0o700 })
  const filename = join(metadata, 'workspace.sqlite')
  if (lstatSync(metadata).isSymbolicLink() || (existsSync(filename) && lstatSync(filename).isSymbolicLink()))
    throw new WorkspaceStorageError('STORAGE_INVALID', 'Workspace metadata cannot be a symbolic link.')
  const files = createWorkspaceBlobFiles(join(metadata, 'resources'))
  const database = new DatabaseSync(filename)
  let importingFile = false
  let closed = false

  function access<T>(operation: () => T): T {
    try {
      return operation()
    }
    catch (error) {
      if (error instanceof WorkspaceStorageError || error instanceof ProjectRepositoryError || error instanceof TypeError || error instanceof RangeError)
        throw error
      const sqliteCode = (error as { errcode?: number })?.errcode
      if (sqliteCode === 13 || (error as NodeJS.ErrnoException)?.code === 'ENOSPC')
        throw new WorkspaceStorageError('STORAGE_QUOTA', 'The workspace disk is full.', { cause: error })
      throw new WorkspaceStorageError('STORAGE_UNAVAILABLE', 'The workspace database could not complete the request.', { cause: error })
    }
  }

  function decode<T>(row: SQLiteRecord | undefined): T | null {
    return row ? files.decode(row.value, row.blobs) as T : null
  }

  function get<T>(key: string): T | null {
    return decode<T>(database.prepare('SELECT value, blobs FROM workspace_records WHERE key = ?').get(key) as unknown as SQLiteRecord | undefined)
  }

  function read<T>(selection: WorkspaceRecordSelection): Map<string, T> {
    const values = new Map<string, T>()
    const range = database.prepare('SELECT key, value, blobs FROM workspace_records WHERE key >= ? AND key < ? ORDER BY key')
    for (const prefix of selection.prefixes) {
      for (const row of range.all(prefix, `${prefix}\uFFFF`) as unknown as SQLiteRecord[])
        values.set(row.key, decode<T>(row)!)
    }
    for (const key of selection.additionalKeys ?? []) {
      if (!values.has(key)) {
        const value = get<T>(key)
        if (value !== null)
          values.set(key, value)
      }
    }
    return values
  }

  function update<T>(selection: WorkspaceRecordSelection, updater: WorkspaceRecordUpdater<T>): void {
    if (!importingFile)
      database.exec('BEGIN IMMEDIATE')
    try {
      const values = read<T | null>(selection)
      for (const key of selection.additionalKeys ?? []) {
        if (!values.has(key))
          values.set(key, null)
      }
      const put = database.prepare('INSERT INTO workspace_records (key, bucket, value, blobs) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, blobs = excluded.blobs')
      const remove = database.prepare('DELETE FROM workspace_records WHERE key = ?')
      const keys = new Set<string>()
      for (const { key, value } of updater(values)) {
        if (keys.has(key) || !selected(key, selection))
          throw new TypeError('Workspace transaction updated an undeclared or duplicate record.')
        keys.add(key)
        if (value === null) {
          remove.run(key)
        }
        else {
          const encoded = files.encode(value)
          put.run(key, bucketOf(key), encoded.value, encoded.blobs)
        }
      }
      if (!importingFile)
        database.exec('COMMIT')
    }
    catch (error) {
      if (!importingFile)
        database.exec('ROLLBACK')
      throw error
    }
  }

  const store: WorkspaceRecordStore = {
    check: async () => { access(() => database.prepare('SELECT key FROM workspace_records LIMIT 1').get()) },
    close: () => {
      if (!closed) {
        closed = true
        database.close()
      }
    },
    keys: async query => access(() => {
      if (!query)
        return database.prepare('SELECT key FROM workspace_records ORDER BY key').all().map(row => String(row.key))
      const prefix = query.prefix
      const bucket = prefix.startsWith('workspace-record:') ? bucketOf(prefix) : undefined
      const bounds = [query.after ?? prefix, `${prefix}\uFFFF`, query.limit ?? -1] as const
      const comparison = query.after !== undefined ? '>' : '>='
      const rows = bucket
        ? database.prepare(`SELECT key FROM workspace_records WHERE bucket = ? AND key ${comparison} ? AND key < ? ORDER BY key LIMIT ?`).all(bucket, ...bounds)
        : database.prepare(`SELECT key FROM workspace_records WHERE key ${comparison} ? AND key < ? ORDER BY key LIMIT ?`).all(...bounds)
      return rows.map(row => String(row.key))
    }),
    getItem: async key => access(() => get(key)),
    getItems: async <T>(keys: string[]) => access(() => Object.fromEntries(keys.map(key => [key, get<T>(key)]))),
    readPrefix: async selection => access(() => read(selection)),
    updateItems: async (keys, updater) => access(() => update({ prefixes: [], additionalKeys: keys }, updater)),
    updatePrefix: async (selection, updater) => access(() => update(selection, updater)),
  }

  let importedTimestamp: string | undefined
  const projects = new StoredProjectRepository(store, { now: () => importedTimestamp ?? new Date().toISOString() })
  try {
    access(() => migrateWorkspaceDatabase(database))
    access(() => database.exec('BEGIN IMMEDIATE'))
    importingFile = true
    try {
      if (!database.prepare('SELECT value FROM workspace_metadata WHERE key = ?').get('file-workspace-imported')) {
        await replayWorkspaceFile(metadata, projects, (timestamp) => {
          importedTimestamp = timestamp
        })
        database.prepare('INSERT INTO workspace_metadata (key, value) VALUES (?, ?)').run('file-workspace-imported', 'true')
      }
      database.exec('COMMIT')
    }
    catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
    finally {
      importedTimestamp = undefined
      importingFile = false
    }
  }
  catch (error) {
    store.close()
    throw error
  }

  return { store, projects, records: createWorkspaceRecords(store), drafts: new StoredProjectRecoveryDraftStore(store), directory: root }
}
