#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, statfs, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import os from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const workbench = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repository = resolve(workbench, '../../..')
const require = createRequire(import.meta.url)
const { build } = require(require.resolve('esbuild', { paths: [dirname(require.resolve('vite/package.json'))] }))
const args = Object.fromEntries(process.argv.slice(2).map((arg, index, array) => arg.startsWith('--') ? [arg.slice(2), array[index + 1]?.startsWith('--') ? true : array[index + 1] ?? true] : null).filter(Boolean))
const samples = Number(args.samples ?? 20)
const warmup = Number(args.warmup ?? 1)
if (!Number.isSafeInteger(samples) || samples < 1 || !Number.isSafeInteger(warmup) || warmup < 0)
  throw new Error('--samples must be positive; --warmup must be nonnegative. Use at least 20 samples for a useful P95.')
const profiles = String(args.profiles ?? 'smoke').split(',')
const override = args.override ? JSON.parse(String(args.override)) : {}
const customProfile = args['profile-file'] ? JSON.parse(await readFile(resolve(String(args['profile-file'])), 'utf8')) : null
const operations = String(args.operations ?? 'save,save-edit,read,backup,restore,migrate-to-database,migrate-to-local').split(',')
const allowedOperations = new Set(['save', 'save-edit', 'read', 'backup', 'restore', 'migrate-to-database', 'migrate-to-local'])
if (operations.some(operation => !allowedOperations.has(operation)))
  throw new Error(`Unknown operation. Choose: ${[...allowedOperations].join(', ')}`)
const output = resolve(String(args.output ?? join(workbench, 'dist/storage-benchmark.json')))
const timeoutMs = Number(args['timeout-ms'] ?? 1_800_000)
const cleanupTimeoutMs = Number(args['cleanup-timeout-ms'] ?? 15_000)
if (!Number.isSafeInteger(cleanupTimeoutMs) || cleanupTimeoutMs < 1000)
  throw new Error('--cleanup-timeout-ms must be an integer of at least 1000 ms')
const cacheRoot = join(workbench, 'node_modules/.cache')
await mkdir(cacheRoot, { recursive: true })
const temporary = await mkdtemp(join(cacheRoot, 'storage-benchmark-'))
const requestedStorageRoot = args['storage-root'] ? resolve(String(args['storage-root'])) : null
if (requestedStorageRoot)
  await mkdir(requestedStorageRoot, { recursive: true })
const storageDirectory = requestedStorageRoot ? await mkdtemp(join(requestedStorageRoot, 'configform-storage-benchmark-')) : temporary
const profileRoot = join(storageDirectory, 'chromium-profiles')
const sqliteWorkspaceRoot = join(storageDirectory, 'sqlite-workspaces')
await mkdir(profileRoot, { recursive: true })
await mkdir(sqliteWorkspaceRoot, { recursive: true })
const provenanceFiles = [
  'packages/ConfigForm/model/src/storage/services/workspace-archive.ts',
  'packages/ConfigForm/workbench/src/storage/services/workspace-transfer.ts',
  'packages/ConfigForm/workbench/src/storage/adapters/workspace-storage.ts',
  'packages/ConfigForm/studio/src/services/client.ts',
  'packages/ConfigForm/local/src/services/server.ts',
  'packages/ConfigForm/local/src/services/sqlite-workspace.ts',
  'packages/ConfigForm/workbench/tests/helpers/storage-capacity-fixture.ts',
  'packages/ConfigForm/workbench/scripts/bench-storage.mjs',
  'packages/ConfigForm/workbench/bench/storage/browser.ts',
  'packages/ConfigForm/workbench/bench/storage/backend.ts',
  'pnpm-lock.yaml',
]
const sourceHashes = Object.fromEntries(await Promise.all(provenanceFiles.map(async path => [path, createHash('sha256').update(await readFile(join(repository, path))).digest('hex')])))
const cgroup = Object.fromEntries(await Promise.all(['cpu.max', 'memory.max', 'memory.current'].map(async file => [file, await readFile(`/sys/fs/cgroup/${file}`, 'utf8').then(value => value.trim()).catch(() => null)])))

