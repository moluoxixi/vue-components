import type { WorkspaceRecordStore } from '@moluoxixi/config-form-model'
import { ProjectRepositoryError, WorkspaceStorageError } from '@moluoxixi/config-form-model'
import { IndexDBStorage } from '@moluoxixi/indexed-db'
import { readItemsByPrefix, readKeysByPrefix, updateItemsByPrefix } from './indexed-db-prefix-transaction'

export const WORKBENCH_DB_NAME = 'moluoxixi-config-form-workbench-dev-reset'
const PROJECT_STORE = 'workspace-projects'

export function createIndexedDBWorkspaceRecordStore(options: { dbName?: string, storeName?: string } = {}): WorkspaceRecordStore {
  const location = { dbName: options.dbName ?? WORKBENCH_DB_NAME, storeName: options.storeName ?? PROJECT_STORE }
  const storage = new IndexDBStorage(location)

  async function access<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work()
    }
    catch (error) {
      if (error instanceof ProjectRepositoryError || error instanceof WorkspaceStorageError || error instanceof TypeError || error instanceof RangeError)
        throw error
      const cause = error instanceof Error ? error.cause ?? error : error
      if (cause instanceof Error && cause.name === 'QuotaExceededError')
        throw new WorkspaceStorageError('STORAGE_QUOTA', 'Browser storage is full. Free space or export a backup before retrying.', { cause })
      throw new WorkspaceStorageError('STORAGE_UNAVAILABLE', 'Browser storage could not complete the request.', { cause })
    }
  }

  return {
    check: async () => { await access(() => storage.length()) },
    close: () => storage.close(),
    keys: query => access(() => query ? readKeysByPrefix(location, query) : storage.keys()),
    getItem: key => access(() => storage.getItem(key)),
    getItems: keys => access(() => storage.getItems(keys)),
    readPrefix: selection => access(() => readItemsByPrefix({ ...location, ...selection })),
    updateItems: (keys, update) => access(() => storage.updateItems(keys, update)),
    updatePrefix: (selection, update) => access(() => updateItemsByPrefix({ ...location, ...selection }, update)),
  }
}
