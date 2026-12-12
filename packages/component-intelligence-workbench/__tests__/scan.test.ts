import type * as Server from '../src/server'
import type { ProjectList, ProjectOverview, RegisteredProject, ScanJob, ScanPreflight } from '../src/shared'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { ComponentKnowledge } from '@moluoxixi/ai-doc-assistant'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Projects } from '../src/server/services/projects'

const runtime = new URL('../dist/node/server/index.js', import.meta.url)
const { startWorkbench } = await import(runtime.href) as typeof Server
const headers = { 'X-Component-Intelligence': '1', 'Content-Type': 'application/json' }
let base: string
let root: string
let dataDirectory: string
let service: Awaited<ReturnType<typeof startWorkbench>>

function write(file: string, text: string) {
  const path = join(root, file)
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

function request(path: string, body?: unknown) {
  const options = body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }
  return fetch(`${service.url}/api${path}`, { ...options, headers })
}

async function json<T>(path: string, body?: unknown): Promise<T> {
  const result = await request(path, body)
  if (!result.ok)
    throw new Error(`${result.status} ${await result.text()}`)
  return result.json() as Promise<T>
}

async function completed(id: string) {
  for (let count = 0; count < 300; count++) {
    const overview = await json<ProjectOverview>(`/projects/${id}/overview`)
    const job = overview.history[0]
    if (job?.status === 'failed')
      throw new Error(job.error)
    if (job?.status === 'done')
      return overview
    await setTimeout(100)
  }
  throw new Error('Scan timed out.')
}

function currentJobs() {
  const inventory = JSON.parse(readFileSync(join(dataDirectory, 'projects.json'), 'utf8')) as { history: Record<string, ScanJob[]> }
  return Object.values(inventory.history).map(history => history[0])
}

describe('workspace preflight', () => {
  beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'workbench-preflight-')))
    root = join(base, 'workspace')
    mkdirSync(join(root, 'packages/ui'), { recursive: true })
  })
  afterEach(() => {
    rmSync(base, { recursive: true, force: true })
  })

  it('locates a shared TypeScript installation, local Vue package and nearest configs without probing sibling packages', () => {
    const projects = new Projects(root, join(base, 'data'))
    write('packages/other/tsconfig.json', '{}')
    write('packages/other/node_modules/typescript/package.json', '{}')
    expect(projects.preflight('packages/ui')).toMatchObject({
      vue: 'missing',
      typescript: 'missing',
      workspace: { kind: 'packages', path: 'packages' },
      configurations: [],
    })
    write('pnpm-workspace.yaml', 'packages: ["packages/*"]')
    write('packages/ui/node_modules/vue/package.json', '{"name":"vue"}')
    write('node_modules/.pnpm/typescript/node_modules/typescript/package.json', '{"name":"typescript"}')
    symlinkSync('.pnpm/typescript/node_modules/typescript', join(root, 'node_modules/typescript'), 'dir')
    write('tsconfig.base.json', '{}')
    expect(projects.preflight('packages/ui')).toMatchObject({
      vue: 'found',
      typescript: 'found',
      workspace: { kind: 'pnpm', path: 'pnpm-workspace.yaml' },
      configurations: ['tsconfig.base.json'],
    })
    write('packages/ui/tsconfig.app.json', '{"extends":"../../tsconfig.base.json"}')
    write('packages/ui/tsconfig.json', '{"references":[{"path":"./tsconfig.app.json"}]}')
    expect(projects.preflight('packages/ui').configurations).toEqual(['packages/ui/tsconfig.app.json', 'packages/ui/tsconfig.json'])
  })

  it('honors the authorized subpackage boundary for links, configs and workspace metadata', () => {
    const pkg = join(root, 'packages/ui')
    const projects = new Projects(pkg, join(base, 'data'))
    write('package.json', '{"workspaces":{"packages":["packages/*"]}}')
    write('node_modules/typescript/package.json', '{"name":"typescript"}')
    write('tsconfig.json', '{}')
    mkdirSync(join(pkg, 'node_modules'))
    symlinkSync('../../../node_modules/typescript', join(pkg, 'node_modules/typescript'), 'dir')
    symlinkSync('../../tsconfig.json', join(pkg, 'tsconfig.json'), 'file')
    symlinkSync('../../package.json', join(pkg, 'package.json'), 'file')
    expect(projects.preflight('.')).toMatchObject({ typescript: 'outside', workspace: null, configurations: [] })
    const wider = new Projects(root, join(base, 'data'))
    expect(wider.preflight('packages/ui')).toMatchObject({
      typescript: 'found',
      workspace: { kind: 'workspaces', path: 'packages/ui/package.json' },
      configurations: ['packages/ui/tsconfig.json'],
    })
  })

  it('accepts workspace arrays and does not rely on project scripts or large or malformed manifests', () => {
    const projects = new Projects(root, join(base, 'data'))
    write('packages/ui/package.json', '{"workspaces":["widgets/*"],"scripts":{"preinstall":"exit 1"}}')
    write('packages/ui/jsconfig.json', '{}')
    expect(projects.preflight('packages/ui')).toMatchObject({
      workspace: { kind: 'workspaces', path: 'packages/ui/package.json' },
      configurations: ['packages/ui/jsconfig.json'],
    })
    for (const content of ['{', '{"workspaces":[]}', `{"workspaces":["widgets/*"]}${' '.repeat(260 * 1024)}`]) {
      write('packages/ui/package.json', content)
      expect(projects.preflight('packages/ui').workspace?.kind).toBe('packages')
    }
  })
})