const report = {
  schemaVersion: 1,
  label: String(args.label ?? 'working-tree'),
  startedAt: new Date().toISOString(),
  finishedAt: null,
  status: 'running',
  environment: { node: process.version, platform: process.platform, arch: process.arch, release: os.release(), cpus: os.cpus().length, cpuModel: os.cpus()[0]?.model, totalMemoryBytes: os.totalmem(), cgroup, chromium: null, realIndexedDB: true, realSQLiteHttp: true, browserContextMode: 'persistent-user-data-dir', browserProcessPolicy: 'new Chromium process for every iteration', indexedDbPersistenceValidated: false, filesystem: null },
  provenance: { commitSha: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repository, encoding: 'utf8' }).trim(), workingTreeStatus: execFileSync('git', ['status', '--porcelain'], { cwd: repository, encoding: 'utf8' }).trim(), sourceHashes, browserBundleSha256: null, backendBundleSha256: null },
  settings: { profiles, override, customProfile, samples, warmup, operations, rssSampleIntervalMs: 10, processListRefreshIntervalMs: 100, timeoutMs, cleanupTimeoutMs, requestedStorageRoot, storageDirectory },
  methodology: {
    timings: 'Browser performance.now; setup, server instrumentation, RSS sampling setup and independent integrity verification excluded. save includes deterministic fixture construction; save-edit commits one existing project without writing new resources; read fetches every current/historic document, blob, chat, template and draft without test comparisons.',
    migrations: 'initial source export + prepare + execute including source re-export, target transaction and target re-export/validation. A separate complete comparison confirms every source record and target-only data after timing.',
    stages: 'Stages can be nested (for example execute contains adapter export/import calls); durations must not be summed as disjoint phases.',
    backup: 'exportArchive plus JSON.stringify; no physical download dialog or OS filesystem write',
    restore: 'JSON.parse + initial validateWorkspaceArchive (matching UI readBackup) + prepare + execute against an empty target with one target-only preference. File.text/file selection and editor flush are excluded.',
    quantiles: 'nearest rank ceil(q*n); only successful measured samples; failures and warmups preserved in raw data; n<20 is descriptive only',
    rss: 'Independent controller process samples Linux /proc every 10ms using OS PIDs from browser-level CDP SystemInfo.getProcessInfo, refreshed on a separate 100ms timer. OS reads of known PIDs continue even if CDP refresh is delayed by browser work. Renderer RSS sums renderer processes; browserProcessesRSS sums all processes reported by CDP, not a complete OS process tree. Shared pages may be counted multiple times. Missing/unreadable process samples are diagnosed and unavailable peaks are null. Actual sampling intervals and process-list age are recorded. Observed peaks are lower bounds. Server lifetimeMaxRss is process.resourceUsage, cumulative across samples.',
    heap: 'Browser and server heap samples run inside their event loops and may miss allocations within synchronous tasks; do not treat these as true peaks.',
    blocking: 'PerformanceObserver longtask entries overlapping the operation, flushed after its last task, plus 16ms timer lag. blockingBeyond50ms is not Lighthouse Total Blocking Time. Node event-loop delay is reported separately.',
    isolation: 'Each iteration launches a NEW Chromium process using launchPersistentContext with its own temporary disk-backed userDataDir; no incognito/non-persistent context is used. SQLite workspaces are created under the same explicit disk-backed storage root, never os.tmpdir. The persistent context and its complete browser are closed before closing backend services, then the profile is removed. Browser/renderer/page state is cold per iteration; startup and teardown are outside operation timings. The Node backend process remains alive across iterations. No production workspace is used. Cleanup has separate short timeouts and logs; failures fail the run.',
    persistence: 'Before any measured iteration, the real LocalStorageAdapter writes a one-project fixture with a 4 MiB resource, chat/attachment and recovery draft. Chromium is completely closed, nonzero IndexedDB files are checked on disk, and the same userDataDir/origin is reopened in a new browser process for full fixture readback and archive-checksum comparison. Failure prevents the measured matrix. This untimed probe is recorded separately.',
  },
  fixtures: [],
  metrics: [],
  errors: [],
  skipped: [],
  console: [],
  summaries: [],
  lifecycle: [],
  persistenceProbe: { status: 'pending' },
  workspaces: [],
}
function quantile(values, q) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted.length ? sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)] : null
}
function summarize() {
  const groups = new Map()
  for (const metric of report.metrics.filter(metric => !metric.warmup)) {
    const key = `${metric.profile}/${metric.mode}/${metric.operation}`
    const rows = groups.get(key) ?? []
    rows.push(metric)
    groups.set(key, rows)
  }
  report.summaries = [...groups].map(([key, rows]) => {
    const passed = rows.filter(row => !row.error && row.integrity === true)
    const values = passed.map(row => row.durationMs)
    const peak = (path) => {
      const vals = passed.map(row => path.reduce((value, key) => value?.[key], row)).filter(value => typeof value === 'number')
      return vals.length ? Math.max(...vals) : null
    }
    return {
      key,
      attempted: rows.length,
      successful: values.length,
      failed: rows.filter(row => row.error || row.integrity === false).length,
      unverified: rows.filter(row => !row.error && row.integrity == null).length,
      p50Ms: quantile(values, 0.5),
      p95Ms: quantile(values, 0.95),
      minMs: values.length ? Math.min(...values) : null,
      maxMs: values.length ? Math.max(...values) : null,
      p95Interpretation: values.length < 20 ? 'descriptive only: fewer than 20 successful samples' : '20+ samples; empirical percentile, not a confidence bound',
      rendererRssObservedPeakBytes: peak(['memory', 'rendererRssObservedPeakBytes']),
      browserProcessesRssObservedPeakBytes: peak(['memory', 'browserProcessesRssObservedPeakBytes']),
      serverRssObservedPeakBytes: peak(['memory', 'serverRssObservedPeakBytes']),
      browserHeapObservedPeakBytes: peak(['browser', 'heapUsedObservedPeakBytes']),
      longTaskMaxMs: peak(['browser', 'longTaskMaxMs']),
      heartbeatMaxLagMs: peak(['browser', 'heartbeatMaxLagMs']),
      serverEventLoopDelayMaxMs: peak(['server', 'eventLoopDelayMs', 'max']),
    }
  })
}
let checkpointWrites = Promise.resolve()
function checkpoint() {
  summarize()
  const contents = `${JSON.stringify(report, null, 2)}\n`
  checkpointWrites = checkpointWrites.then(async () => {
    await mkdir(dirname(output), { recursive: true })
    await writeFile(output, contents)
  })
  return checkpointWrites
}

