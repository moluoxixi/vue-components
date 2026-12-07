import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { describe, expect, it } from 'vitest'
import { mergeProps } from 'vue'
import { ComponentKnowledge, validateManifest } from '../index'

const workspace = resolve(import.meta.dirname, '../../..')

const leaf = `<script setup lang="ts">
import type { Choice, Column, SecretScope } from './model'
const props = withDefaults(defineProps<{
  columns: Column[]
  width?: number
  internalRef: string
  own?: string
  blocked?: number
  modelValue?: string
}>(), { width: 320, own: 'child' })
defineEmits<{
  select: [choice: Choice]
  privateEvent: [value: number]
  handled: [value: number]
  'update:modelValue': [value: string]
}>()
defineSlots<{ default?: (scope: SecretScope) => any }>()
defineExpose({ reset: () => undefined })
</script>
<template><div>{{ props.width }}</div></template>
`

const parent = `<script setup lang="ts">
import Leaf from './Leaf.vue'
defineOptions({ inheritAttrs: false })
const props = withDefaults(defineProps<{ own?: string }>(), { own: 'parent' })
const emit = defineEmits<{ handled: [value: string] }>()
</script>
<template>
  <Leaf v-bind="$attrs" internal-ref="local" :blocked="7" model-value="local"
    @private-event="() => undefined" @update:model-value="() => undefined" />
</template>
`

async function project(files: Record<string, string>, run: (root: string, service: ComponentKnowledge, cache: string) => void | Promise<void>) {
  const work = join(workspace, 'tmp-analysis-tests')
  const existed = readdirSync(workspace).includes('tmp-analysis-tests')
  mkdirSync(work, { recursive: true })
  const root = mkdtempSync(join(work, 'attrs-forwarding-'))
  const cache = mkdtempSync(join(work, 'attrs-forwarding-cache-'))
  const entries = Object.keys(files).filter(name => name.endsWith('.vue')).map(name => `export { default as ${name.slice(0, -4)} } from './${name}'`).join('\n')
  try {
    const sourceFiles = {
      'package.json': JSON.stringify({ name: '@fixture/forwarding', dependencies: { vue: '^3.5.0' }, exports: { '.': { source: './index.ts' } } }),
      'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, target: 'ESNext', module: 'ESNext', moduleResolution: 'Bundler', skipLibCheck: true } }),
      'index.ts': entries,
      'model.ts': 'export interface Column { key: string }\nexport interface Choice { id: string }\nexport interface SecretScope { privateOnly: boolean }',
      ...files,
    }
    for (const [name, content] of Object.entries(sourceFiles))
      writeFileSync(join(root, name), content)
    mkdirSync(join(root, 'node_modules'))
    symlinkSync(resolve(import.meta.dirname, '../node_modules/vue'), join(root, 'node_modules/vue'), 'dir')
    const service = new ComponentKnowledge({ root: workspace, cacheDirectory: cache })
    service.scanProject(root)
    await run(root, service, cache)
  }
  finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(cache, { recursive: true, force: true })
    if (!existed && !readdirSync(work).length)
      rmdirSync(work)
  }
}

