import type { ProjectRecoveryDraftCapture, ProjectRecoveryDraftStore, WorkspaceBucket, WorkspaceImportOptions, WorkspaceRecords, WorkspaceRecordStore } from '@moluoxixi/config-form-model'
import { importWorkspaceArchive, readWorkspaceArchive, WorkspaceStorageError } from '@moluoxixi/config-form-model'
import { mapRepositoryArguments } from '@moluoxixi/config-form-studio/client'

export function createWorkspaceStorageApi(storage: { store: WorkspaceRecordStore, records: WorkspaceRecords, drafts: ProjectRecoveryDraftStore }) {
  return async function workspaceStorageRequest(input: Record<string, unknown>): Promise<unknown> {
    const invalid = () => new WorkspaceStorageError('STORAGE_INVALID', 'Invalid workspace storage request.')
    function text(value: unknown): string {
      if (typeof value !== 'string' || !value.trim())
        throw invalid()
      return value
    }
    const bucket = input.bucket as WorkspaceBucket
    switch (input.action) {
      case 'check':
        await storage.store.check()
        return { mode: 'database' }
      case 'get':
        return await storage.records.get(bucket, text(input.key))
      case 'list':
        return await storage.records.list(bucket, {
          after: input.after === undefined ? undefined : text(input.after),
          limit: input.limit as number | undefined,
        })
      case 'write':
        if (!Array.isArray(input.records) || input.records.some(record => !record || !Object.hasOwn(record, 'value')))
          throw invalid()
        await storage.records.write(bucket, input.records)
        return null
      case 'archive':
        return await readWorkspaceArchive(storage.store)
      case 'import':
        return await importWorkspaceArchive(storage.store, input.archive, {
          expectedTarget: text(input.expectedTarget),
          replaceConflicts: input.replaceConflicts === true,
          rollback: input.rollback as WorkspaceImportOptions['rollback'],
        })
      case 'draft-list':
        return await storage.drafts.list(input.projectId === undefined ? undefined : text(input.projectId))
      case 'draft-get': {
        const draft = await storage.drafts.get(text(input.id))
        return draft ? mapRepositoryArguments('create', [draft], 'encode')[0] : null
      }
      case 'draft-write': {
        const [draft] = mapRepositoryArguments('create', [input.draft], 'decode')
        return await storage.drafts.put(draft as ProjectRecoveryDraftCapture)
      }
      case 'draft-delete':
        await storage.drafts.delete(text(input.id))
        return null
      default:
        throw invalid()
    }
  }
}
