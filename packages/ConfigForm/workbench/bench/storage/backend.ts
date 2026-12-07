import { mkdtemp, rm, statfs } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import process from 'node:process'
import { startLocalWorkspace } from '../../../local/src/services/server'

// A separate process is necessary: a blocked browser must not prevent server
// memory sampling, and a blocked SQLite handler must not block the RSS sampler.
const services = new Map<string, { directory: string, service: Awaited<ReturnType<typeof startLocalWorkspace>> }>()
let closing: Promise<void> | undefined
const delay = monitorEventLoopDelay({ resolution: 10 })
delay.enable()
let cpu = process.cpuUsage()
let heapPeak = 0
let externalPeak = 0
let measuring = false
const memoryTimer = setInterval(() => {
  if (measuring) {
    const memory = process.memoryUsage()
    heapPeak = Math.max(heapPeak, memory.heapUsed)
    externalPeak = Math.max(externalPeak, memory.external)
  }
}, 10)
memoryTimer.unref()

function lifecycle(stage: string, detail?: string) {
  process.send?.({ type: 'lifecycle', scope: 'backend', stage, detail })
}

function closeAll(): Promise<void> {
  if (closing)
    return closing
  closing = (async () => {
    for (const [url, { directory, service }] of services) {
      lifecycle('workspace-close.begin', url)
      await service.close()
      lifecycle('workspace-close.end', url)
      lifecycle('workspace-remove.begin', directory)
      await rm(directory, { recursive: true, force: true })
      lifecycle('workspace-remove.end', directory)
      services.delete(url)
    }
  })().finally(() => { closing = undefined })
  return closing
}

async function command(input: { action: string, origin?: string, workspaceRoot?: string }) {
  if (input.action === 'open') {
    if (!input.workspaceRoot || !isAbsolute(input.workspaceRoot))
      throw new Error('A disk-backed absolute workspaceRoot is required; os.tmpdir is not a benchmark storage default.')
    const filesystem = await statfs(input.workspaceRoot)
    if (process.platform === 'linux' && Number(filesystem.type) === 0x01021994)
      throw new Error('SQLite benchmark workspaceRoot is tmpfs; choose a disk-backed storage root.')
    const directory = await mkdtemp(join(input.workspaceRoot, 'workspace-'))
    lifecycle('workspace-open.begin', directory)
    try {
      const service = await startLocalWorkspace({ directory, port: 0, allowOrigins: input.origin ? [input.origin] : [] })
      services.set(service.url, { directory, service })
      lifecycle('workspace-open.end', service.url)
      return { url: service.url, directory, filesystem: { type: Number(filesystem.type), typeHex: `0x${Number(filesystem.type).toString(16)}`, blockSize: Number(filesystem.bsize), blocks: Number(filesystem.blocks), availableBlocks: Number(filesystem.bavail) } }
    }
    catch (error) {
      await rm(directory, { recursive: true, force: true })
      throw error
    }
  }
  if (input.action === 'close-all') {
    await closeAll()
    return null
  }
  if (input.action === 'begin') {
    // Prime the histogram before the measured browser operation starts.
    await new Promise(resolve => setTimeout(resolve, 20))
    delay.reset()
    const memory = process.memoryUsage()
    heapPeak = memory.heapUsed
    externalPeak = memory.external
    cpu = process.cpuUsage()
    measuring = true
    return { rssBytes: memory.rss, heapUsedBytes: memory.heapUsed }
  }
  if (input.action === 'end') {
    // Let the histogram observe a final synchronous task before taking it.
    await new Promise(resolve => setTimeout(resolve, 20))
    const memory = process.memoryUsage()
    measuring = false
    const cpuDelta = process.cpuUsage(cpu)
    return {
      eventLoopDelayMs: { max: delay.max / 1e6, p50: delay.percentile(50) / 1e6, p95: delay.percentile(95) / 1e6 },
      cpuMs: { user: cpuDelta.user / 1000, system: cpuDelta.system / 1000 },
      heapUsedObservedPeakBytes: Math.max(heapPeak, memory.heapUsed),
      externalObservedPeakBytes: Math.max(externalPeak, memory.external),
      rssBytesAtEnd: memory.rss,
      lifetimeMaxRssBytes: process.resourceUsage().maxRSS * 1024,
    }
  }
  throw new Error(`Unknown benchmark command: ${input.action}`)
}

process.on('message', (message: { id: number, action: string, origin?: string, workspaceRoot?: string }) => {
  void command(message).then(
    result => process.send?.({ id: message.id, result }),
    error => process.send?.({ id: message.id, error: { message: String(error?.message ?? error), stack: error?.stack } }),
  )
})
process.on('disconnect', () => {
  void closeAll().finally(() => process.exit())
})
process.send?.({ ready: true, node: process.version, pid: process.pid })
