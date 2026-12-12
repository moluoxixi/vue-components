import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { createInterface } from 'node:readline'
// eslint-disable-next-line test/no-import-node-test -- Exercise the built CLI and real transports in separate Node processes.
import { it } from 'node:test'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { Client as LegacyClient } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport as LegacyStdio } from '@modelcontextprotocol/sdk/client/stdio.js'
import { validateManifest } from '@moluoxixi/ai-doc-assistant'

const root = resolve(import.meta.dirname, '../../..')
const cli = resolve(import.meta.dirname, '../dist/cli.js')
const project = 'packages/components'
const identity = { name: 'component-intelligence-integration', version: '1.0.0' }
const current = { versionNegotiation: { mode: { pin: '2026-07-28' } } }
const tools = [
  'scan_project',
  'refresh_project',
  'get_project_info',
  'list_components',
  'search_components',
  'get_component',
  'get_component_props',
  'get_component_events',
  'get_component_slots',
  'get_type_definition',
  'list_component_examples',
  'get_component_example',
  'get_component_relations',
  'get_manifest',
  'get_analysis_diagnostics',
  'export_manifest',
]

async function call(client, name, args = {}) {
  const result = await client.callTool({ name, arguments: args })
  assert.equal(result.isError, undefined, JSON.stringify(result.content))
  assert.ok(result.structuredContent, name)
  return result.structuredContent
}

async function discover(client) {
  const listed = await client.listTools()
  assert.deepEqual(listed.tools.map(tool => tool.name).sort(), [...tools].sort())
  for (const tool of listed.tools) {
    assert.ok(tool.description)
    assert.equal(tool.inputSchema.type, 'object')
    assert.equal(tool.outputSchema.type, 'object')
  }
  return listed.tools
}

