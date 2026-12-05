import type { WorkspaceStorageErrorCode } from '../types'

export class WorkspaceStorageError extends Error {
  constructor(readonly code: WorkspaceStorageErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'WorkspaceStorageError'
  }
}