let currentRun = {}
async function lifecycle(scope, stage, detail) {
  const event = { at: new Date().toISOString(), ...currentRun, scope, stage, ...(detail ? { detail } : {}) }
  report.lifecycle.push(event)
  process.stdout.write(`[lifecycle] ${currentRun.profile ?? ''} #${currentRun.iteration ?? ''} ${scope}:${stage}${detail ? ` ${detail}` : ''}\n`)
  await checkpoint()
}

let backend
let backendUnhealthy = false
let staticServer
let browser
let browserCdp
let context
let page
let currentProfileDirectory
let browserGeneration = 0
let memoryTimer
let processListTimer
let memorySamplePromise
let processRefreshPromise
let trackedProcesses = []
let processListUpdatedAt = 0
let processListError = null
let activeMeasurement
let nextMessageId = 0
const pending = new Map()
function backendCall(action, data = {}) {
  return new Promise((resolve, reject) => {
    if (!backend?.connected) {
      reject(new Error(`Backend is disconnected during ${action}`))
      return
    }
    const id = ++nextMessageId
    const budget = ['open', 'close-all'].includes(action) ? cleanupTimeoutMs : timeoutMs
    const timer = setTimeout(() => {
      pending.delete(id)
      if (action === 'close-all')
        backendUnhealthy = true
      reject(new Error(`Backend ${action} timed out after ${budget} ms`))
    }, budget)
    pending.set(id, {
      resolve: (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      reject: (error) => {
        clearTimeout(timer)
        reject(error)
      },
    })
    backend.send({ id, action, ...data })
  })
}

async function rss(pid) {
  try {
    const content = await readFile(`/proc/${pid}/status`, 'utf8')
    const match = /^VmRSS:\s+(\d+)\s+kB$/m.exec(content)
    const bytes = match ? Number(match[1]) * 1024 : 0
    return bytes > 0 ? { bytes, error: null } : { bytes: null, error: `PID ${pid}: VmRSS unavailable or process exiting` }
  }
  catch (error) { return { bytes: null, error: `PID ${pid}: ${error.code ?? error.message}` } }
}
async function refreshProcesses() {
  if (processRefreshPromise)
    return processRefreshPromise
  if (!browserCdp)
    return
  const generation = browserGeneration
  const session = browserCdp
  const refresh = Promise.resolve().then(async () => {
    try {
      const result = await session.send('SystemInfo.getProcessInfo')
      if (generation !== browserGeneration)
        return
      trackedProcesses = [...new Map(result.processInfo.filter(item => Number.isSafeInteger(item.id) && item.id > 0).map(item => [item.id, { pid: item.id, type: item.type }])).values()]
      processListUpdatedAt = performance.now()
      processListError = trackedProcesses.some(item => item.type === 'renderer') ? null : 'CDP process list contains no renderer PID'
    }
    catch (error) {
      if (generation === browserGeneration)
        processListError = `CDP process listing failed: ${error.message}`
    }
  }).finally(() => {
    if (generation === browserGeneration && processRefreshPromise === refresh)
      processRefreshPromise = undefined
  })
  processRefreshPromise = refresh
  return refresh
}
async function sampleMemory() {
  if (memorySamplePromise)
    return memorySamplePromise
  const measurement = activeMeasurement
  if (!measurement || !browser || process.platform !== 'linux')
    return
  const generation = browserGeneration
  const sample = Promise.resolve().then(async () => {
    if (generation !== browserGeneration || measurement !== activeMeasurement)
      return
    const now = performance.now()
    const processListAgeMs = processListUpdatedAt ? now - processListUpdatedAt : 0
    const listingError = processListError
    const processes = [...trackedProcesses]
    const rows = await Promise.all(processes.map(async item => ({ ...item, ...await rss(item.pid) })))
    const server = await rss(backend.pid)
    if (generation !== browserGeneration || measurement !== activeMeasurement)
      return
    if (measurement.lastSampleAt !== null)
      measurement.intervals.push(now - measurement.lastSampleAt)
    measurement.lastSampleAt = now
    measurement.maxProcessListAgeMs = Math.max(measurement.maxProcessListAgeMs, processListAgeMs)
    const renderers = rows.filter(row => row.type === 'renderer')
    measurement.samples++
    for (const row of rows)
      measurement.observedProcesses.set(row.pid, row.type)
    if (renderers.length && renderers.every(row => row.bytes !== null)) {
      measurement.rendererRssSamples++
      measurement.rendererRssObservedPeakBytes = Math.max(measurement.rendererRssObservedPeakBytes ?? 0, renderers.reduce((sum, row) => sum + row.bytes, 0))
    }
    if (rows.length && rows.every(row => row.bytes !== null)) {
      measurement.browserProcessesRssSamples++
      measurement.browserProcessesRssObservedPeakBytes = Math.max(measurement.browserProcessesRssObservedPeakBytes ?? 0, rows.reduce((sum, row) => sum + row.bytes, 0))
    }
    if (server.bytes !== null) {
      measurement.serverRssSamples++
      measurement.serverRssObservedPeakBytes = Math.max(measurement.serverRssObservedPeakBytes ?? 0, server.bytes)
    }
    const errors = [listingError, ...rows.map(row => row.error), server.error].filter(Boolean)
    for (const error of errors)
      measurement.diagnostics[error] = (measurement.diagnostics[error] ?? 0) + 1
  }).finally(() => {
    if (generation === browserGeneration && memorySamplePromise === sample)
      memorySamplePromise = undefined
  })
  memorySamplePromise = sample
  return sample
}

function memoryResult(measurement) {
  if (!measurement)
    return null
  const { intervals, lastSampleAt: _, observedProcesses, ...result } = measurement
  return {
    ...result,
    processSource: 'browser-level CDP SystemInfo.getProcessInfo',
    observedProcesses: [...observedProcesses].map(([pid, type]) => ({ pid, type })),
    actualSampleIntervalMs: { count: intervals.length, min: intervals.length ? Math.min(...intervals) : null, p50: quantile(intervals, 0.5), p95: quantile(intervals, 0.95), max: intervals.length ? Math.max(...intervals) : null },
  }
}

async function deadline(promise, ms, label) {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms) }),
    ])
  }
  finally { clearTimeout(timer) }
}