it('official MCP client queries the real component library over stdio and refreshes an edited project', { timeout: 90_000 }, async (t) => {
  const transport = new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp', '--root', root] })
  const client = new Client(identity, current)
  t.after(() => client.close())
  await client.connect(transport)
  const listed = await discover(client)

  const scan = await call(client, 'scan_project', { project })
  assert.equal(scan.framework.name, 'vue')
  assert.ok(scan.stats.components > 10)
  assert.ok(scan.stats.examples > 10)
  const info = await call(client, 'get_project_info', { project })
  assert.equal(info.extraction.fingerprint, scan.extraction.fingerprint)
  assert.ok((await call(client, 'list_components', { project, limit: 3, visibility: 'public' })).items.length === 3)
  const search = await call(client, 'search_components', { project, query: 'CopyText text' })
  const component = search.items.find(item => item.name === 'CopyText').id
  const args = { project, component }
  const details = await call(client, 'get_component', args)
  assert.equal(details.component.source.path, 'src/CopyText/components/index.vue')

  const props = await call(client, 'get_component_props', args)
  assert.equal(props.items.find(prop => prop.name === 'resetDelay').default, '2000')
  const events = await call(client, 'get_component_events', args)
  const copy = events.items.find(event => event.name === 'copy')
  assert.equal(copy.signatures[0][0].type.shape.text, 'string')
  assert.equal(copy.source[0].path, 'src/CopyText/types/emits.ts')
  const slots = await call(client, 'get_component_slots', args)
  assert.equal(slots.items.find(slot => slot.name === 'icon').parameters[0].name, 'scope')
  const definition = await call(client, 'get_type_definition', { ...args, type: 'HeadlessCopyTextDefaultScope' })
  assert.equal(definition.type.source.path, 'src/HeadlessCopyText/types/slots.ts')

  // Incomplete knowledge and recovered forwarded APIs must survive the real MCP transport.
  const popoverArgs = { project, component: 'PopoverTableSelect' }
  const popover = await call(client, 'get_component_props', popoverArgs)
  assert.equal(popover.extraction.status, 'partial')
  assert.ok(popover.extraction.missing.includes('types'))
  assert.ok(popover.diagnostics.some(item => item.code === 'TYPE_STRUCTURE_LIMIT'))
  const columns = popover.items.find(prop => prop.name === 'columns')
  assert.equal(columns?.origin, 'forwarded')
  assert.ok(columns.source.some(source => source.path === 'src/PopoverTableSelect/components/index.vue'))
  assert.ok(columns.source.some(source => source.path === 'src/PopoverTableSelect/types/props.ts'))
  assert.equal(popover.items.find(prop => prop.name === 'virtualRef').required, false)
  const scopedPopover = validateManifest(await call(client, 'get_manifest', popoverArgs))
  assert.deepEqual(scopedPopover.components[0].props, popover.items)
  assert.deepEqual(scopedPopover.components[0].extraction, popover.extraction)
  assert.deepEqual(scopedPopover.diagnostics, popover.diagnostics)
  const dynamicSlots = await call(client, 'get_type_definition', { ...popoverArgs, type: 'PopoverTableSelectSlots' })
  assert.ok(dynamicSlots.type.references.some(reference => reference.name === 'PopoverTableSelectSlotScope'))
  assert.ok(dynamicSlots.referencedTypes.some(type => type.name === 'PopoverTableSelectSlotScope'))
  for (const name of ['ConfigTable', 'HeadlessTable', 'PopoverTableSelect', 'PopoverTableSelectBase']) {
    const section = await call(client, 'get_component_slots', { project, component: name })
    const indexed = section.items.find(slot => slot.dynamic)
    assert.ok(indexed, `${name} must retain its declared dynamic slots`)
    assert.ok(indexed.parameters.length > 0)
    assert.ok(indexed.source.length > 0)
    if (name === 'HeadlessTable') {
      // This escape hatch is explicitly authored as any; do not invent a tighter scope.
      assert.equal(indexed.type.shape.kind, 'any')
      const authored = await call(client, 'get_type_definition', { project, component: name, type: 'HeadlessTableSlots' })
      assert.match(authored.type.raw, /\[name: string\]:\s*\(\(scope: any\) => any\) \| undefined/)
      assert.equal(indexed.source[0].path, 'src/HeadlessTable/types/slots.ts')
      assert.equal(indexed.description, '按列配置的插槽名渲染表头、单元格或编辑器。')
    }
    else {
      assert.ok(indexed.parameters.some(parameter => parameter.type.references.some(reference => reference.kind === 'project')))
    }
  }

  const remoteSearch = await call(client, 'search_components', { project, query: '远程' })
  for (const name of ['RequestCascader', 'RequestSelectV2', 'RequestTreeSelect']) {
    assert.ok(remoteSearch.items.some(item => item.name === name), `${name} must be discoverable by its documented purpose`)
    const requestArgs = { project, component: name }
    const request = await call(client, 'get_component', requestArgs)
    assert.match(request.component.description, /远程/)
    assert.equal(request.component.extraction.status, 'partial')
    assert.ok(request.component.extraction.missing.includes('props'))
    assert.ok(request.component.extraction.missing.includes('events'))
    assert.ok(request.diagnostics.some(item => item.code === 'ATTRS_FORWARDING_EXTERNAL_TARGET'))
    const records = await call(client, 'list_component_examples', requestArgs)
    const demo = records.items.find(item => item.kind === 'demo' && item.source.path === `src/${name}/docs/index.md`)
    assert.ok(demo, `${name} must expose its existing Markdown demo`)
    const { example: documentation } = await call(client, 'get_component_example', { ...requestArgs, exampleId: demo.id })
    assert.match(documentation.code, /<script setup/)
    assert.match(documentation.code, /placeholder=/)
    const markdown = readFileSync(join(root, project, documentation.source.path), 'utf8')
    assert.equal(documentation.code, markdown.slice(documentation.source.start.offset, documentation.source.end.offset))
  }
  const unknownExport = await call(client, 'get_analysis_diagnostics', { project, component: 'ColumnSettings' })
  assert.ok(unknownExport.items.some(item => item.code === 'EXPORT_SOURCE_NOT_FOUND' && item.source.path === 'package.json'))
  const knownExport = await call(client, 'get_analysis_diagnostics', args)
  assert.ok(!knownExport.items.some(item => item.code === 'EXPORT_SOURCE_NOT_FOUND'))

  const examples = await call(client, 'list_component_examples', args)
  const usage = examples.items.find(item => item.kind === 'test')
  const { example } = await call(client, 'get_component_example', { ...args, exampleId: usage.id })
  assert.match(example.code, /mount\(CopyText/)
  const source = readFileSync(join(root, project, example.source.path), 'utf8')
  assert.equal(example.code, source.slice(example.source.start.offset, example.source.end.offset))

  const relations = await call(client, 'get_component_relations', args)
  assert.ok(relations.exports.some(item => item.importPath === '@moluoxixi/components/CopyText'))
  assert.ok(relations.dependencies.some(item => item.kind === 'renders' && item.to.startsWith('src/HeadlessCopyText/')))
  const diagnostics = await call(client, 'get_analysis_diagnostics', { project })
  assert.ok(diagnostics.items.some(item => item.code === 'EXPORT_SOURCE_NOT_FOUND'))
  const manifest = validateManifest(await call(client, 'get_manifest', args))
  assert.equal(manifest.components.length, 1)
  const exported = await call(client, 'export_manifest', { project })
  assert.equal(validateManifest(JSON.parse(exported.json)).components.length, scan.stats.components)
  assert.equal((await call(client, 'refresh_project', { project })).changes.mode, 'unchanged')

  const missing = await client.callTool({ name: 'get_component', arguments: { project, component: 'DoesNotExist' } })
  assert.equal(missing.isError, true)
  assert.match(missing.content[0].text, /Unknown component/)
  const denied = await client.callTool({ name: 'scan_project', arguments: { project: '..' } })
  assert.equal(denied.isError, true)
  assert.match(denied.content[0].text, /outside the configured root/)
  const nonexistent = await client.callTool({ name: 'scan_project', arguments: { project: 'does-not-exist' } })
  assert.equal(nonexistent.isError, true)
  assert.match(nonexistent.content[0].text, /does not exist/)

  const work = join(root, 'work')
  const created = mkdirSync(work, { recursive: true }) !== undefined
  const temporary = mkdtempSync(join(work, 'component-intelligence-mcp-'))
  t.after(() => {
    rmSync(temporary, { recursive: true, force: true })
    if (created) {
      try {
        rmdirSync(work)
      }
      catch (error) {
        if (error.code !== 'ENOTEMPTY')
          throw error
      }
    }
  })
  const file = join(temporary, 'Refresh.vue')
  const model = join(temporary, 'model.ts')
  mkdirSync(join(temporary, 'node_modules'))
  symlinkSync(resolve(import.meta.dirname, '../node_modules/vue'), join(temporary, 'node_modules/vue'), 'dir')
  writeFileSync(file, '<script setup lang="ts">import type { Props } from "./model"; const props = defineProps<Props>()</script><template><p>{{ props.value }}</p></template>')
  writeFileSync(model, 'export interface Props { value: string }')
  await call(client, 'scan_project', { project: temporary })
  const initial = await call(client, 'get_component_props', { project: temporary, component: 'Refresh' })
  assert.equal(initial.items[0].type.shape.text, 'string')
  writeFileSync(model, 'export interface Props { value: number }')
  const refresh = await call(client, 'refresh_project', { project: temporary })
  assert.deepEqual(refresh.changes.modified, ['model.ts'])
  const updated = await call(client, 'get_component_props', { project: temporary, component: 'Refresh' })
  assert.equal(updated.items[0].type.shape.text, 'number')
  t.diagnostic(JSON.stringify({
    transport: 'stdio',
    protocol: '2026-07-28',
    tools: listed.length,
    stats: scan.stats,
    component,
    example: example.source.path,
    type: definition.type.id,
    refreshed: refresh.changes.modified,
    newType: updated.items[0].type.shape.text,
  }))
})

it('official MCP client uses Streamable HTTP with structured results and origin validation', { timeout: 60_000 }, async (t) => {
  const child = spawn(process.execPath, [cli, 'mcp', '--root', root, '--transport', 'http', '--port', '0'], { stdio: ['ignore', 'ignore', 'pipe'] })
  t.after(() => {
    child.kill()
  })
  const lines = createInterface({ input: child.stderr })
  const url = await new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', code => reject(new Error(`MCP HTTP server exited with ${code}.`)))
    lines.on('line', (line) => {
      const endpoint = line.match(/http:\/\/127\.0\.0\.1:\d+\/mcp/)
      if (endpoint)
        resolve(new URL(endpoint[0]))
    })
  })
  let protocol
  const transport = new StreamableHTTPClientTransport(url, {
    fetch: async (input, init) => {
      const response = await fetch(input, init)
      const header = new Headers(init?.headers).get('MCP-Protocol-Version')
      if (header)
        protocol = header
      return response
    },
  })
  const client = new Client(identity, current)
  t.after(() => client.close())
  await client.connect(transport)
  const listed = await discover(client)
  await call(client, 'scan_project', { project })
  const result = await call(client, 'get_component', { project, component: 'CopyText' })
  assert.equal(result.component.name, 'CopyText')
  assert.equal(protocol, '2026-07-28')
  assert.equal((await fetch(url, { method: 'POST', headers: { Origin: 'https://blocked.invalid' } })).status, 403)
  t.diagnostic(JSON.stringify({ transport: 'Streamable HTTP', protocol, tools: listed.length, component: result.component.id }))
})

