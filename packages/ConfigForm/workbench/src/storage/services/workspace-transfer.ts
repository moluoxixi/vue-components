import type { WorkspaceArchive, WorkspaceArchiveCounts, WorkspaceArchiveResult } from '@moluoxixi/config-form-model'
import type { StorageAdapter, WorkspaceTransferPlan } from '../types'
import { conflictingWorkspaceGroups, countWorkspaceArchive, prepareWorkspaceRollback, previewWorkspaceImport, validateWorkspaceArchive, validateWorkspaceSnapshot, WorkspaceStorageError } from '@moluoxixi/config-form-model'

export async function prepareWorkspaceTransfer(source: WorkspaceArchive, target: StorageAdapter): Promise<WorkspaceTransferPlan> {
  await target.check()
  const [verifiedSource, snapshot] = await Promise.all([
    validateWorkspaceArchive(source),
    target.exportArchive().then(validateWorkspaceSnapshot),
  ])
  return {
    source: verifiedSource,
    target: snapshot,
    expected: await previewWorkspaceImport(verifiedSource, snapshot),
    counts: countWorkspaceArchive(verifiedSource),
    conflicts: conflictingWorkspaceGroups(verifiedSource, snapshot).length,
  }
}

export class WorkspaceTransferError extends WorkspaceStorageError {
  constructor(
    readonly state: 'restored' | 'unverified' | 'unknown' | 'unswitched',
    readonly receipt: WorkspaceArchiveResult,
    cause: unknown,
  ) {
    super('STORAGE_UNAVAILABLE', state === 'restored'
      ? 'Verification failed. The original target was restored.'
      : 'Target verification is pending. The current storage was kept.', { cause })
  }
}

export async function verifyWorkspaceTransfer(plan: WorkspaceTransferPlan, target: StorageAdapter, receipt: WorkspaceArchiveResult) {
  const verified = await validateWorkspaceSnapshot(await target.exportArchive())
  if (verified.checksum !== receipt.checksum && verified.checksum === plan.target.checksum)
    return 'restored'
  if (verified.checksum !== receipt.checksum || JSON.stringify(countWorkspaceArchive(verified)) !== JSON.stringify(receipt.counts))
    throw new WorkspaceStorageError('STORAGE_CONFLICT', 'The target changed. No other changes were overwritten.')
  return 'verified'
}

export async function restoreWorkspaceTarget(plan: WorkspaceTransferPlan, target: StorageAdapter, receipt: WorkspaceArchiveResult) {
  if (await verifyWorkspaceTransfer(plan, target, receipt) === 'restored')
    return
  const rollback = await prepareWorkspaceRollback(plan.source, plan.target, receipt.checksum)
  await target.importArchive(rollback.archive, rollback.options)
  if ((await validateWorkspaceSnapshot(await target.exportArchive())).checksum !== plan.target.checksum)
    throw new WorkspaceStorageError('STORAGE_CONFLICT', 'The restored target could not be verified.')
}

export async function executeWorkspaceTransfer(
  plan: WorkspaceTransferPlan,
  target: StorageAdapter,
  options: { source?: StorageAdapter, replaceConflicts?: boolean } = {},
): Promise<WorkspaceArchiveCounts> {
  if (options.source && (await options.source.exportArchive()).checksum !== plan.source.checksum)
    throw new WorkspaceStorageError('STORAGE_CONFLICT', 'The source changed. Review the transfer again before continuing.')
  if (plan.conflicts && !options.replaceConflicts)
    throw new WorkspaceStorageError('STORAGE_CONFLICT', 'Review matching data in the target workspace.')
  // Check that a compensating transaction fits before making any changes.
  const expected = plan.expected
  const rollback = await prepareWorkspaceRollback(plan.source, plan.target, expected.checksum)
  try {
    await target.importArchive(plan.source, {
      expectedTarget: plan.target.checksum,
      replaceConflicts: options.replaceConflicts,
    })
  }
  catch (error) {
    if (error instanceof WorkspaceStorageError && error.code !== 'STORAGE_UNAVAILABLE')
      throw error
    // The HTTP response may have been lost after commit. Never infer a failed write from a timeout.
    const current = await target.exportArchive().catch(() => undefined)
    if (current?.checksum === plan.target.checksum)
      throw error
    throw new WorkspaceTransferError('unknown', expected, error)
  }
  try {
    // Compare the readback with the reviewed merge, independently of the server's receipt.
    if (await verifyWorkspaceTransfer(plan, target, expected) === 'restored')
      throw new WorkspaceTransferError('restored', expected, undefined)
    if (options.source && (await options.source.exportArchive()).checksum !== plan.source.checksum)
      throw new WorkspaceStorageError('STORAGE_CONFLICT', 'The source changed during transfer.')
    return expected.counts
  }
  catch (cause) {
    if (cause instanceof WorkspaceTransferError)
      throw cause
    try {
      // The repository checks the receipt and the original checksum in the same transaction.
      await target.importArchive(rollback.archive, rollback.options)
      if ((await validateWorkspaceSnapshot(await target.exportArchive())).checksum !== plan.target.checksum)
        throw new Error('Restore not verified')
    }
    catch (error) {
      throw new WorkspaceTransferError('unverified', expected, error)
    }
    throw new WorkspaceTransferError('restored', expected, cause)
  }
}