describe('local $attrs contract projection', () => {
  it('keeps proven forwarded inputs, event payloads and evidence without leaking wrapper implementation inputs', () => {
    return project({ 'Leaf.vue': leaf, 'Parent.vue': parent }, (root, service) => {
      const { component, types } = service.getComponent('Parent', root)
      const columns = component.props.find(prop => prop.name === 'columns')!
      expect(columns).toMatchObject({ required: true, origin: 'forwarded', type: { references: expect.arrayContaining([expect.objectContaining({ name: 'Column' })]) } })
      expect(columns.source.map(source => source.path)).toEqual(expect.arrayContaining(['Leaf.vue', 'Parent.vue']))
      expect(component.props.find(prop => prop.name === 'width')).toMatchObject({ required: false, default: '320', origin: 'forwarded' })
      expect(component.props.find(prop => prop.name === 'own')).toMatchObject({ default: '\'parent\'', origin: 'direct' })
      expect(component.props.map(prop => prop.name)).not.toEqual(expect.arrayContaining(['internalRef']))
      expect(component.props.map(prop => prop.name)).not.toEqual(expect.arrayContaining(['blocked']))
      expect(component.props.map(prop => prop.name)).not.toEqual(expect.arrayContaining(['modelValue']))
      expect(component.events.find(event => event.name === 'select')).toMatchObject({
        origin: 'forwarded',
        signatures: [[{ name: 'choice', type: { references: expect.arrayContaining([expect.objectContaining({ name: 'Choice' })]) } }]],
      })
      expect(component.events.find(event => event.name === 'handled')).toMatchObject({ origin: 'direct', signatures: [[{ type: { shape: { text: 'string' } } }]] })
      expect(component.events.filter(event => ['privateEvent', 'update:modelValue'].includes(event.name))).toEqual([
        expect.objectContaining({ name: 'privateEvent', origin: 'forwarded' }),
        expect.objectContaining({ name: 'update:modelValue', origin: 'forwarded' }),
      ])
      const calls: string[] = []
      const merged = mergeProps({ onPrivateEvent: () => calls.push('caller') }, { onPrivateEvent: () => calls.push('wrapper') })
      for (const handler of merged.onPrivateEvent as (() => void)[])
        handler()
      expect(calls).toEqual(['caller', 'wrapper'])
      expect(component.slots).toEqual([])
      expect(component.exposed).toEqual([])
      expect(types.map(type => type.name)).toEqual(expect.arrayContaining(['Column', 'Choice']))
      expect(types.map(type => type.name)).not.toContain('SecretScope')
      expect(validateManifest(service.getManifest(root, 'Parent')).components[0].props).toEqual(component.props)
    })
  }, 30_000)

  // V8 coverage can push the five-scan sequence beyond 30 seconds on CI runners.
  it('rebuilds the projection from native analysis after cache reuse, child changes and removal of the forwarding path', () => {
    return project({
      'Leaf.vue': leaf,
      'Parent.vue': parent,
      'Grand.vue': `<script setup lang="ts">import Parent from './Parent.vue'</script><template><Parent v-bind="$attrs" /></template>`,
      'Other.vue': '<template><span>other</span></template>',
    }, async (root, service, cache) => {
      // Five real Vue/TypeScript scans need event-loop turns for Vitest worker updates.
      await setImmediate()
      writeFileSync(join(root, 'Other.vue'), '<template><p>other</p></template>')
      expect(service.refreshProject(root).changes).toMatchObject({ parsed: 1, reused: 3 })
      let component = service.getComponent('Parent', root).component
      expect(component.props.filter(prop => prop.name === 'columns')).toHaveLength(1)
      expect(component.events.filter(event => event.name === 'select')).toHaveLength(1)
      const restored = new ComponentKnowledge({ root: workspace, cacheDirectory: cache })
      expect(restored.getComponent('Parent', root).component).toEqual(component)
      expect(restored.getComponent('Grand', root).component.props.find(prop => prop.name === 'columns')).toMatchObject({ origin: 'forwarded' })

      await setImmediate()
      writeFileSync(join(root, 'Leaf.vue'), leaf.replace('<div>', '<section>').replace('</div>', '</section>'))
      expect(restored.refreshProject(root).changes).toMatchObject({ parsed: 3, reused: 1 })
      expect(restored.getComponent('Grand', root).component.props.filter(prop => prop.name === 'columns')).toHaveLength(1)

      await setImmediate()
      writeFileSync(join(root, 'Leaf.vue'), leaf.replace('width?: number', 'width?: string').replace('width: 320', 'width: \'wide\''))
      restored.refreshProject(root)
      expect(restored.getComponent('Parent', root).component.props.find(prop => prop.name === 'width')).toMatchObject({ default: '\'wide\'', type: { shape: { text: 'string | undefined' } } })

      await setImmediate()
      writeFileSync(join(root, 'Parent.vue'), parent.replace('v-bind="$attrs"', ''))
      expect(restored.refreshProject(root).changes).toMatchObject({ parsed: 2, reused: 2 })
      component = restored.getComponent('Parent', root).component
      expect(component.props.some(prop => prop.origin === 'forwarded')).toBe(false)
      expect(component.events.some(event => event.origin === 'forwarded')).toBe(false)
      expect(component.types.some(id => id.endsWith('#Column') || id.endsWith('#Choice'))).toBe(false)
      expect(restored.getComponent('Grand', root).component.props.some(prop => prop.name === 'columns')).toBe(false)
      expect(restored.getComponent('Grand', root).component.types.some(id => id.endsWith('#Column'))).toBe(false)
      expect(restored.getDiagnostics(root, 'Parent').items.some(item => item.code.startsWith('ATTRS_FORWARDING_'))).toBe(false)
      expect(readFileSync(join(root, 'Parent.vue'), 'utf8')).not.toContain('v-bind="$attrs"')
    })
  }, 60_000)

  it('keeps conditional required inputs and ambiguous bindings explicit instead of asserting a complete contract', () => {
    return project({
      'Leaf.vue': leaf,
      'Conditional.vue': `<script setup lang="ts">import Leaf from './Leaf.vue'; const props = defineProps<{ show?: boolean }>()</script><template><section v-if="props.show"><Leaf v-bind="$attrs" internal-ref="local" /></section></template>`,
      'Multiple.vue': `<script setup lang="ts">import Leaf from './Leaf.vue'</script><template><Leaf v-bind="$attrs" internal-ref="one" /><Leaf v-bind="$attrs" internal-ref="two" /></template>`,
      'Dynamic.vue': `<script setup lang="ts">import Leaf from './Leaf.vue'; const props = defineProps<{ keyName: string }>()</script><template><Leaf v-bind="$attrs" :[props.keyName]="7" internal-ref="local" /></template>`,
      'Before.vue': `<script setup lang="ts">import Leaf from './Leaf.vue'</script><template><Leaf :width="640" v-bind="$attrs" internal-ref="local" /></template>`,
      'After.vue': `<script setup lang="ts">import Leaf from './Leaf.vue'</script><template><Leaf v-bind="$attrs" :width="640" internal-ref="local" /></template>`,
      'Consumed.vue': `<script setup lang="ts">import type { Choice } from './model'; import Leaf from './Leaf.vue'; const props = defineProps<{ onSelect?: (choice: Choice) => void }>()</script><template><Leaf v-bind="$attrs" internal-ref="local" /></template>`,
      'OnceConsumed.vue': `<script setup lang="ts">import type { Choice } from './model'; import Leaf from './Leaf.vue'; const props = defineProps<{ onSelectOnce?: (choice: Choice) => void }>()</script><template><Leaf v-bind="$attrs" internal-ref="local" /></template>`,
      'MergeLeaf.vue': `<script setup lang="ts">const props = defineProps<{ onReady?: (value: string) => void }>()</script><template><span /></template>`,
      'Merged.vue': `<script setup lang="ts">import MergeLeaf from './MergeLeaf.vue'</script><template><MergeLeaf v-bind="$attrs" :on-ready="() => undefined" /></template>`,
    }, (root, service) => {
      const conditional = service.getComponent('Conditional', root).component
      expect(conditional.props.find(prop => prop.name === 'columns')).toMatchObject({ required: false, origin: 'forwarded' })
      expect(conditional.extraction).toMatchObject({ status: 'partial', missing: expect.arrayContaining(['props']) })
      expect(service.getDiagnostics(root, 'Conditional').items).toContainEqual(expect.objectContaining({ code: 'ATTRS_FORWARDING_CONDITIONAL_REQUIRED' }))
      for (const name of ['Multiple', 'Dynamic']) {
        expect(service.getComponent(name, root).component.props.some(prop => prop.origin === 'forwarded')).toBe(false)
        expect(service.getComponent(name, root).component.extraction.status).toBe('partial')
      }
      expect(service.getDiagnostics(root, 'Multiple').items).toContainEqual(expect.objectContaining({ code: 'ATTRS_FORWARDING_AMBIGUOUS' }))
      expect(service.getDiagnostics(root, 'Dynamic').items).toContainEqual(expect.objectContaining({ code: 'ATTRS_FORWARDING_DYNAMIC_BINDING' }))
      expect(service.getComponent('Before', root).component.props.find(prop => prop.name === 'width')).toMatchObject({ default: null, required: false, origin: 'forwarded' })
      expect(service.getDiagnostics(root, 'Before').items).toContainEqual(expect.objectContaining({ code: 'ATTRS_FORWARDING_DEFAULT_UNCONFIRMED' }))
      expect(service.getComponent('After', root).component.props.find(prop => prop.name === 'width')).toMatchObject({ default: null, required: false, origin: 'forwarded' })
      expect(service.getDiagnostics(root, 'After').items).toContainEqual(expect.objectContaining({ code: 'ATTRS_FORWARDING_DEFAULT_UNCONFIRMED' }))
      expect(mergeProps({ width: 640 }, { width: 900 }).width).toBe(900)
      expect(mergeProps({ width: 900 }, { width: 640 }).width).toBe(640)
      expect(service.getComponent('Consumed', root).component.events.some(event => event.name === 'select')).toBe(false)
      expect(service.getComponent('OnceConsumed', root).component.events.find(event => event.name === 'select')).toMatchObject({ origin: 'forwarded' })
      expect(service.getComponent('Merged', root).component.props.some(prop => prop.origin === 'forwarded')).toBe(false)
      expect(service.getDiagnostics(root, 'Merged').items).toContainEqual(expect.objectContaining({ code: 'ATTRS_FORWARDING_MERGED_PROP_BINDING' }))
    })
  }, 30_000)

  it('accounts for automatic root fallthrough and keeps uncertain roots and options incomplete', () => {
    const script = `import Leaf from './Leaf.vue';`
    const root = '<Leaf v-bind="$attrs" :width="640" />'
    const component = (options = '', template = root) => `<script setup lang="ts">${script}${options}</script><template>${template}</template>`
    return project({
      'Leaf.vue': `<script setup lang="ts">const props = defineProps<{ width: number, label?: string }>()</script><template><span /></template>`,
      'Automatic.vue': component(),
      'Enabled.vue': component('defineOptions({ inheritAttrs: true })'),
      'Disabled.vue': component('defineOptions({ inheritAttrs: false })'),
      'Comment.vue': component('', `<!-- stable root -->${root}`),
      'Unknown.vue': component(`defineOptions({ inheritAttrs: Math.random() > 0.5 })`),
      'Spread.vue': component(`import { options } from './options'; defineOptions({ ...options })`),
      'ConditionalRoot.vue': component('const props = defineProps<{ show?: boolean }>()', '<Leaf v-if="props.show" v-bind="$attrs" :width="640" />'),
      'TemplateRoot.vue': component('const props = defineProps<{ show?: boolean }>()', `<template v-if="props.show">${root}</template>`),
      'MultipleRoots.vue': component('', `${root}<span />`),
      'Nested.vue': component('', `<div>${root}</div>`),
      'ConsumedWidth.vue': component('const props = defineProps<{ width?: number }>()'),
      'OptionsFalse.vue': `<script lang="ts">import { defineComponent } from 'vue'; import Leaf from './Leaf.vue'; export default defineComponent({ components: { Leaf }, inheritAttrs: false })</script><template>${root}</template>`,
      'options.ts': 'export const options = { inheritAttrs: Math.random() > 0.5 }',
    }, (directory, service) => {
      expect(service.getDiagnostics(directory).items.filter(item => ['VUE_TYPES_UNAVAILABLE', 'COMPONENT_ANALYSIS_FAILED'].includes(item.code))).toEqual([])
      for (const name of ['Automatic', 'Enabled', 'Comment']) {
        const component = service.getComponent(name, directory).component
        const width = component.props.find(prop => prop.name === 'width')!
        expect(width).toMatchObject({ origin: 'forwarded', required: false, default: null, type: { shape: { text: 'number' } } })
        expect(width.source.some(source => source.path === `${name}.vue`
          && readFileSync(join(directory, source.path), 'utf8').slice(source.start.offset, source.end.offset) === ':width="640"')).toBe(true)
        expect(service.getDiagnostics(directory, name).items).toContainEqual(expect.objectContaining({ code: 'ATTRS_FORWARDING_DEFAULT_UNCONFIRMED' }))
      }
      for (const name of ['Disabled', 'MultipleRoots', 'Nested', 'OptionsFalse']) {
        const component = service.getComponent(name, directory).component
        expect(component.props.some(prop => prop.name === 'width')).toBe(false)
        expect(component.props.find(prop => prop.name === 'label')).toMatchObject({ origin: 'forwarded' })
        expect(component.extraction.missing).not.toContain('props')
      }
      for (const name of ['Unknown', 'Spread', 'ConditionalRoot', 'TemplateRoot']) {
        expect(service.getComponent(name, directory).component.extraction.missing).toContain('props')
        expect(service.getDiagnostics(directory, name).items).toContainEqual(expect.objectContaining({ code: 'ATTRS_FORWARDING_FALLTHROUGH_UNRESOLVED' }))
      }
      expect(service.getComponent('ConsumedWidth', directory).component.props.filter(prop => prop.name === 'width')).toEqual([expect.objectContaining({ origin: 'direct' })])
      writeFileSync(join(directory, 'Automatic.vue'), component('defineOptions({ inheritAttrs: false })'))
      service.refreshProject(directory)
      expect(service.getComponent('Automatic', directory).component.props.some(prop => prop.name === 'width')).toBe(false)
      expect(service.getDiagnostics(directory, 'Automatic').items.some(item => item.code === 'ATTRS_FORWARDING_DEFAULT_UNCONFIRMED')).toBe(false)
    })
  }, 30_000)

  it('does not spread contracts around cyclic local forwarding paths', () => {
    return project({
      'First.vue': `<script setup lang="ts">import Second from './Second.vue'; const props = defineProps<{ first?: string }>()</script><template><Second v-bind="$attrs" /></template>`,
      'Second.vue': `<script setup lang="ts">import First from './First.vue'; const props = defineProps<{ second?: number }>()</script><template><First v-bind="$attrs" /></template>`,
    }, (root, service) => {
      for (const name of ['First', 'Second']) {
        expect(service.getComponent(name, root).component.props.some(prop => prop.origin === 'forwarded')).toBe(false)
        expect(service.getDiagnostics(root, name).items).toContainEqual(expect.objectContaining({ code: 'ATTRS_FORWARDING_UNRESOLVED_CHAIN' }))
      }
    })
  }, 30_000)
})
