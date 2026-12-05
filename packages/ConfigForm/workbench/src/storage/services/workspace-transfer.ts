import type { WorkspaceArchive, WorkspaceArchiveCounts } from '@moluoxixi/config-form-model'
import type { StorageAdapter, WorkspaceTransferPlan } from '../types'
import { conflictingWorkspaceGroups, countWorkspaceArchive, validateWorkspaceArchive, WorkspaceStorageError } from '@moluoxixi/config-form-model'

export async function prepareWorkspaceTransfer(source: WorkspaceArchive, target: StorageAdapter): Promise<WorkspaceTransferPlan> {
  await target.check()
  const [verifiedSource, snapshot] = await Promise.all([validateWorkspaceArchive(source), target.exportArchive()])
  return {
    source: verifiedSource,
    target: snapshot,
    counts: countWorkspaceArchive(verifiedSource),
    conflicts: conflictingWorkspaceGroups(verifiedSource, snapshot).length,
  }
}

export async function executeWorkspaceTransfer(
  plan: WorkspaceTransferPlan,
  target: StorageAdapter,
  options: { source?: StorageAdapter, replaceConflicts?: boolean } = {},
): Promise<WorkspaceArchiveCounts> {
  if (options.source && (await options.source.exportArchive()).checksum !== plan.source.checksum)
    throw new WorkspaceStorageError('STORAGE_CONFLICT', 'The source changed. Review the transfer again before continuing.')
  const written = await target.importArchive(plan.source, {
    expectedTarget: plan.target.checksum,
    replaceConflicts: options.replaceConflicts,
  })
  const verified = await validateWorkspaceArchive(await target.exportArchive())
  const counts = countWorkspaceArchive(verified)
  if (verified.checksum !== written.checksum || JSON.stringify(counts) !== JSON.stringify(written.counts))
    throw new WorkspaceStorageError('STORAGE_CORRUPT', 'The target could not be verified. The current storage selection was kept.')
  return counts
}