async function filesystemInfo(directory) {
  const value = await statfs(directory)
  let df = null
  let dfError = null
  try {
    df = execFileSync('df', ['-PT', directory], { encoding: 'utf8' }).trim()
  }
  catch (error) { dfError = error.message }
  return {
    directory,
    type: Number(value.type),
    typeHex: `0x${Number(value.type).toString(16)}`,
    blockSize: Number(value.bsize),
    blocks: Number(value.blocks),
    availableBlocks: Number(value.bavail),
    availableBytes: Number(value.bsize) * Number(value.bavail),
    isTmpfs: process.platform === 'linux' && Number(value.type) === 0x01021994,
    df,
    dfError,
  }
}

async function indexedDbFiles(userDataDir) {
  const files = []
  async function visit(directory, insideIndexedDb = false) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const filename = join(directory, entry.name)
      if (entry.isDirectory()) {
        await visit(filename, insideIndexedDb || entry.name === 'IndexedDB')
      }
      else if (insideIndexedDb && entry.isFile()) {
        const value = await stat(filename)
        files.push({ path: relative(userDataDir, filename), bytes: value.size, allocatedBytes: typeof value.blocks === 'number' ? value.blocks * 512 : null })
      }
    }
  }
  await visit(userDataDir)
  return { count: files.length, bytes: files.reduce((sum, item) => sum + item.bytes, 0), files }
}

