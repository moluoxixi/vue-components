import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ComponentKnowledge } from '../index'

const workspace = resolve(import.meta.dirname, '../../..')
const leaf = `<script setup lang="ts">
import type { Choice } from './model'
const props = defineProps<{ width?: number, own?: string, internalRef: string }>()
defineEmits<{ select: [choice: Choice], handled: [value: number] }>()
</script><template><div>{{ props.width }}</div></template>`
const slotHost = `<script setup lang="ts">
const props = defineProps<{ hostValue?: string }>()
defineSlots<{ default?: (scope: { attrs: Record<string, unknown> }) => any }>()
</script><template><slot :attrs="{}" /></template>`

function wrapper(script: string, template = '<Leaf v-bind="attrs" internal-ref="local" />') {
  return `<script setup lang="ts">import Leaf from './Leaf.vue'; ${script}</script><template>${template}</template>`
}

function project(files: Record<string, string>, run: (root: string, service: ComponentKnowledge) => void) {
  const root = mkdtempSync(join(workspace, 'attrs-aliases-test-'))
  const cache = mkdtempSync(join(workspace, 'attrs-aliases-cache-'))
  try {
    const sourceFiles = {
      'package.json': JSON.stringify({ name: '@fixture/attrs-aliases', dependencies: { 'vue': '^3.5.0', '@fixture/remote': '1.2.3' }, exports: { '.': { source: './index.ts' } } }),
      'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, target: 'ESNext', module: 'ESNext', moduleResolution: 'Bundler', skipLibCheck: true } }),
      'index.ts': ['Leaf.vue', ...Object.keys(files).filter(name => name.endsWith('.vue'))].map(name => `export { default as ${name.slice(0, -4)} } from './${name}'`).join('\n'),
      'model.ts': 'export interface Choice { id: string }',
      'Leaf.vue': leaf,
      'node_modules/@fixture/remote/package.json': JSON.stringify({ name: '@fixture/remote', version: '1.2.3', types: 'index.d.ts' }),
      'node_modules/@fixture/remote/index.d.ts': 'import type { DefineComponent } from \'vue\'; export declare const RemoteLeaf: DefineComponent<{ placeholder?: string }>',
      ...files,
    }
    for (const [name, text] of Object.entries(sourceFiles)) {
      mkdirSync(dirname(join(root, name)), { recursive: true })
      writeFileSync(join(root, name), text)
    }
    symlinkSync(resolve(import.meta.dirname, '../node_modules/vue'), join(root, 'node_modules/vue'), 'dir')
    const service = new ComponentKnowledge({ root: workspace, cacheDirectory: cache })
    service.scanProject(root)
    expect(service.getDiagnostics(root).items.filter(item => ['VUE_TYPES_UNAVAILABLE', 'COMPONENT_ANALYSIS_FAILED'].includes(item.code))).toEqual([])
    run(root, service)
  }
  finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(cache, { recursive: true, force: true })
  }
}

