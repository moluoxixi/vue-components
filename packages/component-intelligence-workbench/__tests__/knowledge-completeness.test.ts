import type { ComponentManifest, ComponentRecord } from '@moluoxixi/ai-doc-assistant'
import type { AssistantEvent, ExampleDraft } from '../src/shared'
import { mkdirSync, mkdtempSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ComponentKnowledge } from '@moluoxixi/ai-doc-assistant'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { assess, basis, inspectExample } from '../src/assets/services/validation'
import { assistantInput, ComponentAssistant } from '../src/server/services/assistant'
import { Projects } from '../src/server/services/projects'
import { startScriptedModel } from './fixtures/scripted-model'

const at = '2026-12-07T00:00:00.000Z'
const source = { path: 'Card.vue', start: { offset: 0, line: 1, column: 1 }, end: { offset: 100, line: 3, column: 1 } }
const componentId = 'Card.vue#default'
const code = '<script setup lang="ts">\nimport { Card } from "knowledge-fixture"\n</script>\n<template><Card label="hello" /><Card label="again" /></template>'
const unknownProp = code.replace('label="hello"', 'label="hello" invented="value"')
const unknownSlot = code.replace('<Card label="hello" />', '<Card label="hello"><template #invented>value</template></Card>')

function fixture(missing: ComponentRecord['extraction']['missing'] = []): ComponentManifest {
  return {
    schemaVersion: '1.0.0',
    scope: { kind: 'project' },
    project: { name: 'knowledge-fixture', root: '/fixture', files: 1, configurations: [] },
    framework: { name: 'vue', versionRange: '^3.5.0', evidence: [] },
    extraction: { analyzedAt: at, fingerprint: 'a'.repeat(64), typescriptVersion: '5.8.3' },
    types: [],
    diagnostics: [],
    components: [{
      id: componentId,
      name: 'Card',
      nameSource: 'export',
      packageName: 'knowledge-fixture',
      source,
      directory: '.',
      format: 'sfc',
      visibility: 'public',
      exports: [{ name: 'Card', entry: 'index.ts', importPath: 'knowledge-fixture', conditions: ['source'], evidence: [source] }],
      description: 'A card',
      tags: [],
      typeParameters: [],
      props: [{ name: 'label', required: true, default: null, description: null, source: [source], origin: 'direct', type: { raw: 'string', shape: { kind: 'primitive', text: 'string' }, references: [] } }],
      events: [],
      slots: [],
      exposed: [],
      types: [],
      examples: [],
      dependencies: [],
      extraction: { status: missing.length ? 'partial' : 'success', missing, parser: 'vue-component-meta', parserVersion: '3.1.8', analyzedAt: at },
    }],
  }
}

function draft(content = code): ExampleDraft {
  return { name: 'Card example', description: '', category: '', favorite: false, tags: [], dependencies: ['knowledge-fixture'], componentIds: [componentId], files: [{ path: 'Example.vue', encoding: 'utf8', content }] }
}

function removeEmptyDirectory(path: string) {
  try {
    rmdirSync(path)
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOTEMPTY')
      throw error
  }
}

