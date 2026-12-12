import type { ComponentManifest } from '@moluoxixi/ai-doc-assistant'
import type * as Server from '../src/server'
import type { AssetDetails, AssetPage, AssistantEvent, ComponentDetail, ComponentPage, DiagnosticEntry, ExampleDraft, GraphData, ImportPreview, LocalBackup, Page, ProjectList, ProjectOverview, RecoveryPreview, TransferInput } from '../src/shared'
import { Buffer } from 'node:buffer'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { setTimeout } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { documentationFeed, documentationFeedName } from '@moluoxixi/ai-doc-assistant/api-contract'
import { strFromU8, zipSync } from 'fflate'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { inspectExample, safeUnzip } from '../src/assets'
import { assetLibrary } from '../src/shared'
import { startScriptedModel } from './fixtures/scripted-model'

const runtime = new URL('../dist/node/server/index.js', import.meta.url)
const { startWorkbench } = await import(runtime.href) as typeof Server
const root = fileURLToPath(new URL('../../../', import.meta.url))
let data: string
const headers = { 'X-Component-Intelligence': '1', 'Content-Type': 'application/json' }
const generated = '<script setup lang="ts">\nimport { CopyText } from \'@moluoxixi/components/CopyText\'\n</script>\n<template><CopyText text="真实示例" /></template>'
const assets: ExampleDraft = {
  name: '分享邀请链接',
  description: '保留两种文本状态的多文件示例',
  favorite: false,
  tags: ['copy', 'ux'],
  category: '交互',
  componentIds: [],
  dependencies: ['@moluoxixi/components'],
  files: [
    { path: 'Example.vue', encoding: 'utf8', content: generated },
    { path: 'types.ts', encoding: 'utf8', content: 'export type Invite = { url: string }\n' },
    { path: 'assets/pixel.bin', encoding: 'base64', content: 'AQIDAP8=' },
  ],
}
let componentId = ''
let exampleId = ''
let typeId = ''
let model: Awaited<ReturnType<typeof startScriptedModel>>
let service: Awaited<ReturnType<typeof startWorkbench>>
let project = ''
let endpoint = ''
let overview: ProjectOverview
let manifest: ComponentManifest
const env: Record<string, string> = {}

function fetchService(path: string, init: RequestInit = {}) {
  return fetch(`${service.url}/api${path}`, { ...init, headers: { ...headers, ...init.headers } })
}
async function response<T>(path: string, body?: unknown, method?: string) {
  const result = await fetchService(path, body === undefined ? {} : { method: method ?? 'POST', body: JSON.stringify(body) })
  const json = await result.json()
  if (!result.ok)
    throw new Error(`${result.status} ${JSON.stringify(json)}`)
  return json as T
}
async function scanned(path = endpoint, timeout = 30_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await response<ProjectOverview>(`${path}/overview`)
    if (value.history[0]?.status !== 'running' && value.history[0]?.status !== 'queued') {
      expect(value.history[0]?.error).toBeUndefined()
      expect(value.history[0]?.status).toBe('done')
      return value
    }
    await setTimeout(100)
  }
  throw new Error(`Scan for ${path} did not complete within ${timeout / 1000} seconds.`)
}
async function start(withScan: boolean) {
  return startWorkbench({ root, port: 0, dataDirectory: data, documentationDirectory: data, initialProjects: ['packages/components'], scan: withScan, env })
}

it('serves the current entry after a rebuild without restarting the local project service', async () => {
  const fixture = mkdtempSync(join(tmpdir(), 'workbench-entries-'))
  const web = join(fixture, 'web')
  const entry = join(web, 'index.html')
  let instance: typeof service | undefined
  try {
    // Isolate the compiled server and its web root from other tests and running workbenches.
    cpSync(fileURLToPath(new URL('../dist/node/', import.meta.url)), join(fixture, 'node'), { recursive: true })
    symlinkSync(fileURLToPath(new URL('../node_modules/', import.meta.url)), join(fixture, 'node_modules'), 'junction')
    writeFileSync(join(fixture, 'package.json'), '{"type":"module"}')
    mkdirSync(join(web, 'assets'), { recursive: true })
    const publish = (name: string) => {
      writeFileSync(join(web, 'assets', name), 'export default 1')
      writeFileSync(entry, `<script type="module" src="/assets/${name}"></script>`)
    }
    publish('old.js')
    const runtimeCopy = pathToFileURL(join(fixture, 'node/server/index.js'))
    const copy = await import(runtimeCopy.href) as typeof Server
    instance = await copy.startWorkbench({ root: fixture, dataDirectory: join(fixture, 'data'), port: 0, env: {} })
    expect(await (await fetch(instance.url)).text()).toContain('old.js')
    rmSync(entry)
    expect((await fetch(instance.url)).status).toBe(503)
    publish('new.js')
    const result = await fetch(`${instance.url}/p/sample/overview`)
    expect(result.headers.get('cache-control')).toBe('no-cache')
    expect(await result.text()).toContain('new.js')
    expect((await fetch(`${instance.url}/assets/new.js`)).headers.get('cache-control')).toContain('immutable')
    expect(await (await fetch(instance.url, { method: 'HEAD' })).text()).toBe('')
  }
  finally {
    await instance?.close()
    rmSync(fixture, { recursive: true, force: true })
  }
})

