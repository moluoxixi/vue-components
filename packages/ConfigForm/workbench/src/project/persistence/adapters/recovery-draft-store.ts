import type { IndexedDBProjectRecoveryDraftStoreOptions } from '@moluoxixi/config-form-model'
import { StoredProjectRecoveryDraftStore } from '@moluoxixi/config-form-model'
import { createIndexedDBWorkspaceRecordStore } from './indexed-db-record-store'

export { createMemoryProjectRecoveryDraftStore, MemoryProjectRecoveryDraftStore } from '@moluoxixi/config-form-model'

export class IndexedDBProjectRecoveryDraftStore extends StoredProjectRecoveryDraftStore {
  constructor(options: IndexedDBProjectRecoveryDraftStoreOptions = {}) {
    super(createIndexedDBWorkspaceRecordStore(options), options)
  }
}

export function createIndexedDBProjectRecoveryDraftStore(options?: IndexedDBProjectRecoveryDraftStoreOptions): IndexedDBProjectRecoveryDraftStore {
  return new IndexedDBProjectRecoveryDraftStore(options)
}
