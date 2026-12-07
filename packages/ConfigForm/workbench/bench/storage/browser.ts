import type { WorkspaceArchive } from '@moluoxixi/config-form-model'
import type { StorageAdapter } from '../../src/storage/types'
import type { CapacityFixture, CapacityProfile } from '../../tests/helpers/storage-capacity-fixture'
import { countWorkspaceArchive, validateWorkspaceArchive } from '@moluoxixi/config-form-model'
import { DatabaseStorageAdapter, LocalStorageAdapter } from '../../src/storage/adapters/workspace-storage'
import { executeWorkspaceTransfer, prepareWorkspaceTransfer } from '../../src/storage/services/workspace-transfer'
import { capacityProfiles, populateCapacity, readCapacity, saveCapacityEdit } from '../../tests/helpers/storage-capacity-fixture'

type Metric = Record<string, unknown>
interface Phase { name: string, durationMs: number, failed?: boolean }
type BenchWindow = Window & {
  __benchEvent: (event: Record<string, unknown>) => Promise<unknown>
  runStorageBenchmark: (input: RunInput) => Promise<void>
  runStoragePersistenceProbe: (input: PersistenceProbeInput) => Promise<PersistenceProbeState>
  storageBenchmarkProfiles: typeof capacityProfiles
}
interface PersistenceProbeState {
  dbName: string
  fixture: CapacityFixture
  checksum: string
}
type PersistenceProbeInput = { action: 'create' } | ({ action: 'read' } & PersistenceProbeState)
interface RunInput {
  profile: CapacityProfile
  iteration: number
  warmup: boolean
  operations: string[]
  cleanupTimeoutMs: number
  databaseUrls: { source: string, restore: string, migration: string }
}
const benchWindow = window as unknown as BenchWindow
const encoder = new TextEncoder()
const pause = (ms = 0) => new Promise<void>(resolve => setTimeout(resolve, ms))

function failure(error: unknown) {
  const item = error as { name?: string, message?: string, code?: string, stack?: string }
  return { name: item?.name, message: item?.message ?? String(error), code: item?.code, stack: item?.stack }
}

async function stage<T>(stages: Phase[], name: string, action: () => T | Promise<T>): Promise<T> {
  const start = performance.now()
  let failed = false
  try {
    return await action()
  }
  catch (error) {
    failed = true
    throw error
  }
  finally { stages.push({ name, durationMs: performance.now() - start, ...(failed ? { failed } : {}) }) }
}

function instrument(adapter: StorageAdapter, phases: Phase[], label: string): StorageAdapter {
  return new Proxy(adapter, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver)
      if (typeof value !== 'function')
        return value
      if (['check', 'exportArchive', 'importArchive'].includes(String(property)))
        return (...args: unknown[]) => stage(phases, `${label}.${String(property)}`, () => value.apply(target, args))
      return value.bind(target)
    },
  })
}