describe('workbench scan isolation', () => {
  beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'workbench-scan-')))
    root = join(base, 'workspace')
    dataDirectory = join(base, 'data')
    mkdirSync(root)
  })
  afterEach(async () => {
    try {
      await service?.close()
    }
    finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  it('queues startup and manual scans, rejects duplicates and interrupts the queue on close', async () => {
    const directories = ['one', 'two', 'three']
    for (const directory of directories)
      write(`${directory}/index.ts`, 'export const sample = 1')
    const options = { root, dataDirectory, port: 0 }
    service = await startWorkbench({ ...options, initialProjects: [...directories, 'three'], scan: true })
    expect(currentJobs().map(job => job.status)).toEqual(['running', 'running', 'queued'])
    const { projects } = await json<ProjectList>('/projects')
    expect(projects).toHaveLength(3)
    const finished = await Promise.all(projects.map(project => completed(project.id)))
    expect(finished.every(item => item.history.length === 1 && item.info)).toBe(true)
    const third = `/projects/${projects[2].id}`
    for (const [index, project] of projects.entries()) {
      const job = await json<ScanJob>(`/projects/${project.id}/scan`, { force: false })
      expect(job.status).toBe(index < 2 ? 'running' : 'queued')
    }
    expect((await request(`${third}/scan`, { force: true })).status).toBe(409)
    expect((await request(`${third}/settings`, { directory: 'three', excludes: ['other'] })).ok).toBe(false)
    await service.close()
    expect(currentJobs().map(job => job.status)).toEqual(['failed', 'failed', 'failed'])
    expect(currentJobs()[2].error).toContain('排队')
    service = await startWorkbench(options)
    expect((await json<ProjectOverview>(`${third}/overview`)).history[0].status).toBe('failed')
    await json(`${third}/scan`, { force: false })
    expect((await completed(projects[2].id)).history[0].result?.changes.mode).toBe('unchanged')
  }, 60_000)

  it('checks workspace boundaries before registration and reports confirmed missing Vue types', async () => {
    const pkg = join(root, 'packages/components')
    write('packages/components/Button.vue', '<template><button>Submit</button></template>')
    write('node_modules/vue/package.json', '{"name":"vue"}')
    mkdirSync(join(pkg, 'node_modules'))
    symlinkSync('../../../node_modules/vue', join(pkg, 'node_modules/vue'), 'dir')
    symlinkSync('../../missing', join(pkg, 'outside'), 'dir')
    symlinkSync('cycle', join(pkg, 'cycle'), 'dir')
    symlinkSync('packages/components', join(root, 'alias'), 'dir')
    service = await startWorkbench({ root: pkg, dataDirectory, port: 0 })
    const preflight = await json<ScanPreflight>('/projects/preflight', { directory: '.' })
    expect(preflight).toMatchObject({ root: pkg, directory: '.', vue: 'outside', unresolvedVue: 0 })
    expect((await request('/projects/preflight', { directory: '../..' })).status).toBe(403)
    expect((await request('/projects/preflight', { directory: 'outside' })).status).toBe(403)
    expect((await request('/projects/preflight', { directory: 'cycle' })).status).toBe(403)
    expect((await request('/projects/preflight', { directory: 'missing' })).ok).toBe(false)
    expect((await json<ProjectList>('/projects')).projects).toHaveLength(0)
    const project = await json<RegisteredProject>('/projects', { directory: '.' })
    await json(`/projects/${project.id}/scan`, { force: true })
    const overview = await completed(project.id)
    expect(overview.preflight?.unresolvedVue).toBeGreaterThan(0)
    await service.close()
    service = await startWorkbench({ root, dataDirectory: join(base, 'wide'), port: 0 })
    expect(await json('/projects/preflight', { directory: 'packages/components' })).toMatchObject({ vue: 'found', unresolvedVue: 0 })
    expect(await json('/projects/preflight', { directory: 'alias' })).toMatchObject({ directory: 'packages/components', vue: 'found' })
  }, 40_000)

  it('rebuilds an older workbench index when newly configured storage overlaps its source tree', async () => {
    write('app/store/objects/Generated.ts', 'export const generated = true')
    write('app/ignored/Excluded.ts', 'export const ignored = true')
    write('app/Keep.ts', 'export const keep = true')
    const options = { root, dataDirectory, port: 0 }
    const excludes = ['ignored']
    service = await startWorkbench(options)
    const { id } = await json<RegisteredProject>('/projects', { directory: 'app', excludes })
    await service.close()
    const old = new ComponentKnowledge({ root, cacheDirectory: join(dataDirectory, 'indices'), excludeDirectories: excludes })
    expect(old.scanProject('app').project.files).toBe(2)
    service = await startWorkbench({ ...options, fileDirectory: join(root, 'app/store') })
    const updated = await completed(id)
    expect(updated.registration.excludes).toEqual(excludes)
    expect(updated.info?.project.files).toBe(1)
    expect(updated.history[0].result?.changes.added).toEqual(['Keep.ts'])
    expect(await json(`/projects/${id}/settings`, { directory: 'app', name: 'Renamed' })).toMatchObject({ excludes })
    expect(await json(`/projects/${id}/settings`, { directory: 'app', excludes: [] })).toMatchObject({ excludes: [] })
  }, 40_000)

  it('isolates generated files, cache and historical mirrors while preserving manual settings and neighboring sources', async () => {
    const widget = '<template><span>Widget</span></template>'
    write('app/package.json', '{"name":"fixture","exports":{".":"./index.ts"}}')
    write('app/index.ts', 'export { default as Widget } from "./Widget.vue"')
    write('app/Widget.vue', widget)
    write('app/ignored/Hidden.vue', widget)
    write('app/state/indices/Cache.vue', widget)
    write('app/state/files/objects/Old.vue', widget)
    write('app/first/Keep.vue', widget)
    write('app/ordinary/objects/Neighbor.vue', widget)
    write('app/ordinary/library.json', '{"formatVersion":1,"assets":[]}')
    write('sibling/real.ts', 'export const present = true')
    dataDirectory = join(root, 'app/state')
    const options = { root, dataDirectory, fileDirectory: join(base, 'external'), port: 0 }
    service = await startWorkbench(options)
    const { id } = await json<RegisteredProject>('/projects', { directory: 'app', excludes: ['ignored'] })
    const sibling = await json<RegisteredProject>('/projects', { directory: 'sibling' })
    const project = `/projects/${id}`
    await json(`${project}/scan`, { force: true })
    await json(`/projects/${sibling.id}/scan`, { force: true })
    await completed(sibling.id)
    const first = await completed(id)
    expect(first.info?.stats.components).toBe(3)
    expect(first.preflight?.automaticExcludes).toEqual(['state/indices', 'state/files/objects'])
    const source = '<script setup lang="ts">import { Widget } from "fixture"</script><template><Widget /></template>'
    await json(`${project}/assets`, { draft: {
      name: 'Generated',
      description: '',
      tags: [],
      category: '',
      dependencies: [],
      componentIds: ['Widget.vue#default'],
      favorite: false,
      files: [{ path: 'Generated.vue', encoding: 'utf8', content: source }],
    } })
    expect((await request('/storage', { mode: 'files', path: join(base, 'other') })).status).toBe(403)
    await json('/storage', { mode: 'files', path: join(root, 'app/first') })
    await json('/storage', { mode: 'files', path: join(root, 'app/second') })
    await json('/storage', { mode: 'sqlite' })
    const updated = await completed(id)
    expect(updated.history[0].id).not.toBe(first.history[0].id)
    expect(updated.info?.stats.components).toBe(3)
    expect(updated.info?.stats.examples).toBe(first.info?.stats.examples)
    expect(updated.registration.excludes).toEqual(['ignored'])
    expect(updated.preflight?.automaticExcludes).toEqual(expect.arrayContaining(['first/objects', 'second/objects']))
    expect((await json<ProjectOverview>(`/projects/${sibling.id}/overview`)).history).toHaveLength(1)
    expect((await request('/projects', { directory: 'app/first/objects' })).status).toBe(403)
    await service.close()
    service = await startWorkbench(options)
    expect((await json<ProjectOverview>(`${project}/overview`)).info?.stats).toEqual(first.info?.stats)
    await json(`${project}/scan`, { force: false })
    expect((await completed(id)).history[0].result?.changes.mode).toBe('unchanged')
    // Independent CLI/MCP users have no access to the workbench's storage config.
    const core = new ComponentKnowledge({ root, excludeDirectories: ['ignored', 'state'] })
    const independent = core.scanProject('app')
    expect(independent.stats.components).toBe(3)
    expect(independent.stats.examples).toBe(first.info?.stats.examples)
    expect(independent.changes.added.some(path => path.endsWith('Generated.vue'))).toBe(false)
  }, 75_000)
})
