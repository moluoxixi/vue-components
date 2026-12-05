import type { IndexedDBProjectRepositoryOptions, ProjectRepository } from '@moluoxixi/config-form-model'
import { StoredProjectRepository } from '@moluoxixi/config-form-model'
import { createIndexedDBWorkspaceRecordStore } from './indexed-db-record-store'

export {
  createSnapshotManifest,
  isStoredRecord,
  loadStoredProjectSnapshot,
  parseSnapshotManifest,
  parseStoredEntity,
  parseStoredResourceBytes,
  readCurrentStoredProjectSnapshot,
  semanticChecksum,
  snapshotReferenceKeys,
} from '@moluoxixi/config-form-model'
export {
  projectDatasetKey,
  projectManifestKey,
  projectResourceBytesKey,
  projectResourceKey,
  projectSurfaceKey,
} from '@moluoxixi/config-form-model'

export class IndexedDBProjectRepository extends StoredProjectRepository {
  constructor(options: IndexedDBProjectRepositoryOptions) {
    super(createIndexedDBWorkspaceRecordStore(options), options)
  }
}

export function createIndexedDBProjectRepository(options: IndexedDBProjectRepositoryOptions): IndexedDBProjectRepository {
  return new IndexedDBProjectRepository(options)
}

export async function openDefaultProjectRepository(options: IndexedDBProjectRepositoryOptions): Promise<ProjectRepository> {
  const repository = createIndexedDBProjectRepository(options)
  try {
    await repository.open()
    return repository
  }
  catch (error) {
    repository.close()
    throw error
  }
}