async function measure<T>(input: RunInput, operation: string, mode: string, action: (phases: Phase[]) => Promise<T>): Promise<{ ok: true, value: T } | { ok: false }> {
  const id = crypto.randomUUID()
  const identity = { id, profile: input.profile.name, iteration: input.iteration, warmup: input.warmup, operation, mode }
  await benchWindow.__benchEvent({ type: 'begin', ...identity })
  const phases: Phase[] = []
  const longTasks: PerformanceEntry[] = []
  const supported = PerformanceObserver.supportedEntryTypes.includes('longtask')
  const observer = supported ? new PerformanceObserver(list => longTasks.push(...list.getEntries())) : undefined
  observer?.observe({ type: 'longtask' })
  let heapPeak = 0
  const heap = () => (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null
  const heapAtStart = heap()
  heapPeak = heapAtStart ?? 0
  let lastTick = performance.now()
  const heartbeats: { at: number, previous: number, lag: number }[] = []
  const timer = setInterval(() => {
    const now = performance.now()
    heartbeats.push({ at: now, previous: lastTick, lag: Math.max(0, now - lastTick - 16) })
    lastTick = now
    heapPeak = Math.max(heapPeak, heap() ?? 0)
  }, 16)
  // Start after a fresh task so the first long-task entry belongs to this action.
  await pause()
  const start = performance.now()
  let value: T | undefined
  let error: ReturnType<typeof failure> | undefined
  try {
    value = await action(phases)
  }
  catch (cause) { error = failure(cause) }
  const end = performance.now()
  heapPeak = Math.max(heapPeak, heap() ?? 0)
  // A final synchronous JSON/atob task is delivered only after yielding.
  await pause(60)
  clearInterval(timer)
  longTasks.push(...(observer?.takeRecords() ?? []))
  observer?.disconnect()
  const relevant = longTasks.filter(entry => entry.startTime < end && entry.startTime + entry.duration > start)
  const spans = relevant.map(entry => Math.max(0, Math.min(end, entry.startTime + entry.duration) - Math.max(start, entry.startTime)))
  const lag = heartbeats.filter(tick => tick.previous < end && tick.at > start).map(tick => tick.lag)
  const metric: Metric = {
    ...identity,
    durationMs: end - start,
    stages: phases,
    error: error ?? null,
    browser: {
      longTasksSupported: supported,
      longTaskCount: supported ? spans.length : null,
      longTaskMaxMs: supported ? Math.max(0, ...spans) : null,
      longTaskTotalMs: supported ? spans.reduce((sum, duration) => sum + duration, 0) : null,
      blockingBeyond50ms: supported ? spans.reduce((sum, duration) => sum + Math.max(0, duration - 50), 0) : null,
      heartbeatMaxLagMs: Math.max(0, ...lag),
      heapUsedAtStartBytes: heapAtStart,
      heapUsedObservedPeakBytes: heapAtStart === null ? null : heapPeak,
      heapMeasurement: '16 ms in-renderer samples plus endpoints; lower bound, may miss synchronous allocation peaks',
    },
  }
  await benchWindow.__benchEvent({ type: 'metric', metric })
  return error ? { ok: false } : { ok: true, value: value as T }
}

function assert(value: unknown, message: string): asserts value {
  if (!value)
    throw new Error(`Benchmark integrity check failed: ${message}`)
}

async function archiveInfo(archive: WorkspaceArchive, fixture: CapacityFixture, sourceVerified: boolean) {
  const counts = countWorkspaceArchive(archive)
  assert(JSON.stringify(counts) === JSON.stringify(fixture.expectedCounts), 'archive counts differ from generated fixture')
  return {
    counts,
    archiveRecords: archive.records.length,
    archiveUtf8Bytes: encoder.encode(JSON.stringify(archive)).length,
    httpImportBodyUtf8Bytes: encoder.encode(JSON.stringify({ action: 'import', archive, expectedTarget: `sha256:${'0'.repeat(64)}` })).length,
    attachments: fixture.attachments,
    attachmentBytes: fixture.attachmentBytes,
    ...(sourceVerified ? { projectWrites: fixture.projectWrites } : {}),
    countNotes: 'messages counts turns; resources/bytes exclude AI attachments; HTTP body includes a representative expectedTarget checksum',
  }
}

async function verifyCopied(sourceChecksum: string, target: StorageAdapter, source: StorageAdapter, fixture: CapacityFixture) {
  await readCapacity(target, fixture)
  assert(await target.records.get('preferences', 'bench-target-only') === 'keep', 'target-only record disappeared')
  assert((await source.exportArchive()).checksum === sourceChecksum, 'source changed during transfer')
  const sourceArchive = await source.exportArchive()
  const copied = new Map((await target.exportArchive()).records.map(entry => [entry.key, JSON.stringify(entry)]))
  for (const entry of sourceArchive.records)
    assert(copied.get(entry.key) === JSON.stringify(entry), `source record not preserved: ${entry.key}`)
}

async function run(input: RunInput) {
  const operations = new Set(input.operations)
  const stores: StorageAdapter[] = []
  const names: string[] = []
  const sources: Partial<Record<'local' | 'database', { adapter: StorageAdapter, fixture: CapacityFixture, checksum: string }>> = {}
  async function lifecycle(stage: string, detail?: string) {
    await benchWindow.__benchEvent({ type: 'lifecycle', scope: 'browser', profile: input.profile.name, iteration: input.iteration, warmup: input.warmup, stage, detail })
  }
  async function local() {
    const name = `configform-capacity-benchmark-${crypto.randomUUID()}`
    names.push(name)
    const adapter = await LocalStorageAdapter.open(name)
    stores.push(adapter)
    return adapter
  }
  async function database(url: string) {
    const adapter = await DatabaseStorageAdapter.open(url)
    stores.push(adapter)
    return adapter
  }
  async function checked(input: Parameters<typeof measure>[1], mode: string, action: () => Promise<unknown>) {
    const start = performance.now()
    try {
      await action()
    }
    catch (error) {
      await benchWindow.__benchEvent({ type: 'validation-error', operation: input, mode, error: failure(error) })
      throw error
    }
    return performance.now() - start
  }
  async function integrity(mode: string, verifiedOperations: string[]) {
    await benchWindow.__benchEvent({ type: 'integrity', profile: input.profile.name, iteration: input.iteration, warmup: input.warmup, mode, operations: verifiedOperations, success: true })
  }
  async function skipped(mode: string, skippedOperations: string[], reason: string) {
    await benchWindow.__benchEvent({ type: 'skipped', profile: input.profile.name, iteration: input.iteration, warmup: input.warmup, mode, operations: skippedOperations.filter(operation => operations.has(operation)), reason })
  }

  try {
    for (const mode of ['local', 'database'] as const) {
      try {
        const adapter = mode === 'local' ? await local() : await database(input.databaseUrls.source)
        let fixture: CapacityFixture
        if (operations.has('save')) {
          const saved = await measure(input, 'save', mode, () => populateCapacity(adapter, input.profile))
          if (!saved.ok) {
            await skipped(mode, ['save-edit', 'read', 'backup', 'restore'], 'fixture save failed; no complete source exists')
            continue
          }
          fixture = saved.value
        }
        else {
          fixture = await populateCapacity(adapter, input.profile)
        }
        if (operations.has('save-edit')) {
          const saved = await measure(input, 'save-edit', mode, async () => {
            await saveCapacityEdit(adapter, fixture)
          })
          if (!saved.ok) {
            await skipped(mode, ['read', 'backup', 'restore'], 'incremental save failed; source revision could not be verified')
            continue
          }
        }
        let sourceVerified = false
        if (operations.has('read')) {
          await measure(input, 'read', mode, () => readCapacity(adapter, fixture, { verify: false }))
        }
        try {
          await checked('read', mode, () => readCapacity(adapter, fixture))
          sourceVerified = true
          await integrity(mode, ['save', 'save-edit', 'read'])
        }
        catch {
          // A broken direct-read codec need not prevent archive/export diagnosis.
          // The affected metrics remain unverified and are excluded from quantiles.
        }
        let backup: string
        let archive: WorkspaceArchive
        if (operations.has('backup')) {
          const saved = await measure(input, 'backup', mode, async (phases) => {
            const exported = await stage(phases, 'exportArchive', () => adapter.exportArchive())
            const text = await stage(phases, 'JSON.stringify', () => JSON.stringify(exported))
            return { archive: exported, text }
          })
          if (!saved.ok) {
            await skipped(mode, ['restore'], 'backup failed; no valid archive exists')
            continue
          }
          backup = saved.value.text
          archive = saved.value.archive
        }
        else {
          archive = await adapter.exportArchive()
          backup = JSON.stringify(archive)
        }
        const checksum = archive.checksum
        await benchWindow.__benchEvent({ type: 'fixture', mode, profile: input.profile.name, iteration: input.iteration, warmup: input.warmup, data: await archiveInfo(archive, fixture, sourceVerified) })
        if (sourceVerified)
          await integrity(mode, ['backup'])
        sources[mode] = { adapter, fixture, checksum }
        if (operations.has('restore')) {
          const target = mode === 'local' ? await local() : await database(input.databaseUrls.restore)
          await target.records.write('preferences', [{ key: 'bench-target-only', value: 'keep' }])
          const restored = await measure(input, 'restore', mode, async (phases) => {
            const parsed = await stage(phases, 'JSON.parse', () => JSON.parse(backup))
            // Match the real file-import path: readBackup validates once before
            // prepareWorkspaceTransfer performs its own independent validation.
            const validated = await stage(phases, 'validateInput', () => validateWorkspaceArchive(parsed))
            const measuredTarget = instrument(target, phases, 'target')
            const plan = await stage(phases, 'prepare', () => prepareWorkspaceTransfer(validated, measuredTarget))
            await stage(phases, 'execute', () => executeWorkspaceTransfer(plan, measuredTarget))
          })
          if (restored.ok) {
            await checked('restore', mode, () => verifyCopied(checksum, target, adapter, fixture))
            await integrity(mode, ['restore'])
          }
        }
      }
      catch (error) {
        await benchWindow.__benchEvent({ type: 'operation-error', profile: input.profile.name, iteration: input.iteration, warmup: input.warmup, mode, error: failure(error) })
      }
    }
    for (const [from, to, operation] of [
      ['local', 'database', 'migrate-to-database'],
      ['database', 'local', 'migrate-to-local'],
    ] as const) {
      const source = sources[from]
      if (!operations.has(operation))
        continue
      if (!source) {
        await skipped(`${from}->${to}`, [operation], 'complete source archive unavailable after an earlier failure')
        continue
      }
      try {
        const target = to === 'local' ? await local() : await database(input.databaseUrls.migration)
        await target.records.write('preferences', [{ key: 'bench-target-only', value: 'keep' }])
        const result = await measure(input, operation, `${from}->${to}`, async (phases) => {
          const measuredSource = instrument(source.adapter, phases, 'source')
          const measuredTarget = instrument(target, phases, 'target')
          const archive = await stage(phases, 'initialExport', () => measuredSource.exportArchive())
          const plan = await stage(phases, 'prepare', () => prepareWorkspaceTransfer(archive, measuredTarget))
          await stage(phases, 'execute', () => executeWorkspaceTransfer(plan, measuredTarget, { source: measuredSource }))
        })
        if (result.ok) {
          await checked(operation, `${from}->${to}`, () => verifyCopied(source.checksum, target, source.adapter, source.fixture))
          await integrity(`${from}->${to}`, [operation])
        }
      }
      catch (error) {
        await benchWindow.__benchEvent({ type: 'operation-error', profile: input.profile.name, iteration: input.iteration, warmup: input.warmup, operation, mode: `${from}->${to}`, error: failure(error) })
      }
    }
  }
  finally {
    await lifecycle('close-adapters.begin', `${stores.length} adapters`)
    for (const adapter of stores)
      adapter.close()
    await lifecycle('close-adapters.end')
    for (const name of names) {
      await lifecycle('delete-indexeddb.begin', name)
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error(`Benchmark IndexedDB cleanup timed out after ${input.cleanupTimeoutMs} ms: ${name}`)), input.cleanupTimeoutMs)
        const request = indexedDB.deleteDatabase(name)
        request.onsuccess = () => {
          clearTimeout(timeout)
          resolve()
        }
        request.onerror = () => {
          clearTimeout(timeout)
          reject(request.error)
        }
        request.onblocked = () => {
          clearTimeout(timeout)
          reject(new Error(`Benchmark database remained open: ${name}`))
        }
      })
      await lifecycle('delete-indexeddb.end', name)
    }
    await lifecycle('run.end')
  }
}