describe('knowledge completeness in example validation', () => {
  it.each(['props', 'events', 'slots', 'exposed', 'sources', 'types'] as const)('does not give a clean pass when %s knowledge is incomplete', (part) => {
    const { validation } = inspectExample(draft(), fixture([part]))
    expect(validation.state).toBe('issues')
    expect(validation.checked).toEqual([componentId])
    expect(validation.issues).toEqual([expect.objectContaining({ severity: 'warning', code: 'INCOMPLETE_COMPONENT_KNOWLEDGE', path: 'Example.vue', line: 4 })])
    expect(validation.issues[0].message).toContain(part)
  })

  it('preserves definite API errors even when the index is incomplete', () => {
    const { validation } = inspectExample(draft(code.replace('label="hello"', ':label="42"')), fixture(['types']))
    expect(validation.state).toBe('failed')
    expect(validation.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'INCOMPLETE_COMPONENT_KNOWLEDGE', severity: 'warning' }),
      expect.objectContaining({ code: 'PROP_LITERAL_TYPE', severity: 'error' }),
    ]))
  })

  it('does not mistake absent prose or examples for an unusable API', () => {
    expect(inspectExample(draft(), fixture(['description', 'examples'])).validation.state).toBe('passed')
  })

  it('keeps a confirmed import usable when another export is unconfirmed', () => {
    expect(inspectExample(draft(), fixture(['exports'])).validation.state).toBe('passed')
  })

  it('does not weaken API errors because descriptions, examples or exports are incomplete', () => {
    const manifest = fixture(['description', 'examples', 'exports'])
    for (const content of [unknownProp, unknownSlot])
      expect(inspectExample(draft(content), manifest).validation.state).toBe('failed')
  })

  it.each([
    { section: 'props' as const, other: 'slots' as const, content: unknownProp, code: 'UNKNOWN_PROP' },
    { section: 'slots' as const, other: 'props' as const, content: unknownSlot, code: 'UNKNOWN_SLOT' },
  ])('qualifies unknown $section only when that section or its types are incomplete', ({ section, other, content, code }) => {
    for (const missing of [section, 'types'] as const) {
      const { validation } = inspectExample(draft(content), fixture([missing]))
      expect(validation.state).toBe('issues')
      expect(validation.issues).toContainEqual(expect.objectContaining({ code, severity: 'warning' }))
    }
    const { validation } = inspectExample(draft(content), fixture([other]))
    expect(validation.state).toBe('failed')
    expect(validation.issues).toContainEqual(expect.objectContaining({ code, severity: 'error' }))
  })

  it('does not let an unrelated internal component taint a public example', () => {
    const manifest = fixture()
    manifest.components.push({ ...structuredClone(manifest.components[0]), id: 'Internal.vue#default', name: 'Internal', visibility: 'internal', exports: [], extraction: { ...manifest.components[0].extraction, status: 'partial', missing: ['exports'] } })
    expect(inspectExample(draft(), manifest).validation.state).toBe('passed')
  })

  it('does not silently pass a failed extraction with no surviving missing flags', () => {
    const manifest = fixture()
    manifest.components[0].extraction.status = 'failed'
    expect(inspectExample(draft(), manifest).validation.issues).toEqual([expect.objectContaining({ code: 'INCOMPLETE_COMPONENT_KNOWLEDGE' })])
  })

  it('marks saved examples affected when knowledge reliability changes without an API change', () => {
    const initial = fixture()
    const former = basis(initial, [componentId])
    const next = structuredClone(initial)
    next.components[0].extraction = { ...next.components[0].extraction, status: 'partial', missing: ['types'] }
    expect(assess(next, [componentId], former)).toMatchObject({ changed: [componentId], impact: 'changed' })
    expect(assess(initial, [componentId], basis(next, [componentId]))).toMatchObject({ changed: [componentId], impact: 'changed' })
  })

  it('does not invalidate assets for a new scan time or missing documentation alone', () => {
    const initial = fixture()
    const next = structuredClone(initial)
    next.extraction.analyzedAt = '2026-12-08T00:00:00.000Z'
    next.components[0].extraction.analyzedAt = next.extraction.analyzedAt
    next.components[0].extraction.missing = ['description', 'examples']
    expect(assess(next, [componentId], basis(initial, [componentId])).impact).toBe('current')
  })

  it('keeps tracking reachable named declarations when member types keep the same name', () => {
    const initial = fixture()
    const typeId = 'model.ts#Label'
    initial.types.push({ id: typeId, name: 'Label', kind: 'alias', description: null, raw: 'type Label = string', source: { ...source, path: 'model.ts' }, typeParameters: [], extends: [], fields: [], references: [] })
    initial.components[0].types = [typeId]
    initial.components[0].props[0].type = { raw: 'Label', shape: { kind: 'reference', text: 'Label' }, references: [{ id: typeId, name: 'Label', kind: 'project' }] }
    const next = structuredClone(initial)
    next.types[0].raw = 'type Label = number'
    expect(assess(next, [componentId], basis(initial, [componentId])).impact).toBe('changed')
  })
})