describe('proven Vue attrs aliases and external boundaries', () => {
  it('projects renamed imports, namespace calls and stable const aliases using existing Vue contracts', () => {
    project({
      'Renamed.vue': wrapper(`import { useAttrs as readAttrs } from 'vue'; const original = readAttrs(); const attrs = (original); const props = defineProps<{ own?: string }>(); defineEmits<{ handled: [value: string] }>()`),
      'Namespaced.vue': wrapper(`import * as Vue from 'vue'; const attrs = Vue.useAttrs()`),
      'Overridden.vue': wrapper(`import { useAttrs } from 'vue'; const attrs = useAttrs()`, '<Leaf v-bind="attrs" :width="640" internal-ref="local" />'),
    }, (root, service) => {
      for (const name of ['Renamed', 'Namespaced']) {
        const component = service.getComponent(name, root).component
        expect(component.props.find(prop => prop.name === 'width')).toMatchObject({ origin: 'forwarded', required: false })
        expect(component.props.find(prop => prop.name === 'internalRef')).toMatchObject({ origin: 'forwarded', required: false, default: null })
        expect(component.events.find(event => event.name === 'select')).toMatchObject({ origin: 'forwarded', signatures: [[{ type: { references: expect.arrayContaining([expect.objectContaining({ name: 'Choice' })]) } }]] })
        const sources = component.props.find(prop => prop.name === 'width')!.source.filter(source => source.path === `${name}.vue`).map(source => readFileSync(join(root, source.path), 'utf8').slice(source.start.offset, source.end.offset))
        expect(sources.join('\n')).toContain(name === 'Renamed' ? 'useAttrs as readAttrs' : '* as Vue')
        expect(sources.join('\n')).toContain(name === 'Renamed' ? 'attrs = (original)' : 'attrs = Vue.useAttrs()')
        expect(service.getDiagnostics(root, name).items.filter(item => item.code.startsWith('ATTRS_FORWARDING_'))).toEqual([expect.objectContaining({ code: 'ATTRS_FORWARDING_DEFAULT_UNCONFIRMED' })])
      }
      const renamed = service.getComponent('Renamed', root).component
      expect(renamed.props.filter(prop => prop.name === 'own')).toEqual([expect.objectContaining({ origin: 'direct' })])
      expect(renamed.events.filter(event => event.name === 'handled')).toEqual([expect.objectContaining({ origin: 'direct' })])
      expect(service.getComponent('Overridden', root).component.props.find(prop => prop.name === 'width')).toMatchObject({ origin: 'forwarded', required: false, default: null })

      const before = readFileSync(join(root, 'Renamed.vue'), 'utf8')
      writeFileSync(join(root, 'Renamed.vue'), before.replace('const attrs = (original)', 'let attrs = (original)'))
      service.refreshProject(root)
      expect(service.getComponent('Renamed', root).component.props.some(prop => prop.origin === 'forwarded')).toBe(false)
      expect(service.getDiagnostics(root, 'Renamed').items).toContainEqual(expect.objectContaining({ code: 'ATTRS_FORWARDING_UNRESOLVED_ALIAS' }))
      writeFileSync(join(root, 'Renamed.vue'), before)
      service.refreshProject(root)
      expect(service.getComponent('Renamed', root).component.props.filter(prop => prop.name === 'width')).toHaveLength(1)
    })
  }, 30_000)

  it('keeps mutable or written aliases unresolved and ignores writes in separate lexical scopes', () => {
    project({
      'Mutable.vue': wrapper(`import { useAttrs } from 'vue'; let attrs = useAttrs()`),
      'Reassigned.vue': wrapper(`import { useAttrs } from 'vue'; let attrs = useAttrs(); attrs = { width: 640 }`),
      'ClosureWrite.vue': wrapper(`import { useAttrs } from 'vue'; const attrs = useAttrs(); function overwrite() { attrs.width = 640 }`),
      'AliasWrite.vue': wrapper(`import { useAttrs } from 'vue'; const attrs = useAttrs(); const alias = attrs; alias.width = 640`),
      'ShadowedWrite.vue': wrapper(`import { useAttrs } from 'vue'; const attrs = useAttrs(); function overwrite(attrs: Record<string, unknown>) { attrs.width = 640 }; function block() { const attrs = { width: 1 }; attrs.width = 2 }`),
      'FakeFunction.vue': wrapper('function useAttrs() { return { width: 640 } }; const attrs = useAttrs()'),
      'FakeImport.vue': wrapper('import { useAttrs } from \'./fake\'; const attrs = useAttrs()'),
      'fake.ts': 'export function useAttrs() { return { width: 640 } }',
    }, (root, service) => {
      for (const name of ['Mutable', 'Reassigned', 'ClosureWrite', 'AliasWrite']) {
        const component = service.getComponent(name, root).component
        expect(component.props.some(prop => prop.origin === 'forwarded')).toBe(false)
        expect(component.extraction).toMatchObject({ status: 'partial', missing: expect.arrayContaining(['props', 'events']) })
        expect(service.getDiagnostics(root, name).items).toContainEqual(expect.objectContaining({ code: 'ATTRS_FORWARDING_UNRESOLVED_ALIAS', source: expect.objectContaining({ path: `${name}.vue` }) }))
      }
      expect(service.getComponent('ShadowedWrite', root).component.props.find(prop => prop.name === 'width')).toMatchObject({ origin: 'forwarded' })
      for (const name of ['FakeFunction', 'FakeImport']) {
        expect(service.getComponent(name, root).component.props.some(prop => prop.origin === 'forwarded')).toBe(false)
        expect(service.getDiagnostics(root, name).items.filter(item => item.code.startsWith('ATTRS_FORWARDING_'))).toEqual([])
        expect(service.getComponent(name, root).component.extraction.missing).not.toContain('props')
      }
    })
  }, 30_000)

  it('honors template loop and slot scope without treating same-element slot bindings as input shadows', () => {
    project({
      'SlotHost.vue': slotHost,
      'LoopShadow.vue': wrapper(`import { useAttrs } from 'vue'; const attrs = useAttrs(); const props = defineProps<{ rows: Record<string, unknown>[] }>()`, '<template v-for="attrs in props.rows"><Leaf v-bind="attrs" /></template>'),
      'SlotShadow.vue': wrapper(`import { useAttrs } from 'vue'; import SlotHost from './SlotHost.vue'; const attrs = useAttrs()`, '<SlotHost #default="{ attrs }"><Leaf v-bind="attrs" /></SlotHost>'),
      'SameElement.vue': wrapper(`import { useAttrs } from 'vue'; import SlotHost from './SlotHost.vue'; const attrs = useAttrs()`, '<SlotHost v-bind="attrs" #default="{ attrs }"><Leaf v-bind="attrs" /></SlotHost>'),
      'EmptySlot.vue': wrapper(`import { useAttrs } from 'vue'; import SlotHost from './SlotHost.vue'; const attrs = useAttrs()`, '<SlotHost #default="{}"><Leaf v-bind="attrs" internal-ref="local" /></SlotHost>'),
      'MagicShadow.vue': wrapper('const $attrs = { width: 640 }', '<Leaf v-bind="$attrs" />'),
      'TargetShadow.vue': wrapper(`import { useAttrs } from 'vue'; const attrs = useAttrs(); const props = defineProps<{ rows: { Leaf: unknown }[] }>()`, '<template v-for="{ Leaf } in props.rows"><leaf v-bind="attrs" /></template>'),
    }, (root, service) => {
      for (const name of ['LoopShadow', 'SlotShadow', 'MagicShadow']) {
        expect(service.getComponent(name, root).component.props.some(prop => prop.origin === 'forwarded')).toBe(false)
        expect(service.getDiagnostics(root, name).items.filter(item => item.code.startsWith('ATTRS_FORWARDING_'))).toEqual([])
      }
      const same = service.getComponent('SameElement', root).component
      expect(same.props.find(prop => prop.name === 'hostValue')).toMatchObject({ origin: 'forwarded' })
      expect(same.props.some(prop => prop.name === 'width')).toBe(false)
      expect(same.dependencies.filter(item => item.kind === 'forwards-attrs')).toHaveLength(1)
      expect(service.getComponent('EmptySlot', root).component.props.find(prop => prop.name === 'width')).toMatchObject({ origin: 'forwarded' })
      expect(service.getDiagnostics(root, 'EmptySlot').items.filter(item => item.code.startsWith('ATTRS_FORWARDING_'))).toEqual([expect.objectContaining({ code: 'ATTRS_FORWARDING_FALLTHROUGH_UNRESOLVED' })])
      expect(service.getComponent('TargetShadow', root).component.props.some(prop => prop.origin === 'forwarded')).toBe(false)
      expect(service.getDiagnostics(root, 'TargetShadow').items).toContainEqual(expect.objectContaining({ code: 'ATTRS_FORWARDING_TARGET_UNRESOLVED' }))
    })
  }, 30_000)

  it('records external package evidence and missing domains without inventing external input contracts', () => {
    project({
      'ExternalAlias.vue': `<script setup lang="ts">import { useAttrs as readAttrs } from 'vue'; import { RemoteLeaf } from '@fixture/remote'; const props = defineProps<{ own?: string }>(); const attrs = readAttrs()</script><template><RemoteLeaf v-bind="attrs" /></template>`,
      'ExternalRaw.vue': `<script setup lang="ts">import { RemoteLeaf } from '@fixture/remote'</script><template><RemoteLeaf v-bind="$attrs" /></template>`,
      'Through.vue': `<script setup lang="ts">import ExternalAlias from './ExternalAlias.vue'</script><template><ExternalAlias v-bind="$attrs" /></template>`,
      'Multiple.vue': wrapper(`import { useAttrs } from 'vue'; import { RemoteLeaf } from '@fixture/remote'; const attrs = useAttrs()`, '<Leaf v-bind="attrs" internal-ref="local" /><RemoteLeaf v-bind="attrs" />'),
      'Dynamic.vue': wrapper(`import { useAttrs } from 'vue'; const attrs = useAttrs(); const props = defineProps<{ keyName: string }>()`, '<Leaf v-bind="attrs" :[props.keyName]="640" internal-ref="local" />'),
    }, (root, service) => {
      for (const name of ['ExternalAlias', 'ExternalRaw']) {
        const component = service.getComponent(name, root).component
        expect(component.extraction).toMatchObject({ status: 'partial', missing: expect.arrayContaining(['props', 'events']) })
        expect(component.props.some(prop => prop.name === 'placeholder')).toBe(false)
        const diagnostic = service.getDiagnostics(root, name).items.find(item => item.code === 'ATTRS_FORWARDING_EXTERNAL_TARGET')!
        expect(diagnostic.message).toContain('@fixture/remote@1.2.3')
        expect(diagnostic.message).toContain('RemoteLeaf')
        expect(diagnostic.source?.path).toBe(`${name}.vue`)
        expect(readFileSync(join(root, diagnostic.source!.path), 'utf8').slice(diagnostic.source!.start.offset, diagnostic.source!.end.offset)).toBe(`v-bind="${name === 'ExternalRaw' ? '$attrs' : 'attrs'}"`)
      }
      const through = service.getComponent('Through', root).component
      expect(through.props.find(prop => prop.name === 'own')).toMatchObject({ origin: 'forwarded' })
      expect(through.props.some(prop => prop.name === 'placeholder')).toBe(false)
      expect(through.extraction.missing).toEqual(expect.arrayContaining(['props', 'events']))
      expect(service.getDiagnostics(root, 'Through').items).toContainEqual(expect.objectContaining({ code: 'ATTRS_FORWARDING_TARGET_PARTIAL' }))
      for (const name of ['Multiple', 'Dynamic'])
        expect(service.getComponent(name, root).component.props.some(prop => prop.origin === 'forwarded')).toBe(false)
      expect(service.getDiagnostics(root, 'Multiple').items).toContainEqual(expect.objectContaining({ code: 'ATTRS_FORWARDING_AMBIGUOUS' }))
      expect(service.getDiagnostics(root, 'Dynamic').items).toContainEqual(expect.objectContaining({ code: 'ATTRS_FORWARDING_DYNAMIC_BINDING' }))
    })
  }, 30_000)
})