describe('component Intelligence workbench against packages/components', () => {
  beforeAll(async () => {
    data = mkdtempSync(join(tmpdir(), 'component-intelligence-test-'))
    model = await startScriptedModel(({ messages }) => {
      switch (messages.filter(item => item.role === 'tool').length) {
        case 0: return [['search_components', { query: 'CopyText' }]]
        case 1: return [
          ['get_component', { component: componentId }],
          ['get_component_props', { component: componentId, name: 'text' }],
          ['get_component_events', { component: componentId }],
          ['get_component_slots', { component: componentId }],
          ['list_component_examples', { component: componentId }],
        ]
        case 6: return [
          ['get_type_definition', { type: typeId }],
          ['get_component_example', { component: componentId, example: exampleId }],
          ['get_component_relations', { component: componentId }],
          ['get_manifest', { component: componentId }],
        ]
        case 10: return [['stage_example', { ...assets, files: assets.files.slice(0, 2), componentIds: [componentId], favorite: undefined, category: undefined }]]
        default: return '已查询真实 CopyText 定义，示例使用 text 属性。'
      }
    })
    Object.assign(env, model.env)
    const verifiedIndex = process.env.CI_COMPONENT_TEST_INDEX
    if (verifiedIndex)
      cpSync(verifiedIndex, join(data, 'indices'), { recursive: true })
    service = await start(!verifiedIndex)
    project = (await response<ProjectList>('/projects')).projects[0].id
    endpoint = `/projects/${project}`
    if (verifiedIndex)
      await response(`${endpoint}/scan`, { force: false })
    overview = await scanned(endpoint, 60_000)
    manifest = await response<ComponentManifest>(`${endpoint}/manifest`)
    const copy = manifest.components.find(item => item.name === 'CopyText')!
    componentId = copy.id
    exampleId = copy.examples[0].id
    typeId = manifest.types.find(item => item.name === 'HeadlessCopyTextDefaultScope')!.id
    assets.componentIds = [componentId]
  }, 70_000)

  afterAll(async () => {
    try {
      await service?.close()
      await model?.close()
    }
    finally { rmSync(data, { recursive: true, force: true }) }
  })

  it('reports the exact public component and member when API documentation is missing', async () => {
    const missing: string[] = []
    for (const component of manifest.components.filter(item => item.visibility === 'public')) {
      if (!component.description?.trim())
        missing.push(component.name)
      for (const group of ['props', 'events', 'slots', 'exposed'] as const) {
        for (const member of component[group]) {
          if (!member.description?.trim())
            missing.push(`${component.name}.${group}.${member.name}`)
        }
      }
    }
    expect(missing).toEqual([])
    expect((await response<ComponentPage>(`${endpoint}/components?visibility=public&undocumented=yes`)).total).toBe(0)
  })

  it('exposes real knowledge, paginates and checks source provenance and refresh', async () => {
    expect(overview.info?.stats.components).toBeGreaterThan(10)
    expect(overview.info?.stats.props).toBeGreaterThan(100)
    expect(overview.info?.stats.events).toBeGreaterThan(0)
    expect(overview.info?.stats.slots).toBeGreaterThan(0)
    expect(overview.info?.stats.types).toBeGreaterThan(0)
    expect(overview.info?.stats.examples).toBeGreaterThan(0)
    expect(overview.publicComponents).toBeGreaterThan(0)
    expect(overview.diagnostics.length).toBeGreaterThan(0)
    const page = await response<ComponentPage>(`${endpoint}/components?q=CopyText&visibility=public&limit=1`)
    expect(page.items).toHaveLength(1)
    expect(page.items[0].visibility).toBe('public')
    const internal = await response<ComponentPage>(`${endpoint}/components?visibility=internal&limit=100`)
    expect(internal.total).toBe(manifest.components.filter(item => item.visibility === 'internal').length)
    expect(internal.items.every(item => item.visibility === 'internal')).toBe(true)
    const cid = encodeURIComponent(componentId)
    const detail = await response<{ component: ComponentManifest['components'][number] }>(`${endpoint}/component/${cid}`)
    const text = detail.component.props.find(prop => prop.name === 'text')!
    expect(text.required).toBe(true)
    expect(text.type.shape.text).toBe('string')
    expect(detail.component.exports.some(entry => entry.importPath === '@moluoxixi/components/CopyText')).toBe(true)
    expect(detail.component.events.length).toBeGreaterThan(0)
    const source = text.source[0]
    const actual = readFileSync(join(root, 'packages/components', source.path), 'utf8').slice(source.start.offset, source.end.offset)
    const range = new URLSearchParams({ path: source.path, start: String(source.start.offset), end: String(source.end.offset) })
    const evidence = await response<{ source: typeof source, code: string }>(`${endpoint}/evidence?${range}`)
    expect(evidence.source).toEqual(source)
    expect(evidence.code).toContain(actual)
    const examples = await response<{ items: { id: string, componentId: string, source: { path: string } }[] }>(`${endpoint}/examples?component=${cid}`)
    const example = await response<{ example: { code: string, source: { path: string } } }>(`${endpoint}/example/${cid}/${encodeURIComponent(examples.items[0].id)}`)
    expect(example.example.code).toBeTruthy()
    expect(example.example.source.path).toBe(examples.items[0].source.path)
    const type = manifest.types.find(item => item.name === 'HeadlessCopyTextDefaultScope')!
    const definition = await response<{ type: typeof type, referencedBy: { components: string[] } }>(`${endpoint}/type/${encodeURIComponent(type.id)}`)
    expect(definition.type.raw).toContain('HeadlessCopyTextDefaultScope')
    expect(definition.referencedBy.components).toContain(componentId)
    const graph = await response<GraphData>(`${endpoint}/graph?root=${encodeURIComponent(`c:${componentId}`)}`)
    expect(graph.nodes[0].source).toEqual(detail.component.source)
    const exportPath = '@moluoxixi/components/CopyText'
    const exported = graph.edges.find(edge => edge.kind === 'exports' && edge.to === `e:${exportPath}`)!
    expect([exported.source, ...exported.otherEvidence ?? []]).toEqual(expect.arrayContaining(detail.component.exports.find(entry => entry.importPath === exportPath)!.evidence))
    const popover = manifest.components.find(item => item.name === 'PopoverTableSelect')!
    const table = manifest.components.find(item => item.name === 'ConfigTable')!
    const route = `${endpoint}/graph?${new URLSearchParams({ root: `c:${popover.id}`, scope: 'components', kind: 'renders' })}`
    const direct = await response<GraphData>(route)
    const twoLevels = await response<GraphData>(`${route}&depth=2`)
    expect(direct.nodes.some(node => node.id === `c:${table.id}`)).toBe(false)
    expect(twoLevels.nodes.every(node => node.kind === 'component')).toBe(true)
    const realRender = manifest.components.find(item => item.name === 'PopoverTableSelectBase')!.dependencies.find(edge => edge.kind === 'renders' && edge.to === table.id)!
    expect(twoLevels.edges).toContainEqual({ from: `c:${realRender.from}`, to: `c:${realRender.to}`, kind: realRender.kind, source: realRender.source })
    expect(await response('/asset-schema')).toMatchObject({ $id: 'urn:component-intelligence:example-library:1' })
    expect((await fetchService(`${endpoint}/overview`, { headers: { Origin: 'https://third-party.invalid' } })).status).toBe(403)
    expect((await fetchService(`${endpoint}/evidence?path=.env&start=0&end=4`)).ok).toBe(false)
    expect((await fetchService('/projects', { method: 'POST', body: JSON.stringify({ directory: '../..' }) })).status).toBe(403)
    await response(`${endpoint}/scan`, { force: false })
    const refreshed = await scanned()
    expect(refreshed.history[0].result?.changes.mode).toBe('unchanged')
    expect(refreshed.info?.extraction.fingerprint).toBe(manifest.extraction.fingerprint)
  }, 20_000)

  it('persists the editor order and opens only verified evidence through the local launcher', async () => {
    const defaults = ['vscode', 'webstorm', 'default']
    expect(await response('/editor-settings')).toEqual({ order: defaults })
    const duplicate = await fetchService('/editor-settings', { method: 'POST', body: JSON.stringify({ order: ['vscode', 'vscode'] }) })
    expect(duplicate.status).toBe(400)
    const selected = { order: ['default'] }
    expect(await response('/editor-settings', selected)).toEqual(selected)
    expect(JSON.parse(readFileSync(join(data, 'editor-preferences.json'), 'utf8'))).toEqual(selected)

    const script = join(data, 'record-editor.mjs')
    const record = join(data, 'editor-opened.json')
    writeFileSync(script, `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(2)))`)
    env.LAUNCH_EDITOR = `${JSON.stringify(process.execPath)} ${JSON.stringify(script)}`
    try {
      const source = manifest.components.find(item => item.id === componentId)!.source
      const reference = { path: source.path, start: source.start.offset, end: source.end.offset }
      const open = (body: unknown, origin?: string) => fetchService(`${endpoint}/open-editor`, { method: 'POST', body: JSON.stringify(body), headers: origin ? { Origin: origin } : undefined })
      expect((await open(reference, 'https://third-party.invalid')).status).toBe(403)
      expect((await open({ ...reference, path: '../../.env' })).status).toBe(400)
      expect((await open({ ...reference, start: reference.start + 1 })).status).toBe(400)
      expect((await open({ ...reference, editor: 'code' })).status).toBe(400)
      expect(existsSync(record)).toBe(false)

      expect(await response(`${endpoint}/open-editor`, reference)).toEqual({ editor: 'default' })
      await expect.poll(() => existsSync(record)).toBe(true)
      expect(JSON.parse(readFileSync(record, 'utf8'))[0]).toBe(join(root, 'packages/components', source.path))
    }
    finally {
      delete env.LAUNCH_EDITOR
      await response('/editor-settings', { order: defaults })
    }
  })

  it('exports only selected manifests and updates documentation entries by selection', async () => {
    const table = manifest.components.find(item => item.name === 'ConfigTable')!
    const headless = manifest.components.find(item => item.name === 'HeadlessTable')!
    const subset = await fetchService(`${endpoint}/manifest/selection`, { method: 'POST', body: JSON.stringify({ components: [table.id, headless.id] }) })
    expect(subset.headers.get('Content-Type')).toBe('application/zip')
    const files = safeUnzip(Buffer.from(await subset.arrayBuffer()))
    const entries = JSON.parse(strFromU8(files.get('index.json')!)).components as { id: string, file: string }[]
    expect(entries.map(item => item.id)).toEqual([table.id, headless.id])
    for (const entry of entries) {
      const item = JSON.parse(strFromU8(files.get(entry.file)!)) as ComponentManifest
      expect(item.scope).toEqual({ kind: 'component', componentId: entry.id })
      expect(item.components.map(item => item.id)).toEqual([entry.id])
    }

    await response(`${endpoint}/delivery/sync`, { components: [table.id] })
    await response(`${endpoint}/delivery`, { kind: 'component', id: headless.id, provided: false })
    await response(`${endpoint}/delivery/sync`, { components: [headless.id] })
    const path = join(data, documentationFeedName)
    expect(documentationFeed.parse(JSON.parse(readFileSync(path, 'utf8'))).components).toMatchObject([
      { name: table.name, provided: true, examples: [] },
      { name: headless.name, provided: false, examples: [] },
    ])
    expect((await response<ProjectOverview>(`${endpoint}/overview`)).delivery.excludedComponents).toContain(headless.id)
    const { component } = await response<{ component: ComponentManifest['components'][number] }>(`${endpoint}/component/${encodeURIComponent(headless.id)}`)
    expect(component.visibility).toBe('public')
  })

  it('does not publish a scan job if writing the registry fails', async () => {
    const before = await response<ProjectOverview>(`${endpoint}/overview`)
    const registry = join(data, 'projects.json')
    const previous = join(data, 'projects-preserved.json')
    renameSync(registry, previous)
    mkdirSync(registry)
    try {
      const failed = await fetchService(`${endpoint}/scan`, { method: 'POST', body: JSON.stringify({ force: true }) })
      expect(failed.status).toBe(500)
      expect(await failed.json()).toEqual({ error: expect.stringContaining('本地存储访问失败') })
    }
    finally {
      rmdirSync(registry)
      renameSync(previous, registry)
    }
    expect((await response<ProjectOverview>(`${endpoint}/overview`)).history).toEqual(before.history)
  })

  it('reports malformed source metadata before importing a ZIP', async () => {
    const archive = zipSync({
      'component-intelligence-sources.json': Buffer.from(JSON.stringify({
        formatVersion: 1,
        entries: [{ name: 'Incomplete example', components: [], files: [{ path: 'Example.vue', encoding: 'utf8' }] }],
      })),
      'Example.vue': Buffer.from(generated),
    })
    const input: TransferInput = { format: 'zip', filename: 'incomplete.zip', content: Buffer.from(archive).toString('base64') }
    const result = await fetchService(`${endpoint}/assets/preview`, { method: 'POST', body: JSON.stringify({ input }) })
    expect(result.status).toBe(400)
    expect(await result.json()).toEqual({ error: expect.stringContaining('entries.0.files.0.content') })
    expect((await response<AssetPage>(`${endpoint}/assets`)).total).toBe(0)
  })

  it('resolves only requested association IDs without taking the first component page', async () => {
    const path = `${endpoint}/components/names`
    const missing = Array.from({ length: 103 }, (_, index) => `missing-${index}`)
    expect(await response(path, [...missing, componentId])).toEqual({ [componentId]: 'CopyText' })
    expect(await response(path, [])).toEqual({})
    expect((await fetchService(path, { method: 'POST', body: JSON.stringify([componentId, componentId]) })).status).toBe(400)
  })

  it('keeps imported source and original history when assigning multiple components', async () => {
    const input: TransferInput = {
      format: 'source',
      filename: 'OrderDemo.vue',
      files: [{ path: 'OrderDemo.vue', encoding: 'utf8', content: '<template><p>复制订单号</p></template>' }],
    }
    const preview = await response<ImportPreview>(`${endpoint}/assets/preview`, { input })
    expect(preview.items[0].unidentified).toBe(true)
    const ids = [componentId, manifest.components.find(item => item.name === 'HeadlessCopyText')!.id]
    const commit = (componentIds: string[]) => response(`${endpoint}/assets/import`, {
      input,
      fingerprint: preview.fingerprint,
      strategy: 'skip',
      associations: { 0: componentIds },
    })
    await expect(commit([...ids, 'missing'])).rejects.toThrow('请选择当前索引存在的关联组件')
    expect(await commit(ids)).toMatchObject({ added: 1 })
    const result = await response<AssetPage>(`${endpoint}/assets?q=OrderDemo`)
    const path = `${endpoint}/assets/${result.items[0].id}`
    const { asset } = await response<AssetDetails>(path)
    expect(asset.importedFrom?.confidence).toBe('unverified')
    expect(asset.versions.map(version => version.draft.componentIds)).toEqual([[], ids])
    for (const version of asset.versions)
      expect(version.draft.files).toEqual(input.files)
    await response(path, { expected: asset.versions[1].id }, 'DELETE')
  })

  it('asks for review of a dynamic slot name without flagging a declared slot', () => {
    const table = manifest.components.find(item => item.name === 'ConfigTable')!
    function validateSlot(name: string) {
      const content = `<script setup lang="ts">import { ConfigTable } from '@moluoxixi/components/ConfigTable'</script>
<template><ConfigTable><template #${name}>内容</template></ConfigTable></template>`
      return inspectExample({ componentIds: [table.id], files: [{ path: 'Demo.vue', encoding: 'utf8', content }] }, manifest).validation
    }
    expect(table.extraction.missing).toContain('types')
    const incomplete = { code: 'INCOMPLETE_COMPONENT_KNOWLEDGE', severity: 'warning' }
    expect(validateSlot('empty')).toMatchObject({ state: 'issues', issues: [incomplete] })
    expect(validateSlot('price')).toMatchObject({
      state: 'issues',
      issues: [incomplete, { code: 'DYNAMIC_SLOT', severity: 'warning' }],
    })
  })

  it('indexes authored documentation and keeps saved examples separate from source evidence', async () => {
    const query = (params: string) => response<ComponentPage>(`${endpoint}/components?${params}`)
    const byDescription = await query('q=虚拟滚动&visibility=public')
    const table = byDescription.items.find(item => item.name === 'ConfigTable')!
    expect(table.undocumented).toBe(0)
    expect(table.examples).toBeGreaterThan(0)
    expect(table.savedExamples).toBe(0)
    const id = encodeURIComponent(table.id)
    const detail = () => response<ComponentDetail>(`${endpoint}/component/${id}`)
    const { component, diagnostics } = await detail()
    const limited = diagnostics.find(issue => issue.code === 'TYPE_STRUCTURE_LIMIT')
    expect(limited?.message).toContain('props.tableProps')
    expect(limited?.message).not.toContain('props.currentRowIndex')
    expect(limited?.source?.path).toBe('src/ConfigTable/types/props.ts')
    expect(limited?.declaration).toBe('props.tableProps')
    const issues = await response<Page<DiagnosticEntry>>(`${endpoint}/diagnostics?q=类型展开`)
    expect(issues.items.find(issue => issue.componentId === table.id)).toMatchObject({ componentName: table.name, declaration: 'props.tableProps' })
    expect(issues.items.find(issue => issue.componentName === 'HeadlessTable')?.declaration).toBe('HeadlessTableRendererDefinition.renderDefault')
    expect(component.props.find(member => member.name === 'columns')?.description).toContain('列配置')
    const pageDescription = component.props.find(member => member.name === 'currentPage')?.description
    expect(pageDescription?.match(/从第 1 页开始/g)).toHaveLength(1)
    expect(component.events.find(member => member.name === 'cellClick')?.description).toContain('单击')
    expect(component.slots.find(member => member.name === 'empty')?.description).toContain('没有数据')
    const dynamic = component.slots.find(slot => slot.dynamic)
    expect(dynamic?.description).toContain('自定义单元格')
    expect(dynamic?.source[0].path).toBe('src/ConfigTable/types/slots.ts')
    expect(dynamic?.parameters[0].type.references).toContainEqual(expect.objectContaining({ name: 'ConfigTableSlotScope', kind: 'project' }))
    expect(component.exposed.find(member => member.name === 'setMode')?.description).toContain('渲染模式')
    expect((await query(`undocumented=yes&id=${id}`)).total).toBe(0)
    const empty = await response<AssetPage>(`${endpoint}/assets?component=${id}`)
    expect(empty.componentNames[table.id]).toBe('ConfigTable')
    expect((await query(`examples=yes&saved=no&id=${id}`)).total).toBe(1)
    const first = await response<AssetDetails>(`${endpoint}/assets`, { draft: { ...assets, componentIds: [componentId, table.id] } })
    expect((await query(`delivery=missing&id=${id}`)).total).toBe(1)
    await response(`${endpoint}/delivery`, { kind: 'example', id: first.asset.id, version: first.asset.versions[0].id })
    const saved = await query('saved=yes&sort=saved&limit=100')
    expect(saved.items.map(item => item.id).sort()).toEqual([componentId, table.id].sort())
    expect((await detail()).savedExamples).toBe(1)
    const next = await response<AssetDetails>(`${endpoint}/assets`, { draft: assets, id: first.asset.id, expected: first.asset.versions[0].id })
    expect((await detail()).savedExamples).toBe(0)
    expect((await detail()).selectedVersions).toEqual([{ id: first.asset.id, version: first.asset.versions[0].id, name: assets.name, number: 1 }])
    expect((await query(`delivery=ready&id=${id}`)).items[0]).toMatchObject({ documentationExamples: 1, savedExamples: 0 })
    await response(`${endpoint}/delivery`, { kind: 'component', id: table.id, provided: false })
    expect((await query(`delivery=off&id=${id}`)).items[0].documentationExamples).toBeNull()
    expect((await query(`delivery=missing&id=${id}`)).total).toBe(0)
    await response(`${endpoint}/delivery`, { kind: 'component', id: table.id, provided: true })
    expect((await query('sort=saved&limit=1')).items[0]).toMatchObject({ id: componentId, savedExamples: 1 })
    expect((await detail()).component.examples).toEqual(component.examples)
    const exported = await response<ComponentManifest>(`${endpoint}/manifest`)
    expect(exported.components.find(c => c.id === table.id)).not.toHaveProperty('savedExamples')
    expect(exported.components.find(c => c.id === table.id)).not.toHaveProperty('documentationExamples')
    await response(`${endpoint}/assets/${first.asset.id}`, { expected: next.asset.versions[1].id }, 'DELETE')
    expect((await query('saved=yes')).total).toBe(0)
    expect((await query(`delivery=ready&id=${id}`)).total).toBe(0)
  })

  it('restores a local backup only by its authorized id after checking the current library', async () => {
    const saved = await response<AssetDetails>(`${endpoint}/assets`, { draft: assets })
    const entry = await response<LocalBackup>('/storage/backup-local', {})
    expect(entry.count).toBe(1)
    expect(await response('/storage/backup-local')).toContainEqual(entry)
    await expect(response('/storage/restore-local', { id: '../private' })).rejects.toThrow('400')
    await expect(response('/storage/backup-local', { path: '../private' })).rejects.toThrow('400')
    const preview = () => response<RecoveryPreview>('/storage/restore-local', { id: entry.id })
    const commit = (fingerprint: string) => response<RecoveryPreview>('/storage/restore-local', { id: entry.id, fingerprint, commit: true })
    const stale = await preview()
    const remove = () => response(`${endpoint}/assets/${saved.asset.id}`, { expected: saved.asset.versions[0].id }, 'DELETE')
    await remove()
    await expect(commit(stale.fingerprint)).rejects.toThrow()
    const plan = await preview()
    expect(plan).toMatchObject({ incoming: 1, added: 1, total: 1 })
    expect(await response<AssetPage>(`${endpoint}/assets`)).toMatchObject({ total: 0 })
    expect(await commit(plan.fingerprint)).toMatchObject({ total: 1 })
    const restored = await response<AssetDetails>(`${endpoint}/assets/${saved.asset.id}`)
    expect(restored.asset).toEqual(saved.asset)
    await remove()
  })

  it('preserves asset code, relations and versions through ZIP, JSON, source and both stores', async () => {
    const save = await response<AssetDetails>(`${endpoint}/assets`, { draft: assets })
    const id = save.asset.id
    const latest = (value: AssetDetails) => value.asset.versions.at(-1)!
    expect(latest(save).validation.state).toEqual('passed')
    expect(latest(save).basis?.fingerprint).toBe(manifest.extraction.fingerprint)
    const second = await response<AssetDetails>(`${endpoint}/assets`, { id, expected: latest(save).id, draft: { ...assets, name: '分享邀请链接 · 第二版', favorite: true }, note: '收藏' })
    expect(latest(second).number).toBe(2)
    expect((await fetchService(`${endpoint}/assets`, { method: 'POST', body: JSON.stringify({ id, expected: latest(save).id, draft: assets }) })).status).toBe(409)
    const third = await response<AssetDetails>(`${endpoint}/assets/${id}/restore`, { expected: latest(second).id, version: latest(save).id })
    expect(latest(third).restoredFrom).toBe(latest(save).id)
    expect(latest(third).draft).toEqual(assets)
    const download = async (format: 'zip' | 'json' | 'source', ids?: string[]) => {
      const result = await fetchService(`${endpoint}/assets/export`, { method: 'POST', body: JSON.stringify({ format, ids }) })
      expect(result.ok).toBe(true)
      return Buffer.from(await result.arrayBuffer())
    }
    const zip = await download('zip', [id])
    const archive = safeUnzip(zip)
    expect(Buffer.from(archive.get(`assets/${id}/v3/assets/pixel.bin`)!).toString('base64')).toBe('AQIDAP8=')
    const preview = (input: TransferInput) => response<ImportPreview>(`${endpoint}/assets/preview`, { input })
    const apply = (input: TransferInput, plan: ImportPreview, strategy = 'skip') => response<{ added: number, skipped: number, versioned: number }>(`${endpoint}/assets/import`, { input, fingerprint: plan.fingerprint, strategy })
    const zipInput: TransferInput = { format: 'zip', filename: 'round-trip.zip', content: zip.toString('base64') }
    const duplicate = await preview(zipInput)
    expect(duplicate.duplicates).toBe(1)
    expect((await apply(zipInput, duplicate)).skipped).toBe(1)
    await response(`${endpoint}/assets/${id}`, { expected: latest(third).id }, 'DELETE')
    expect((await fetchService(`${endpoint}/assets/${id}`)).status).toBe(404)
    const planned = await preview(zipInput)
    expect(planned).toMatchObject({ added: 1, conflicts: 0, files: 9, unknown: [] })
    expect((await apply(zipInput, planned)).added).toBe(1)
    const recovered = await response<AssetDetails>(`${endpoint}/assets/${id}`)
    expect(recovered.asset.versions).toEqual(third.asset.versions)
    expect(recovered.asset.importedFrom).toMatchObject({ confidence: 'unverified', filename: 'round-trip.zip' })
    const headless = manifest.components.find(item => item.name === 'HeadlessCopyText')!.id
    const composition: ExampleDraft = { ...assets, name: '多选导出第二条', componentIds: [componentId, headless], files: [{
      path: 'Composition.tsx',
      encoding: 'utf8',
      content: 'import { CopyText, HeadlessCopyText } from "@moluoxixi/components"\nexport const Example = () => <><CopyText text="first" /><HeadlessCopyText text="second" /></>',
    }] }
    const copy = await response<AssetDetails>(`${endpoint}/assets`, { draft: composition })
    expect(latest(copy).validation.checked).toEqual([componentId, headless])
    const json = await download('json', [id, copy.asset.id])
    expect(assetLibrary.parse(JSON.parse(json.toString())).assets).toHaveLength(2)
    const jsonInput: TransferInput = { format: 'json', filename: 'batch.json', content: json.toString('base64') }
    expect((await preview(jsonInput)).duplicates).toBe(2)
    const source = await download('source', [copy.asset.id])
    const sourceInput: TransferInput = { format: 'zip', filename: 'source.zip', content: source.toString('base64') }
    const detected = await preview(sourceInput)
    expect(detected.format).toBe('source')
    expect(detected.items[0].componentIds).toContain(componentId)
    expect((await apply(sourceInput, detected, 'new')).added).toBe(1)
    const different: TransferInput = { format: 'source', filename: assets.name, files: [{ path: 'Example.vue', encoding: 'utf8', content: generated.replace('真实示例', '冲突代码') }] }
    const conflict = await preview(different)
    expect(conflict.conflicts).toBe(1)
    expect((await apply(different, conflict, 'version')).versioned).toBe(1)
    expect((await response<AssetDetails>(`${endpoint}/assets/${id}`)).asset.versions).toHaveLength(4)
    const before = assetLibrary.parse(await response('/storage/backup'))
    expect(await response('/storage', { mode: 'files' })).toMatchObject({ count: 3, mode: 'files' })
    const fileStorage = await response<{ fileDirectory: string }>('/storage')
    expect(readFileSync(join(fileStorage.fileDirectory, 'library.json'), 'utf8')).toContain(id)
    expect(assetLibrary.parse(await response('/storage/backup'))).toEqual(before)
    await service.close()
    service = await start(false)
    expect(await response('/storage')).toMatchObject({ mode: 'files' })
    expect(assetLibrary.parse(await response('/storage/backup'))).toEqual(before)
    const changed = await response<AssetDetails>(`${endpoint}/assets/${id}/validate`, { expected: (await response<AssetDetails>(`${endpoint}/assets/${id}`)).asset.versions.at(-1)!.id })
    expect(changed.asset.versions).toHaveLength(5)
    const after = await response('/storage/backup')
    expect(await response('/storage', { mode: 'sqlite' })).toMatchObject({ count: 3, mode: 'sqlite' })
    expect(await response('/storage/backup')).toEqual(after)
    expect((await response<AssetPage>(`${endpoint}/assets?q=冲突代码&component=${encodeURIComponent(componentId)}`)).total).toBe(1)
    expect(await response('/storage', { mode: 'files' })).toMatchObject({ count: 3 })
    expect(await response('/storage/backup')).toEqual(after)
    const directoryExport = await response<{ path: string }>(`${endpoint}/assets/export`, { ids: [copy.asset.id], format: 'zip', saveTo: 'verification' })
    expect(safeUnzip(readFileSync(directoryExport.path)).size).toBeGreaterThan(2)
    expect((await fetchService(`${endpoint}/assets/export`, { method: 'POST', body: JSON.stringify({ ids: [copy.asset.id], format: 'zip', saveTo: 'verification' }) })).status).toBe(409)
    await response(`${endpoint}/assets/${copy.asset.id}`, { expected: latest(copy).id }, 'DELETE')
    const backupInput: TransferInput = { format: 'json', filename: 'backup.json', content: Buffer.from(JSON.stringify(after)).toString('base64') }
    const recovery = await response<{ fingerprint: string, added: number }>('/storage/restore', { input: backupInput })
    expect(recovery.added).toBe(1)
    await response('/storage/restore', { input: backupInput, fingerprint: recovery.fingerprint, commit: true })
    expect(await response('/storage/backup')).toEqual(after)
    const hostileZip = zipSync({ '../outside.vue': Buffer.from('no') })
    const hostile = await fetchService(`${endpoint}/assets/preview`, { method: 'POST', body: JSON.stringify({ input: { format: 'zip', filename: 'hostile.zip', content: Buffer.from(hostileZip).toString('base64') } }) })
    expect(hostile.status).toBe(400)
    expect(JSON.stringify(await hostile.json())).toContain('路径')
    expect(await response('/storage/backup')).toEqual(after)
  }, 20_000)

  it('runs AI SDK tool callbacks against the real index and persists validated model provenance', async () => {
    const models = await response<{ id: string, models: { id: string }[] }[]>('/models')
    expect(models[0].models[0].id).toBe('gpt-4.1-mini')
    const string = await (await fetchService(`${endpoint}/chat`, { method: 'POST', body: JSON.stringify({
      prompt: '用 CopyText 生成一个分享邀请链接的示例。',
      model: { profile: models[0].id, model: 'gpt-4.1-mini' },
      context: { component: componentId, section: 'props', member: 'text' },
    }) })).text()
    const events = string.trim().split('\n').map(line => JSON.parse(line) as AssistantEvent)
    expect(events.find(item => item.type === 'error')).toBeUndefined()
    expect(events.at(-1)).toEqual({ type: 'done' })
    const tools = events.flatMap(event => event.type === 'tool' && event.tool.status === 'done' ? [event.tool.name] : [])
    expect(tools).toEqual(expect.arrayContaining(['search_components', 'get_component_props', 'get_component_events', 'get_component_slots', 'list_component_examples', 'get_type_definition', 'get_component_example', 'get_component_relations', 'get_manifest', 'stage_example']))
    const generated = events.find(item => item.type === 'example')!
    expect(generated.type).toBe('example')
    expect(generated.example.validation.state).toBe('passed')
    const names = model.requests[0].tools.map(item => item.function.name)
    expect(names).toEqual(expect.arrayContaining(['get_type_definition', 'get_manifest', 'get_component_relations', 'get_component_example']))
    expect(model.requests[0].messages.at(-1)?.content).toContain('text')
    const saved = await response<AssetDetails>(`${endpoint}/assets`, { draft: generated.example.draft, token: generated.example.token })
    expect(saved.asset.origin).toBe('ai')
    expect(saved.asset.versions[0].model?.model).toBe('gpt-4.1-mini')
    expect(saved.asset.versions[0].prompt).toContain('CopyText')
    expect(saved.asset.versions[0].basis?.fingerprint).toBe(manifest.extraction.fingerprint)
    expect(await response<ComponentManifest>(`${endpoint}/manifest`)).toEqual(manifest)
  }, 25_000)

  it('keeps the original knowledge basis when a component changes and applies project exclusions', async () => {
    const work = join(root, 'work')
    const createdWork = mkdirSync(work, { recursive: true })
    let target: string | undefined
    try {
      target = mkdtempSync(join(work, 'ci-index-change-'))
      mkdirSync(join(target, 'node_modules'))
      symlinkSync(fileURLToPath(new URL('../node_modules/vue', import.meta.url)), join(target, 'node_modules/vue'), 'dir')
      writeFileSync(join(target, 'package.json'), JSON.stringify({ name: 'mutable-components', exports: { '.': { source: './index.ts', import: './dist/index.js' } }, dependencies: { vue: '^3.5.0' } }))
      writeFileSync(join(target, 'index.ts'), 'export { default as MutableCard } from "./MutableCard.vue"')
      const source = '<script setup lang="ts">\nconst props = defineProps<{label: string}>()\n</script>\n<template><p>{{ props.label }}</p></template>'
      writeFileSync(join(target, 'MutableCard.vue'), source)
      mkdirSync(join(target, 'ignored'))
      writeFileSync(join(target, 'ignored', 'Internal.vue'), '<template><p>Excluded component</p></template>')
      const registration = await response<{ id: string }>('/projects', { directory: target, excludes: ['ignored'] })
      const path = `/projects/${registration.id}`
      await response(`${path}/scan`, { force: true })
      const first = await scanned(path)
      expect(first.info?.stats.components).toBe(1)
      const incomplete = await response<ComponentPage>(`${path}/components?undocumented=yes`)
      expect(incomplete.items).toMatchObject([{ name: 'MutableCard', undocumented: 1 }])
      expect((await response<ComponentPage>(`${path}/components?undocumented=no`)).total).toBe(0)
      const { components } = await response<ComponentManifest>(`${path}/manifest`)
      const component = components[0]
      const draft: ExampleDraft = { ...assets, componentIds: [component.id], files: [{ path: 'Example.vue', encoding: 'utf8', content: '<script setup lang="ts">\nimport { MutableCard } from "mutable-components"\n</script>\n<template><MutableCard label="text" /></template>' }] }
      const saved = await response<AssetDetails>(`${path}/assets`, { draft })
      expect(saved.asset.versions[0].validation.state).toBe('passed')
      writeFileSync(join(target, 'MutableCard.vue'), source.replace('label: string', 'label: number'))
      const range = component.props[0].source[0]
      const params = new URLSearchParams({ path: range.path, start: String(range.start.offset), end: String(range.end.offset) })
      const stale = await fetchService(`${path}/evidence?${params}`)
      expect(stale.ok).toBe(false)
      expect(JSON.stringify(await stale.json())).toContain('Refresh the project index')
      await response(`${path}/scan`, { force: false })
      const updated = await scanned(path)
      expect(updated.history[0].result?.changes.components.updated).toContain(component.id)
      const value = await response<AssetDetails>(`${path}/assets/${saved.asset.id}`)
      expect(value.impact).toBe('changed')
      expect(value.asset.versions[0].basis).toEqual(saved.asset.versions[0].basis)
      const checked = await response<AssetDetails>(`${path}/assets/${saved.asset.id}/validate`, { expected: value.asset.versions[0].id })
      expect(checked.asset.versions[1].validation.state).toBe('failed')
      expect(checked.asset.versions[1].basis?.fingerprint).toBe(updated.info?.extraction.fingerprint)
    }
    finally {
      if (target)
        rmSync(target, { recursive: true, force: true })
      if (createdWork && readdirSync(work).length === 0)
        rmdirSync(work)
    }
  }, 90_000)
})