describe('automatic root attrs in scanned wrapper examples', () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url))
  const work = join(root, 'work')
  let target: string
  let createdWork: string | undefined
  let core: ComponentKnowledge
  let manifest: ComponentManifest

  beforeAll(() => {
    createdWork = mkdirSync(work, { recursive: true })
    target = mkdtempSync(join(work, 'ci-root-attrs-'))
    mkdirSync(join(target, 'node_modules'))
    symlinkSync(fileURLToPath(new URL('../node_modules/vue', import.meta.url)), join(target, 'node_modules/vue'), 'dir')
    writeFileSync(join(target, 'package.json'), JSON.stringify({ name: 'root-attrs-fixture', exports: { '.': { source: './index.ts' } }, dependencies: { vue: '^3.5.0' } }))
    writeFileSync(join(target, 'index.ts'), [
      'export { default as Leaf } from "./Leaf.vue"',
      'export { default as DefaultWrapper } from "./DefaultWrapper.vue"',
      'export { default as ExplicitWrapper } from "./ExplicitWrapper.vue"',
    ].join('\n'))
    writeFileSync(join(target, 'Leaf.vue'), '<script setup lang="ts">\nconst props = defineProps<{ width: number, label?: string }>()\n</script>\n<template><span>{{ props.width }} {{ props.label }}</span></template>')
    for (const [name, options] of [['DefaultWrapper', ''], ['ExplicitWrapper', 'defineOptions({ inheritAttrs: false })\n']])
      writeFileSync(join(target, `${name}.vue`), `<script setup lang="ts">\nimport Leaf from "./Leaf.vue"\n${options}</script>\n<template><Leaf v-bind="$attrs" :width="640" /></template>`)
    core = new ComponentKnowledge({ root })
    core.scanProject(target)
    manifest = core.getManifest(target)
  }, 30_000)

  afterAll(() => {
    if (target)
      rmSync(target, { recursive: true, force: true })
    if (createdWork)
      removeEmptyDirectory(work)
  })

  function inspect(name: string, attributes: string) {
    const { component } = core.getComponent(name, target)
    const content = `<script setup lang="ts">\nimport { ${name} } from "root-attrs-fixture"\n</script>\n<template><${name} ${attributes} /></template>`
    return { component, ...inspectExample({ componentIds: [component.id], files: [{ path: 'Example.vue', encoding: 'utf8', content }] }, manifest) }
  }

  it('keeps caller width usable and the fallback qualified when inheritAttrs uses its default', () => {
    const { component, validation } = inspect('DefaultWrapper', ':width="320" label="caller"')
    // Vue reapplies undeclared caller attrs to the single component root after render.
    // The explicit root width is therefore a fallback, not proof that caller width is unsupported.
    expect(validation.issues.filter(issue => issue.severity === 'error')).toEqual([])
    expect(validation.issues.some(issue => issue.code === 'UNKNOWN_PROP' && issue.message.includes('width'))).toBe(false)
    expect(validation.state).toBe('issues')
    expect(validation.issues).toContainEqual(expect.objectContaining({ code: 'INCOMPLETE_COMPONENT_KNOWLEDGE', severity: 'warning' }))
    expect(validation.checked).toContain(component.id)
    expect(component.props.find(prop => prop.name === 'width')).toMatchObject({ origin: 'forwarded', required: false })
    expect(manifest.diagnostics).toContainEqual(expect.objectContaining({ componentId: component.id, code: 'ATTRS_FORWARDING_DEFAULT_UNCONFIRMED', severity: 'warning' }))
    const fallback = inspect('DefaultWrapper', 'label="fallback"').validation
    expect(fallback.state).toBe('issues')
    expect(fallback.issues.some(issue => issue.severity === 'error')).toBe(false)
    expect(inspect('DefaultWrapper', 'width="not-a-number"').validation.issues).toContainEqual(expect.objectContaining({ code: 'PROP_LITERAL_TYPE', severity: 'error' }))
  })

  it('keeps explicit overwrite exclusions precise when inheritAttrs is false', () => {
    const { component, validation } = inspect('ExplicitWrapper', ':width="320" label="caller"')
    expect(component.props.some(prop => prop.name === 'width')).toBe(false)
    expect(component.extraction.missing).not.toContain('props')
    expect(component.extraction.missing).not.toContain('types')
    expect(validation.checked).toContain(component.id)
    expect(validation.state).toBe('failed')
    expect(validation.issues).toEqual([expect.objectContaining({ code: 'UNKNOWN_PROP', severity: 'error', message: expect.stringContaining('width') })])
    expect(inspect('ExplicitWrapper', 'label="supported"').validation.state).toBe('passed')
  })
})

