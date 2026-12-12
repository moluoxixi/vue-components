import type { ProjectRecoveryDraft, ProjectRecoveryDraftStore, ProjectRepository, WorkspaceArchive, WorkspaceArchiveResult, WorkspaceImportOptions, WorkspaceRecords } from '@moluoxixi/config-form-model'
import type { HttpProjectRepository } from '@moluoxixi/config-form-studio/client'
import type { StorageAdapter } from '../types'
import { createWorkspaceRecords, importWorkspaceArchive, readWorkspaceArchive, WorkspaceStorageError } from '@moluoxixi/config-form-model'
import { mapRepositoryArguments, openHttpProjectRepository, WORKSPACE_API_PATH, workspaceRequest } from '@moluoxixi/config-form-studio/client'
import { createIndexedDBProjectRecoveryDraftStore, createIndexedDBWorkspaceRecordStore, openDefaultProjectRepository } from '../../project/persistence'

export class LocalStorageAdapter implements StorageAdapter {
  readonly mode = 'local'
  readonly name = 'IndexedDB'
  readonly records: WorkspaceRecords
  private readonly store: ReturnType<typeof createIndexedDBWorkspaceRecordStore>

  private constructor(readonly projects: ProjectRepository, private readonly dbName?: string) {
    this.store = createIndexedDBWorkspaceRecordStore({ dbName })
    this.records = createWorkspaceRecords(this.store)
  }

  static async open(dbName?: string): Promise<LocalStorageAdapter> {
    return new LocalStorageAdapter(await openDefaultProjectRepository({ dbName }), dbName)
  }

  check() { return this.store.check() }
  drafts() { return createIndexedDBProjectRecoveryDraftStore({ dbName: this.dbName }) }
  exportArchive() { return readWorkspaceArchive(this.store) }
  importArchive(archive: unknown, options: WorkspaceImportOptions) { return importWorkspaceArchive(this.store, archive, options) }
  close() {
    this.projects.close()
    this.store.close()
  }
}

export class DatabaseStorageAdapter implements StorageAdapter {
  readonly mode = 'database'
  readonly records: WorkspaceRecords
  readonly name: string
  readonly workspaceId: string

  private constructor(readonly projects: HttpProjectRepository, readonly endpoint: string) {
    this.name = projects.workspaceName
    this.workspaceId = projects.workspaceId
    this.records = {
      get: (bucket, key) => this.request('get', { bucket, key }),
      list: (bucket, query) => this.request('list', { bucket, ...query }),
      write: (bucket, records) => this.request('write', { bucket, records }),
    }
  }

  static async open(endpoint: string): Promise<DatabaseStorageAdapter> {
    const projects = await connectDatabase(() => openHttpProjectRepository({
      url: endpoint,
      fetch: (url, init) => connectDatabase(() => fetch(url, { ...init, signal: AbortSignal.timeout(10_000) })),
    }))
    if (projects.storage !== 'database' || !projects.workspaceId) {
      projects.close()
      throw new WorkspaceStorageError('STORAGE_UNAVAILABLE', 'This workspace service does not expose a database. Start the updated ConfigForm service and retry.')
    }
    return new DatabaseStorageAdapter(projects, endpoint)
  }

  private request<T>(action: string, data: Record<string, unknown> = {}): Promise<T> {
    return connectDatabase(() => workspaceRequest(`${this.endpoint}${WORKSPACE_API_PATH}/storage`, { action, ...data }, (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(120_000) }), this.workspaceId))
  }

  check(): Promise<void> { return this.request('check') }
  exportArchive(): Promise<WorkspaceArchive> { return this.request('archive') }
  importArchive(archive: unknown, options: WorkspaceImportOptions): Promise<WorkspaceArchiveResult> {
    return this.request('import', { archive, ...options })
  }

  drafts(): ProjectRecoveryDraftStore {
    return {
      persistence: 'durable',
      close: () => {},
      delete: id => this.request('draft-delete', { id }),
      get: async (id) => {
        const draft = await this.request<ProjectRecoveryDraft | null>('draft-get', { id })
        return draft ? mapRepositoryArguments('create', [draft], 'decode')[0] as ProjectRecoveryDraft : undefined
      },
      list: projectId => this.request('draft-list', { projectId }),
      put: draft => this.request('draft-write', { draft: mapRepositoryArguments('create', [draft], 'encode')[0] }),
    }
  }

  close(): void { this.projects.close() }
}

async function connectDatabase<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request()
  }
  catch (error) {
    if (error instanceof TypeError || error instanceof SyntaxError || (error instanceof DOMException && error.name === 'TimeoutError'))
      throw new WorkspaceStorageError('STORAGE_UNAVAILABLE', 'The database service is unreachable. Check its address and connection, then retry.', { cause: error })
    throw error
  }
}