it('legacy initialization still connects over stdio using the SDK v1 client', { timeout: 30_000 }, async (t) => {
  const client = new LegacyClient(identity)
  const transport = new LegacyStdio({ command: process.execPath, args: [cli, 'mcp', '--root', root] })
  t.after(() => client.close())
  await client.connect(transport)
  assert.equal(client.getServerVersion().name, 'component-intelligence')
  const result = await discover(client)
  const failure = await client.callTool({ name: 'list_components', arguments: { project } })
  assert.equal(failure.isError, true)
  assert.match(failure.content[0].text, /no valid index/)
  t.diagnostic(JSON.stringify({ transport: 'stdio', client: 'SDK v1', tools: result.length, initialized: true }))
})

it('built CLI restores the index across invocations and exports a valid file', { timeout: 45_000 }, (t) => {
  const cache = mkdtempSync(join(tmpdir(), 'component-intelligence-cli-'))
  t.after(() => rmSync(cache, { recursive: true, force: true }))
  const invoke = (args, scoped = true) => execFileSync(process.execPath, [
    cli,
    ...args,
    ...scoped ? ['--workspace', root, '--root', join(root, project), '--cache-dir', cache] : [],
    '--json',
  ], { encoding: 'utf8' })
  const result = JSON.parse(invoke(['scan']))
  assert.ok(result.stats.components > 10)
  assert.equal(JSON.parse(invoke(['list', '--limit', '1'])).items.length, 1)
  assert.equal(JSON.parse(invoke(['refresh'])).changes.mode, 'unchanged')
  const path = join(cache, 'manifest.json')
  invoke(['export', 'CopyText', '--out', path])
  assert.equal(JSON.parse(invoke(['validate', path], false)).valid, true)
  assert.equal(validateManifest(JSON.parse(readFileSync(path, 'utf8'))).components[0].name, 'CopyText')
})