async function persistenceProbe(input: PersistenceProbeInput): Promise<PersistenceProbeState> {
  const dbName = input.action === 'create' ? `configform-disk-persistence-probe-${crypto.randomUUID()}` : input.dbName
  const adapter = await LocalStorageAdapter.open(dbName)
  try {
    const fixture = input.action === 'create'
      ? await populateCapacity(adapter, {
          ...capacityProfiles.smoke!,
          name: 'disk-persistence-probe',
          projects: 1,
          pagesPerProject: 1,
          versionsPerProject: 1,
          nodesPerPage: 1,
          resourcesPerProject: 1,
          resourceBytes: 4 * 1024 * 1024,
          sessionsPerProject: 1,
          turnsPerSession: 2,
          attachmentsPerSession: 1,
          attachmentBytes: 256,
          turnTextBytes: 128,
          draftProjects: 1,
        })
      : input.fixture
    await readCapacity(adapter, fixture)
    const archive = await adapter.exportArchive()
    if (input.action === 'read')
      assert(archive.checksum === input.checksum, 'persistent IndexedDB archive changed after closing and restarting Chromium')
    return { dbName, fixture, checksum: archive.checksum }
  }
  finally {
    // Deliberately keep this database. The controller must close Chromium, then
    // reopen the SAME disk profile and origin before invoking action: 'read'.
    adapter.close()
  }
}

benchWindow.runStorageBenchmark = run
benchWindow.runStoragePersistenceProbe = persistenceProbe
benchWindow.storageBenchmarkProfiles = capacityProfiles