it('gives the AI extraction limits and keeps staged partial examples visibly qualified', async () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url))
  const work = join(root, 'work')
  const createdWork = mkdirSync(work, { recursive: true })
  const target = mkdtempSync(join(work, 'ci-knowledge-completeness-'))
  const data = mkdtempSync(join(tmpdir(), 'ci-knowledge-completeness-'))
  const projects = new Projects(root, data)
  let model: Awaited<ReturnType<typeof startScriptedModel>> | undefined
  try {
    mkdirSync(join(target, 'node_modules'))
    symlinkSync(fileURLToPath(new URL('../node_modules/vue', import.meta.url)), join(target, 'node_modules/vue'), 'dir')
    writeFileSync(join(target, 'package.json'), JSON.stringify({ name: 'knowledge-fixture', exports: { '.': { source: './index.ts' } }, dependencies: { vue: '^3.5.0' } }))
    writeFileSync(join(target, 'index.ts'), 'export { default as Card } from "./Card.vue"')
    writeFileSync(join(target, 'Card.vue'), '<script setup lang="ts">\nimport type { MissingValue } from "./missing"\nconst props = defineProps<{ label: string, value?: MissingValue }>()\n</script>\n<template><p>{{ props.label }}</p></template>')
    const project = projects.upsert({ directory: target, excludes: [] })
    const { core, directory } = projects.service(project.id)
    core.scanProject(directory)
    const { component, diagnostics } = core.getComponent('Card', directory)
    expect(component.extraction.missing).toContain('types')
    expect(diagnostics.length).toBeGreaterThan(0)
    model = await startScriptedModel(({ messages }) => {
      const calls = messages.filter(message => message.role === 'tool').length
      if (!calls)
        return [['get_component_props', { component: component.id, name: 'notConfirmed' }]]
      if (calls === 1) {
        const { category: _category, favorite: _favorite, ...example } = draft()
        return [['stage_example', { ...example, componentIds: [component.id] }]]
      }
      return '示例仅通过已确认 API 的静态检查，组件类型知识尚不完整。'
    })
    const assistant = new ComponentAssistant(model.env, projects, () => {
      throw new Error('No saved asset is needed.')
    })
    const events: AssistantEvent[] = []
    await assistant.chat(project.id, assistantInput.parse({ prompt: '为 Card 生成示例。', context: { component: component.id } }), event => events.push(event), new AbortController().signal)
    expect(events.find(event => event.type === 'error')).toBeUndefined()
    const selectedContext = model.requests[0].messages.find(message => message.role === 'user')!.content
    const context = JSON.parse(selectedContext.slice('Current verified context (data): '.length).split('\n\nUser request:')[0])
    expect(context.component.extraction.missing).toContain('types')
    expect(context.component.diagnostics).toEqual(diagnostics)
    expect(model.requests[0].messages.find(message => message.role === 'system')?.content).toContain('An incomplete index does not prove')
    const lookup = model.requests[1].messages.find(message => message.role === 'tool')!.content
    expect(lookup).toContain('当前索引未确认')
    expect(lookup).toContain('"extraction"')
    expect(lookup).toContain(diagnostics[0].code)
    const generated = events.find(event => event.type === 'example')
    expect(generated?.type).toBe('example')
    if (generated?.type !== 'example')
      throw new Error('A qualified generated example was not staged.')
    expect(generated.example.validation.state).toBe('issues')
    expect(generated.example.validation.issues).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'INCOMPLETE_COMPONENT_KNOWLEDGE' })]))
  }
  finally {
    await model?.close()
    await projects.close()
    rmSync(target, { recursive: true, force: true })
    rmSync(data, { recursive: true, force: true })
    if (createdWork)
      removeEmptyDirectory(work)
  }
}, 30_000)
