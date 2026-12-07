import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ComponentKnowledge, validateManifest } from '../index'

const workspace = resolve(import.meta.dirname, '../../..')
const knowledge = new ComponentKnowledge({ root: workspace })
let project: string

describe('authored dynamic slot contracts', () => {
  beforeAll(() => {
    project = mkdtempSync(join(workspace, 'dynamic-slots-test-'))
    mkdirSync(join(project, 'node_modules'))
    symlinkSync(resolve(import.meta.dirname, '../node_modules/vue'), join(project, 'node_modules/vue'), 'dir')
    const files = {
      'package.json': JSON.stringify({ name: '@fixture/dynamic-slots', exports: './index.ts', dependencies: { vue: '^3.5.0' } }),
      'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, module: 'ESNext', moduleResolution: 'Bundler', target: 'ESNext' } }),
      'index.ts': `export { default as Imported } from './Imported.vue'
export { default as Mapped } from './Mapped.vue'
export { default as Generic } from './Generic.vue'
export { default as UnknownScope } from './UnknownScope.vue'
export { default as Plain } from './Plain.vue'
export { default as TemplateSlots } from './TemplateSlots.vue'
export { default as Named } from './Named.vue'
export { OptionsRecord } from './OptionsRecord'
export { OptionsNamed } from './OptionsNamed'
`,
      'model.ts': `export interface Row { id: string }
export interface RowScope { row: Row; column: { id: string } }
export interface EmptyScope { items: Row[] }
export interface DeclaredSlots {
  empty?: (scope: EmptyScope) => unknown
  [name: string]: ((scope: RowScope) => unknown) | ((scope: EmptyScope) => unknown) | undefined
}
export interface GenericSlots<T extends Row> {
  [name: string]: ((scope: { item: T }) => unknown) | undefined
}
`,
      'Imported.vue': `<script setup lang="ts">
import type { DeclaredSlots } from './model'
defineSlots<DeclaredSlots>()
</script>
<template><div /></template>`,
      'Mapped.vue': `<script setup lang="ts">
import type { RowScope } from './model'
defineSlots<Record<string, (scope: RowScope) => unknown>>()
</script>
<template><div /></template>`,
      'Generic.vue': `<script setup lang="ts" generic="T extends Row = Row">
import type { GenericSlots, Row } from './model'
defineSlots<GenericSlots<T>>()
</script>
<template><div /></template>`,
      'UnknownScope.vue': `<script setup lang="ts">
defineSlots<Record<string, unknown>>()
</script>
<template><div /></template>`,
      'Plain.vue': '<template><div /></template>',
      'TemplateSlots.vue': '<template><slot /><slot name="footer" /></template>',
      'Named.vue': `<script setup lang="ts">
import type { RowScope } from './model'
defineSlots<{ default?: (scope: RowScope) => unknown }>()
</script>
<template><div /></template>`,
      'OptionsRecord.ts': `import type { SlotsType } from 'vue'
import type { RowScope } from './model'
import { defineComponent } from 'vue'
export const OptionsRecord = defineComponent({
  slots: Object as SlotsType<Record<string, (scope: RowScope) => unknown>>,
  setup() { return () => null },
})
`,
      'OptionsNamed.ts': `import type { SlotsType } from 'vue'
import type { RowScope } from './model'
import { defineComponent } from 'vue'
export const OptionsNamed = defineComponent({
  slots: Object as SlotsType<{ default?: (scope: RowScope) => unknown }>,
  setup() { return () => null },
})
`,
    }
    for (const [name, content] of Object.entries(files))
      writeFileSync(join(project, name), content)
    knowledge.scanProject(project)
  }, 30_000)

  afterAll(() => {
    if (project)
      rmSync(project, { recursive: true, force: true })
  })

  it('preserves both authored scope alternatives and exact index evidence instead of the framework any signature', () => {
    const { component } = knowledge.getComponent('Imported', project)
    const slot = component.slots.find(slot => slot.dynamic)!
    expect(slot).toMatchObject({ name: '[string]', origin: 'inherited', type: { shape: { kind: 'union' } } })
    expect(slot.type.references.map(ref => ref.name).sort()).toEqual(['EmptyScope', 'RowScope'])
    expect(slot.parameters).toHaveLength(1)
    expect(slot.parameters[0]).toMatchObject({ name: 'scope', rest: false, type: slot.type })
    expect(slot.type.shape.members?.map(type => type.kind)).not.toContain('any')
    const source = slot.source[0]
    expect(source.path).toBe('model.ts')
    expect(readFileSync(join(project, source.path), 'utf8').slice(source.start.offset, source.end.offset)).toBe('[name: string]: ((scope: RowScope) => unknown) | ((scope: EmptyScope) => unknown) | undefined')
    expect(component.slots.find(slot => slot.name === 'empty')).toMatchObject({ dynamic: false, type: { references: expect.arrayContaining([expect.objectContaining({ name: 'EmptyScope' })]) } })
    expect(validateManifest(knowledge.getManifest(project, 'Imported')).components[0].slots).toEqual(component.slots)
  })

  it('uses the authored macro as evidence for mapped slots and retains generic scope parameters', () => {
    const mapped = knowledge.getComponent('Mapped', project).component.slots.find(slot => slot.dynamic)!
    expect(mapped).toMatchObject({ type: { shape: { kind: 'reference', text: 'RowScope' } }, parameters: [{ name: 'scope', rest: false }] })
    const source = mapped.source[0]
    expect(source.path).toBe('Mapped.vue')
    expect(readFileSync(join(project, source.path), 'utf8').slice(source.start.offset, source.end.offset)).toBe('defineSlots<Record<string, (scope: RowScope) => unknown>>()')
    const generic = knowledge.getComponent('Generic', project).component
    expect(generic.typeParameters[0].name).toBe('T')
    expect(generic.slots.find(slot => slot.dynamic)?.type.shape.fields).toContainEqual({ name: 'item', optional: false, type: { kind: 'parameter', text: 'T' } })
    expect(generic.extraction.missing).not.toContain('slots')
  })

  it('keeps a proven dynamic slot with an unknown scope explicitly incomplete', () => {
    const component = knowledge.getComponent('UnknownScope', project).component
    expect(component.slots.find(slot => slot.dynamic)).toMatchObject({ name: '[string]', parameters: [], type: { shape: { kind: 'unknown' } } })
    expect(component.extraction).toMatchObject({ status: 'partial', missing: expect.arrayContaining(['slots']) })
    expect(knowledge.getDiagnostics(project, 'UnknownScope').items).toContainEqual(expect.objectContaining({ code: 'SLOT_SCOPE_INCOMPLETE' }))
  })

  it('reports an unmapped synthetic index instead of silently dropping it or inventing source evidence', () => {
    const component = knowledge.getComponent('OptionsRecord', project).component
    expect(component.slots.some(slot => slot.dynamic)).toBe(false)
    expect(component.extraction).toMatchObject({ status: 'partial', missing: expect.arrayContaining(['slots']) })
    expect(knowledge.getDiagnostics(project, 'OptionsRecord').items).toContainEqual(expect.objectContaining({ code: 'SLOT_SCOPE_INCOMPLETE' }))
  })

  it('does not mistake the framework index for an authored dynamic slot on ordinary or named-slot components', () => {
    for (const name of ['Plain', 'TemplateSlots', 'Named', 'OptionsNamed']) {
      const component = knowledge.getComponent(name, project).component
      expect(component.slots.some(slot => slot.dynamic)).toBe(false)
      expect(component.extraction.missing).not.toContain('slots')
      expect(knowledge.getDiagnostics(project, name).items.some(item => item.code === 'SLOT_SCOPE_INCOMPLETE')).toBe(false)
    }
    expect(knowledge.getComponent('TemplateSlots', project).component.slots.map(slot => slot.name).sort()).toEqual(['default', 'footer'])
    expect(knowledge.getComponent('OptionsNamed', project).component.slots.map(slot => slot.name)).toEqual(['default'])
  })
})
