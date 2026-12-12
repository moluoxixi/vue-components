import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { ComponentKnowledge, componentManifestJsonSchema, validateManifest } from '../index'

const workspace = resolve(import.meta.dirname, '../../..')
const fixture = join(import.meta.dirname, 'fixtures/IntelligenceProject')
const knowledge = new ComponentKnowledge({ root: workspace })

describe('component intelligence', () => {
  beforeAll(() => {
    knowledge.scanProject(fixture)
  }, 30_000)

  it('discovers real Vue SFC and JSX exports across packages, aliases and barrels', () => {
    const manifest = knowledge.getManifest(fixture)
    expect(manifest.framework.name).toBe('vue')
    expect(manifest.components.map(component => [component.name, component.format, component.visibility])).toEqual(expect.arrayContaining([
      ['InventoryCard', 'sfc', 'public'],
      ['InventoryPanel', 'sfc', 'unknown'],
      ['InlineTag', 'tsx', 'public'],
      ['StatusDot', 'tsx', 'public'],
      ['LegacyBadge', 'jsx', 'public'],
      ['LocalDot', 'tsx', 'unknown'],
    ]))
    expect(manifest.components.some(component => component.name === 'renderText')).toBe(false)
    const card = knowledge.getComponent('InventoryCard', fixture).component
    expect(card.id).toBe('src/widgets/InventoryCard.vue#default')
    expect(card.exports).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'InventoryCard', entry: 'src/index.ts', importPath: '@fixture/inventory', conditions: ['source'] }),
      expect.objectContaining({ name: 'SourceCard', entry: 'src/index.ts', importPath: '@fixture/inventory' }),
      expect.objectContaining({ name: 'default', importPath: '@fixture/inventory/widgets/InventoryCard' }),
    ]))
    expect(card.exports.find(record => record.name === 'InventoryCard')!.evidence.some(item => item.path === 'src/barrel.ts')).toBe(true)
    for (const entry of card.exports) {
      const ranges = entry.evidence.map(source => [source.path, source.start.offset, source.end.offset].join(':'))
      expect(new Set(ranges).size).toBe(ranges.length)
    }
    expect(knowledge.searchComponents('inventory mode', fixture).items[0].id).toBe(card.id)
  })

  it('keeps ranked IDs and paged summaries consistent without exposing the indexed data to mutation', () => {
    const ids = knowledge.searchComponentIds('inventory', fixture)
    expect(ids).toEqual(knowledge.searchComponents('inventory', fixture).items.map(item => item.id))
    expect(knowledge.searchComponents('inventory', fixture, { offset: 1, limit: 1 })).toMatchObject({ total: ids.length, items: [{ id: ids[1] }] })
    expect(knowledge.searchComponentIds('Card', fixture, { visibility: 'internal' })).toEqual([])

    const info = knowledge.getProjectInfo(fixture)
    const count = info.stats.components
    info.stats.components = 0
    expect(knowledge.getProjectInfo(fixture).stats.components).toBe(count)

    const props = knowledge.componentApi('InventoryCard', 'props', fixture)
    const size = props.items.length
    props.items.length = 0
    expect(knowledge.componentApi('InventoryCard', 'props', fixture).items).toHaveLength(size)
  })

  it('extracts defaults, inheritance, union structure, generic parameters and cyclic type references', () => {
    const { component, types } = knowledge.getComponent('InventoryCard', fixture)
    expect(component.description).toMatch(/Display an inventory item/)
    expect(component.typeParameters).toEqual([
      expect.objectContaining({ name: 'T', constraint: expect.objectContaining({ raw: 'Item' }), default: expect.objectContaining({ raw: 'Item' }) }),
    ])
    const mode = component.props.find(item => item.name === 'mode')!
    expect(mode).toMatchObject({
      required: false,
      default: '\'compact\'',
      description: 'Presentation mode.',
      origin: 'inherited',
      type: { raw: '\'compact\' | \'full\'', shape: { kind: 'union' } },
      source: [expect.objectContaining({ path: 'src/model.ts' })],
    })
    expect(mode.type.shape.members?.map(member => member.text)).toEqual(expect.arrayContaining(['"compact"', '"full"']))
    expect(component.props.find(item => item.name === 'item')).toMatchObject({
      required: true,
      type: { raw: 'T', shape: { kind: 'parameter' } },
    })
    const { type: cardProps } = knowledge.getTypeDefinition('CardProps', fixture, 'InventoryCard')
    expect(cardProps.extends[0].references).toContainEqual(expect.objectContaining({ name: 'Preferences', id: 'src/model.ts#Preferences' }))
    expect(types.find(type => type.name === 'Trail')?.references.some(type => type.name === 'TrailLink')).toBe(true)
    expect(types.find(type => type.name === 'TrailLink')?.references.some(type => type.name === 'Trail')).toBe(true)
    expect(new Set(types.map(type => type.id)).size).toBe(types.length)
  })

  it('extracts named event parameters, slot scope, expose and runtime defaults', () => {
    const { component } = knowledge.getComponent('InventoryCard', fixture)
    expect(component.events).toMatchObject([{
      name: 'select',
      description: 'A selection made by the user.',
      signatures: [[
        { name: 'selection', type: { references: expect.arrayContaining([expect.objectContaining({ name: 'Selection' })]) } },
        { name: 'count', type: { shape: { text: 'number' } } },
      ]],
      source: [expect.objectContaining({ path: 'src/widgets/InventoryCard.vue' })],
    }])
    expect(component.slots).toMatchObject([{
      name: 'status',
      parameters: [{ name: 'scope', type: { shape: { fields: [expect.objectContaining({ name: 'item' })] } } }],
    }])
    expect(component.exposed.map(item => item.name)).toEqual(['selectItem'])
    const options = knowledge.getComponent('StatusDot', fixture).component
    expect(options.props.find(item => item.name === 'tone')).toMatchObject({ required: false, default: '\'neutral\'' })
    expect(options.events[0]).toMatchObject({ name: 'change' })
    expect(knowledge.getComponent('InlineTag', fixture).component.props).toMatchObject([{ name: 'text', required: true }])
    expect(knowledge.getComponent('LegacyBadge', fixture).component.props[0]).toMatchObject({
      name: 'label',
      required: true,
      type: { shape: { text: 'string' } },
    })
    expect(knowledge.getComponent('LocalDot', fixture).component.props[0]).toMatchObject({
      name: 'color',
      required: false,
      default: '\'blue\'',
    })
  })

  it('links stories, demos, tests, nested composition and precise source ranges', () => {
    const { component, types } = knowledge.getComponent('InventoryCard', fixture)
    expect(new Set(component.examples.map(item => item.kind))).toEqual(new Set(['demo', 'story', 'test', 'usage']))
    for (const example of component.examples) {
      const source = readFileSync(join(fixture, example.source.path), 'utf8')
      expect(source.slice(example.source.start.offset, example.source.end.offset)).toBe(example.code)
      expect(example.source.start.line).toBe(source.slice(0, example.source.start.offset).split('\n').length)
    }
    expect(component.examples.find(item => item.source.path === 'src/InventoryPanel.vue')).toMatchObject({
      binding: 'ItemCard',
      code: expect.stringMatching(/^<ItemCard[\s\S]+<InlineTag[\s\S]+<\/ItemCard>$/),
      events: [expect.objectContaining({ name: 'select' })],
      slots: [expect.objectContaining({ name: 'status' })],
      composedWith: ['src/presentation.tsx#InlineTag'],
    })
    expect(knowledge.getRelations(component.id, fixture).referencedBy).toContainEqual(expect.objectContaining({
      kind: 'renders',
      from: 'src/InventoryPanel.vue#default',
      to: component.id,
    }))
    const preference = types.find(type => type.name === 'Preferences')!
    expect(readFileSync(join(fixture, preference.source.path), 'utf8').slice(preference.source.start.offset, preference.source.end.offset)).toBe(preference.raw)
  })

  it('captures Options API registration, forwarded attributes and observed v-model usage', () => {
    const options = knowledge.getComponent('OptionsBridge', fixture).component
    expect(options.events[0]).toMatchObject({ name: 'close', source: [expect.objectContaining({ path: 'src/OptionsBridge.vue' })] })
    expect(options.slots[0].source[0].path).toBe('src/OptionsBridge.vue')
    expect(options.dependencies).toContainEqual(expect.objectContaining({ kind: 'forwards-attrs', to: 'src/widgets/InventoryCard.vue#default' }))
    const card = knowledge.getComponent('InventoryCard', fixture).component
    expect(card.examples.find(item => item.source.path === 'src/OptionsBridge.vue')).toMatchObject({
      props: expect.arrayContaining([expect.objectContaining({ name: '*', expression: '$attrs' }), expect.objectContaining({ name: '[attribute]' })]),
      events: [expect.objectContaining({ name: '[listener]' })],
    })
    const model = knowledge.getComponent('ModelSwitch', fixture).component
    expect(model.props.find(item => item.name === 'modelValue')).toMatchObject({ default: 'false', type: { raw: 'boolean' } })
    expect(model.examples[0]).toMatchObject({
      kind: 'demo',
      importPath: '@fixture/inventory/widgets/ModelSwitch',
      props: [expect.objectContaining({ name: 'modelValue', expression: 'active' })],
      events: [expect.objectContaining({ name: 'update:modelValue' })],
      slots: [expect.objectContaining({ name: 'default' })],
    })
  })

  it('validates a full or scoped Manifest and detects invalid references and failed exports', () => {
    const manifest = knowledge.getManifest(fixture, 'InventoryCard')
    expect(validateManifest(JSON.parse(knowledge.exportManifest(fixture, 'InventoryCard').json))).toEqual(manifest)
    expect(manifest.scope).toEqual({ kind: 'component', componentId: 'src/widgets/InventoryCard.vue#default' })
    expect(componentManifestJsonSchema()).toMatchObject({ $id: 'urn:component-intelligence:manifest:1.0.0', type: 'object' })
    expect(() => validateManifest({ ...manifest, schemaVersion: '2.0.0' })).toThrow()
    expect(() => validateManifest({ ...manifest, types: [] })).toThrow(/Missing type/)
    expect(() => validateManifest({ ...manifest, components: [...manifest.components, ...manifest.components] })).toThrow(/duplicate component/)
    expect(() => validateManifest({ ...manifest, scope: { kind: 'component', componentId: 'different' } })).toThrow(/scope/)
    const component = manifest.components[0]
    expect(() => validateManifest({ ...manifest, components: [{ ...component, types: [] }] })).toThrow(/Missing type/)
    expect(() => validateManifest({ ...manifest, components: [{ ...component, examples: [...component.examples, ...component.examples] }] })).toThrow(/Duplicate example IDs/)
    const unfiltered = knowledge.getManifest(fixture)
    const owner = unfiltered.components.find(item => item.dependencies.length)!
    owner.dependencies[0].to = 'missing-target'
    expect(() => validateManifest(unfiltered)).toThrow(/Invalid component relation/)
    expect(knowledge.getDiagnostics(fixture).items).toContainEqual(expect.objectContaining({
      code: 'EXPORT_SOURCE_NOT_FOUND',
      message: expect.stringContaining('./missing'),
    }))
    expect(() => knowledge.getComponent('unknown-name', fixture)).toThrow(/Unknown component/)
    const diagnostics = knowledge.getDiagnostics(fixture).items
    expect(diagnostics.map(item => item.code)).toEqual(expect.arrayContaining([
      'AMBIGUOUS_STAR_EXPORT',
      'UNRESOLVED_REEXPORT',
      'COMPONENT_WRAPPER_UNRESOLVED',
    ]))
    expect(knowledge.getManifest(fixture).components.flatMap(item => item.exports)).not.toContainEqual(expect.objectContaining({
      name: 'Duplicate',
      importPath: '@fixture/inventory/ambiguous',
    }))
    expect(() => knowledge.getComponent('Duplicate', fixture)).toThrow(/Ambiguous component/)
  })

  it('reports invalid queries and rejects project paths outside the configured index boundary', () => {
    expect(() => knowledge.listComponents(fixture, { limit: 0 })).toThrow(/Pagination/)
    expect(() => knowledge.searchComponents(' ', fixture)).toThrow(/at least one term/)
    expect(() => knowledge.getExample('InventoryCard', 'missing-example', fixture)).toThrow(/Unknown example/)
    expect(() => knowledge.getProjectInfo('packages/components')).toThrow(/no valid index/)
    expect(() => knowledge.getProjectInfo('..')).toThrow(/outside the configured root/)
    expect(() => knowledge.scanProject('does-not-exist')).toThrow(/does not exist/)
    expect(() => knowledge.scanProject(join(fixture, 'package.json'))).toThrow(/Not a project directory/)
    expect(knowledge.searchComponents('Card', fixture, { visibility: 'internal' }).total).toBe(0)
    expect(knowledge.listComponents(fixture, { format: 'tsx', limit: 1 })).toMatchObject({ total: 3, limit: 1 })
  })

  it('refreshes source and type changes, removes obsolete entries, and diagnoses failures without leaving stale data', () => {
    const work = join(workspace, 'work')
    const created = mkdirSync(work, { recursive: true }) !== undefined
    const root = mkdtempSync(join(work, 'component-intelligence-unit-'))
    const other = mkdtempSync(join(tmpdir(), 'component-intelligence-boundary-'))
    try {
      mkdirSync(join(root, 'node_modules'))
      symlinkSync(resolve(import.meta.dirname, '../node_modules/vue'), join(root, 'node_modules/vue'), 'dir')
      const a = join(root, 'One.vue')
      const b = join(root, 'Two.vue')
      const type = join(root, 'model.ts')
      const entry = join(root, 'index.ts')
      writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'incremental-fixture', exports: './index.ts', dependencies: { vue: '^3.5.0' } }))
      writeFileSync(type, 'export interface Props { label: string }')
      writeFileSync(entry, 'export { default as One } from "./One.vue"')
      const one = '<script setup lang="ts">import type { Props } from "./model"; const props = defineProps<Props>()</script><template><div>{{ props.label }}</div></template>'
      writeFileSync(a, one)
      writeFileSync(b, '<template><span /></template>')
      const service = new ComponentKnowledge({ root: workspace, cacheDirectory: other })
      expect(service.scanProject(root).changes).toMatchObject({ parsed: 2, mode: 'full' })
      expect(service.getComponent('One', root).component.props[0].type.shape.text).toBe('string')
      expect(service.refreshProject(root).changes).toMatchObject({ parsed: 0, reused: 2, mode: 'unchanged' })

      writeFileSync(a, one.replace('<div>', '<p>').replace('</div>', '</p>'))
      expect(service.refreshProject(root).changes).toMatchObject({ parsed: 1, reused: 1, modified: ['One.vue'] })

      writeFileSync(type, 'export interface Props { label: number }')
      expect(service.refreshProject(root).changes.modified).toEqual(['model.ts'])
      expect(service.getComponent('One', root).component.props[0].type.shape.text).toBe('number')

      writeFileSync(type, 'import type { Missing } from "./not-installed"; export interface Props { label: Missing }')
      expect(service.refreshProject(root).stats.partial).toBeGreaterThan(0)
      expect(service.getDiagnostics(root, 'One').items.some(item => item.code.includes('TYPE'))).toBe(true)

      writeFileSync(b, '<template><section></template>')
      writeFileSync(entry, 'export { default as Renamed } from "./One.vue"')
      const refreshed = service.refreshProject(root)
      expect(refreshed.stats.failed).toBe(1)
      expect(service.getComponent('Renamed', root).component.id).toBe('One.vue#default')
      expect(service.getDiagnostics(root, 'Two').items[0].code).toBe('COMPONENT_ANALYSIS_FAILED')

      rmSync(b)
      expect(service.refreshProject(root).changes.components.removed).toEqual(['Two.vue#default'])
      expect(new ComponentKnowledge({ root: workspace, cacheDirectory: other }).getManifest(root)).toEqual(service.getManifest(root))
      const marker = join(root, 'plugin-ran')
      writeFileSync(join(root, 'analysis-plugin.cjs'), `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'unsafe'); module.exports = () => []`)
      writeFileSync(join(root, 'tsconfig.json'), JSON.stringify({ vueCompilerOptions: { plugins: ['./analysis-plugin.cjs'] } }))
      service.refreshProject(root)
      expect(service.getDiagnostics(root).items.some(item => item.code === 'VUE_CONFIG_FEATURE_UNSUPPORTED')).toBe(true)
      expect(readdirSync(root)).not.toContain('plugin-ran')
      writeFileSync(join(other, readdirSync(other).find(name => name.endsWith('.json'))!), '{invalid-cache')
      expect(() => new ComponentKnowledge({ root: workspace, cacheDirectory: other }).getManifest(root)).toThrow(/no valid index/)
      symlinkSync(other, join(root, 'escape'), 'dir')
      expect(() => service.scanProject(join(root, 'escape'))).toThrow(/resolves outside/)
    }
    finally {
      rmSync(root, { recursive: true, force: true })
      rmSync(other, { recursive: true, force: true })
      if (created && !readdirSync(work).length)
        rmdirSync(work)
    }
  }, 60_000)
})