function stopSampler() {
  clearInterval(memoryTimer)
  clearInterval(processListTimer)
  memoryTimer = undefined
  processListTimer = undefined
  browserGeneration++
  browserCdp = undefined
  trackedProcesses = []
  processListUpdatedAt = 0
  processListError = null
  processRefreshPromise = undefined
  memorySamplePromise = undefined
  activeMeasurement = undefined
}

async function closePersistentBrowser() {
  stopSampler()
  if (!context)
    return { browserDisconnected: true }
  await lifecycle('runner', 'persistent-browser-close.begin', currentProfileDirectory)
  const closingBrowser = browser
  await deadline(context.close(), cleanupTimeoutMs, 'Persistent Chromium close')
  if (closingBrowser?.isConnected())
    throw new Error('Chromium remained connected after closing its persistent context')
  page = undefined
  context = undefined
  browser = undefined
  await lifecycle('runner', 'persistent-browser-close.end', currentProfileDirectory)
  return { browserDisconnected: true }
}

async function removeProfile(directory) {
  await lifecycle('runner', 'profile-remove.begin', directory)
  await deadline(rm(directory, { recursive: true, force: true }), cleanupTimeoutMs, 'Chromium profile removal')
  if (currentProfileDirectory === directory)
    currentProfileDirectory = undefined
  await lifecycle('runner', 'profile-remove.end', directory)
}

