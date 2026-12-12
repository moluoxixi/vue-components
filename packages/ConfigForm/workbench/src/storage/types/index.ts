import type { ProjectRecoveryDraftStore, ProjectRepository, WorkspaceArchive, WorkspaceArchiveCounts, WorkspaceArchiveResult, WorkspaceImportOptions, WorkspaceRecords } from '@moluoxixi/config-form-model'
import type { createWorkspaceAccess } from '../services/workspace-access'

export type WorkspaceStorageMode = 'local' | 'database'

export interface StorageAdapter {
  readonly mode: WorkspaceStorageMode
  readonly projects: ProjectRepository
  readonly records: WorkspaceRecords
  readonly name: string
  readonly endpoint?: string
  readonly workspaceId?: string
  check: () => Promise<void>
  close: () => void
  drafts: () => ProjectRecoveryDraftStore
  exportArchive: () => Promise<WorkspaceArchive>
  importArchive: (archive: unknown, options: WorkspaceImportOptions) => Promise<WorkspaceArchiveResult>
}

export interface StorageConfiguration {
  mode: WorkspaceStorageMode
  endpoint?: string
  workspaceId?: string
}

export interface WorkspaceTransferPlan {
  source: WorkspaceArchive
  target: WorkspaceArchive
  expected: WorkspaceArchiveResult
  counts: WorkspaceArchiveCounts
  conflicts: number
}

export type WorkspaceAccess = ReturnType<typeof createWorkspaceAccess>