try {
  await build({ entryPoints: [join(workbench, 'bench/storage/browser.ts')], outfile: join(temporary, 'browser.js'), platform: 'browser', format: 'esm', bundle: true, conditions: ['source'], sourcemap: true, minify: false, logLevel: 'warning' })
  await build({ entryPoints: [join(workbench, 'bench/storage/backend.ts')], outfile: join(temporary, 'backend.mjs'), platform: 'node', format: 'esm', bundle: true, conditions: ['source'], sourcemap: true, banner: { js: 'import { createRequire as __benchCreateRequire } from "node:module"; const require = __benchCreateRequire(import.meta.url);' }, logLevel: 'warning' })
  report.provenance.browserBundleSha256 = createHash('sha256').update(await readFile(join(temporary, 'browser.js'))).digest('hex')
  report.provenance.backendBundleSha256 = createHash('sha256').update(await readFile(join(temporary, 'backend.mjs'))).digest('hex')
  if (args['build-only']) {
    process.stdout.write('Storage benchmark browser and backend compiled successfully.\n')
  }
  else {
    report.environment.filesystem = {
      browserProfiles: await filesystemInfo(profileRoot),
      sqliteWorkspaces: await filesystemInfo(sqliteWorkspaceRoot),
    }
    await checkpoint()
    if (Object.values(report.environment.filesystem).some(value => value.isTmpfs))
      throw new Error('Disk performance measurements require disk-backed Chromium and SQLite directories. tmpfs was detected; choose --storage-root on a real filesystem.')
    backend = spawn(process.execPath, ['--enable-source-maps', join(temporary, 'backend.mjs')], { cwd: repository, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
    let backendReady
    const ready = new Promise((resolve, reject) => {
      backendReady = resolve
      backend.once('error', reject)
      backend.once('exit', (code, signal) => reject(new Error(`Backend exited before ready: ${code ?? signal}`)))
    })
    backend.on('message', (message) => {
      if (message.type === 'lifecycle')
        void lifecycle('backend', message.stage, message.detail)
      if (message.ready)
        backendReady(message)
      const request = pending.get(message.id)
      if (request) {
        pending.delete(message.id)
        message.error ? request.reject(new Error(message.error.message)) : request.resolve(message.result)
      }
    })
    backend.on('exit', (code, signal) => {
      for (const request of pending.values())
        request.reject(new Error(`Backend exited: ${code ?? signal}`))
      pending.clear()
    })
    backend.stderr.on('data', (chunk) => {
      if (report.console.length < 100)
        report.console.push({ source: 'server', message: chunk.toString().slice(0, 5000) })
    })
    await ready
    staticServer = createServer(async (request, response) => {
      if (request.url === '/browser.js' || request.url === '/browser.js.map') {
        response.setHeader('Content-Type', 'text/javascript')
        response.end(await readFile(join(temporary, request.url.slice(1))))
      }
      else {
        response.setHeader('Content-Type', 'text/html')
        response.end('<!doctype html><html><head><meta charset="utf-8"><title>ConfigForm Storage Benchmark</title></head><body><p>Isolated storage benchmark</p><script type="module" src="/browser.js"></script></body></html>')
      }
    })
    await new Promise(resolve => staticServer.listen(0, '127.0.0.1', resolve))
    const origin = `http://127.0.0.1:${staticServer.address().port}`
    const managed = chromium.executablePath()
    const system = ['/usr/lib/chromium/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium-browser'].find(path => existsSync(path))
    const executablePath = args.chromium ? resolve(String(args.chromium)) : process.env.CHROMIUM_EXECUTABLE_PATH ?? (existsSync(managed) ? managed : system)
    report.environment.chromiumExecutable = executablePath ?? 'Playwright managed Chromium'
    async function handleBenchEvent(event) {
      if (event.type === 'lifecycle') {
        await lifecycle('browser', event.stage, event.detail)
      }
      else if (event.type === 'begin') {
        await backendCall('begin')
        await refreshProcesses()
        activeMeasurement = { id: event.id, supported: process.platform === 'linux', samples: 0, rendererRssSamples: 0, browserProcessesRssSamples: 0, serverRssSamples: 0, rendererRssObservedPeakBytes: null, browserProcessesRssObservedPeakBytes: null, serverRssObservedPeakBytes: null, lastSampleAt: null, intervals: [], maxProcessListAgeMs: 0, observedProcesses: new Map(), diagnostics: {} }
        await sampleMemory()
      }
      else if (event.type === 'metric') {
        await sampleMemory()
        const server = await backendCall('end')
        // Wait for any OS read started during backend diagnostics before sealing
        // this sample. Late reads must never mutate a metric already reported.
        await sampleMemory()
        const measurement = activeMeasurement
        activeMeasurement = undefined
        const memory = memoryResult(measurement)
        report.metrics.push({ ...event.metric, memory, server, integrity: null })
        const m = event.metric
        process.stdout.write(`${m.warmup ? 'warmup' : 'sample'} ${m.profile} #${m.iteration} ${m.mode}/${m.operation}: ${m.durationMs.toFixed(1)} ms${m.error ? ` FAILED ${m.error.message}` : ''}\n`)
        await checkpoint()
      }
      else if (event.type === 'fixture') {
        report.fixtures.push(event)
        await checkpoint()
      }
      else if (event.type === 'skipped') {
        report.skipped.push(event)
        await checkpoint()
      }
      else if (event.type === 'integrity') {
        for (const metric of report.metrics.filter(metric => metric.profile === event.profile && metric.iteration === event.iteration && metric.warmup === event.warmup && metric.mode === event.mode && event.operations.includes(metric.operation)))
          metric.integrity = event.success
        await checkpoint()
      }
      else {
        report.errors.push(event)
        if (event.type === 'validation-error') {
          const metric = report.metrics.findLast(metric => metric.mode === event.mode && metric.operation === event.operation)
          if (metric)
            metric.integrity = false
        }
        await checkpoint()
      }
    }
    async function initPage(userDataDir) {
      stopSampler()
      currentProfileDirectory = userDataDir
      context = await chromium.launchPersistentContext(userDataDir, { headless: true, executablePath, args: ['--enable-precise-memory-info', '--disable-dev-shm-usage'] })
      browser = context.browser()
      if (!browser)
        throw new Error('The persistent Chromium context did not expose its browser connection')
      browserCdp = await browser.newBrowserCDPSession()
      report.environment.chromium = browser.version()
      page = context.pages()[0] ?? await context.newPage()
      page.on('pageerror', error => report.console.push({ source: 'browser', message: error.message }))
      await page.exposeFunction('__benchEvent', handleBenchEvent)
      await page.goto(origin, { timeout: cleanupTimeoutMs })
      await page.waitForFunction(() => typeof window.runStorageBenchmark === 'function' && typeof window.runStoragePersistenceProbe === 'function', undefined, { timeout: cleanupTimeoutMs })
      await refreshProcesses()
      memoryTimer = setInterval(() => {
        void sampleMemory()
      }, 10)
      processListTimer = setInterval(() => {
        void refreshProcesses()
      }, 100)
    }
    let builtins
    const probeDirectory = await mkdtemp(join(profileRoot, 'persistence-probe-'))
    currentRun = { profile: 'disk-persistence-probe', iteration: 0, warmup: false }
    report.persistenceProbe = { status: 'running', includedInTimingStatistics: false, origin, userDataDir: probeDirectory, filesystem: await filesystemInfo(probeDirectory), profileRemoved: false }
    try {
      await lifecycle('runner', 'persistence-probe.create.begin', probeDirectory)
      await initPage(probeDirectory)
      builtins = await page.evaluate(() => window.storageBenchmarkProfiles)
      report.persistenceProbe.firstBrowserVersion = browser.version()
      report.persistenceProbe.firstBrowserProcesses = [...trackedProcesses]
      const source = await deadline(page.evaluate(() => window.runStoragePersistenceProbe({ action: 'create' })), 120_000, 'Persistent IndexedDB fixture creation')
      report.persistenceProbe.source = source
      await lifecycle('runner', 'persistence-probe.create.end')
      report.persistenceProbe.firstClose = await closePersistentBrowser()
      const diskFiles = await indexedDbFiles(probeDirectory)
      report.persistenceProbe.indexedDbFilesAfterBrowserClose = diskFiles
      await checkpoint()
      if (!diskFiles.count || diskFiles.bytes <= 0)
        throw new Error('No nonempty IndexedDB files were found after closing persistent Chromium')
      await lifecycle('runner', 'persistence-probe.reopen.begin', probeDirectory)
      await initPage(probeDirectory)
      report.persistenceProbe.secondBrowserVersion = browser.version()
      report.persistenceProbe.secondBrowserProcesses = [...trackedProcesses]
      const restored = await deadline(page.evaluate(value => window.runStoragePersistenceProbe({ action: 'read', ...value }), source), 120_000, 'Persistent IndexedDB readback after full Chromium restart')
      report.persistenceProbe.readback = { checksum: restored.checksum, counts: restored.fixture.expectedCounts, completeFixtureVerified: true }
      if (restored.checksum !== source.checksum)
        throw new Error('Persistent IndexedDB checksum changed after full Chromium restart')
      report.persistenceProbe.secondClose = await closePersistentBrowser()
      report.persistenceProbe.status = 'passed'
      report.environment.indexedDbPersistenceValidated = true
      await lifecycle('runner', 'persistence-probe.reopen.end')
    }
    catch (error) {
      report.persistenceProbe.status = 'failed'
      report.persistenceProbe.error = { message: error.message, stack: error.stack }
      await checkpoint()
      throw error
    }
    finally {
      try {
        await closePersistentBrowser()
      }
      finally {
        await removeProfile(probeDirectory)
        report.persistenceProbe.profileRemoved = true
        await checkpoint()
      }
    }
    for (const name of customProfile ? [customProfile.name] : profiles) {
      const selected = customProfile ?? builtins[name]
      if (!selected)
        throw new Error(`Unknown profile ${name}; choose ${Object.keys(builtins).join(', ')}`)
      const profile = { ...selected, ...override }
      for (let iteration = -warmup; iteration < samples; iteration++) {
        currentRun = { profile: profile.name, iteration: iteration + 1, warmup: iteration < 0 }
        await lifecycle('runner', 'iteration.begin')
        const userDataDir = await mkdtemp(join(profileRoot, 'iteration-'))
        await lifecycle('runner', 'persistent-browser-open.begin', userDataDir)
        await initPage(userDataDir)
        await lifecycle('runner', 'persistent-browser-open.end', userDataDir)
        const databaseUrls = {}
        for (const key of ['source', 'restore', 'migration']) {
          await lifecycle('runner', 'backend-open.begin', key)
          const workspace = await backendCall('open', { origin, workspaceRoot: sqliteWorkspaceRoot })
          databaseUrls[key] = workspace.url
          report.workspaces.push({ ...currentRun, role: key, ...workspace })
          await lifecycle('runner', 'backend-open.end', key)
        }
        try {
          await lifecycle('runner', 'browser-run.begin')
          let timer
          try {
            await Promise.race([
              page.evaluate(input => window.runStorageBenchmark(input), { profile, iteration: iteration + 1, warmup: iteration < 0, operations, databaseUrls, cleanupTimeoutMs }),
              new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`Profile ${name} iteration ${iteration + 1} exceeded ${timeoutMs} ms`)), timeoutMs) }),
            ])
          }
          finally { clearTimeout(timer) }
          await lifecycle('runner', 'browser-run.end')
        }
        catch (error) {
          report.errors.push({ profile: name, iteration: iteration + 1, warmup: iteration < 0, error: { message: error.message, stack: error.stack } })
          await checkpoint()
          throw error
        }
        finally {
          try {
            await closePersistentBrowser()
          }
          finally {
            try {
              await lifecycle('runner', 'backend-close-all.begin')
              await backendCall('close-all')
              await lifecycle('runner', 'backend-close-all.end')
            }
            finally { await removeProfile(userDataDir) }
          }
        }
        await lifecycle('runner', 'iteration.end')
      }
    }
    report.status = report.errors.length || report.metrics.some(metric => metric.error || metric.integrity !== true) ? 'completed-with-failures' : 'completed'
    report.finishedAt = new Date().toISOString()
    await checkpoint()
    process.stdout.write(`Results: ${output}\n`)
    if (report.status !== 'completed')
      process.exitCode = 1
  }
}
catch (error) {
  report.status = 'failed'
  report.finishedAt = new Date().toISOString()
  report.errors.push({ source: 'runner', message: error.message, stack: error.stack })
  await checkpoint()
  process.stderr.write(`${error.stack ?? error}\nResults retained: ${output}\n`)
  process.exitCode = 1
}
finally {
  stopSampler()
  await closePersistentBrowser().catch((error) => {
    report.errors.push({ source: 'persistent-browser-cleanup', message: error.message, stack: error.stack })
    report.status = 'failed'
    process.exitCode = 1
  })
  if (browser)
    await deadline(browser.close(), cleanupTimeoutMs, 'Final Chromium cleanup').catch(() => {})
  if (backend?.connected) {
    if (!backendUnhealthy)
      await backendCall('close-all').catch(() => { backendUnhealthy = true })
    if (backendUnhealthy)
      backend.kill('SIGKILL')
    else
      backend.disconnect()
  }
  if (staticServer)
    await new Promise(resolve => staticServer.close(resolve))
  if (storageDirectory !== temporary)
    await rm(storageDirectory, { recursive: true, force: true })
  await rm(temporary, { recursive: true, force: true })
  if (!args['build-only'])
    await checkpoint()
}
