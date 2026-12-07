import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ComponentKnowledge, validateManifest } from '../index'

const workspace = resolve(import.meta.dirname, '../../..')
const knowledge = new ComponentKnowledge({ root: workspace })
let project: string

describe('authored type references', () => {
  beforeAll(() => {
    project = mkdtempSync(join(workspace, 'type-references-test-'))
    mkdirSync(join(project, 'node_modules'))
    symlinkSync(resolve(import.meta.dirname, '../node_modules/vue'), join(project, 'node_modules/vue'), 'dir')
    writeFileSync(join(project, 'package.json'), JSON.stringify({
      name: '@fixture/type-references',
      exports: './index.ts',
      dependencies: { vue: '^3.5.0' },
    }))
    writeFileSync(join(project, 'tsconfig.json'), JSON.stringify({
      compilerOptions: { strict: true, moduleResolution: 'Bundler', module: 'ESNext', target: 'ESNext' },
      include: ['./**/*.ts', './**/*.vue'],
    }))
    writeFileSync(join(project, 'index.ts'), 'export { default as ContractConsumer } from "./ContractConsumer.vue"')
    writeFileSync(join(project, 'ContractConsumer.vue'), `<script setup lang="ts">
import type { Props } from './model'
const props = defineProps<Props>()
</script>
<template><div>{{ Object.keys(props.contracts).length }}</div></template>
`)
    writeFileSync(join(project, 'model.ts'), `
export interface HiddenInput { id: string }
export interface HiddenResult { retry?: Callable }
export interface Callable { <T extends HiddenInput>(input: T): HiddenResult }
export interface Constructor { new (input: HiddenInput): HiddenResult }
export interface Dictionary { [key: string]: Callable | Constructor }
export interface MethodInput { label: string }
export interface MethodResult { size: number }
export interface Methods { run<T extends MethodInput>(input: T): MethodResult }
export interface BeyondLimit { value: string }
export interface Props {
  contracts: Dictionary
  methods: Methods
  large: { ${Array.from({ length: 40 }, (_, index) => `field${index}: string`).join('; ')}; tail: BeyondLimit }
}
`)
    knowledge.scanProject(project)
  }, 30_000)

  afterAll(() => {
    if (project)
      rmSync(project, { recursive: true, force: true })
  })

  it('keeps index, call and construct signature references in the queried definition closure', () => {
    const { type, referencedTypes } = knowledge.getTypeDefinition('Dictionary', project, 'ContractConsumer')
    expect(type.fields).toEqual([])
    expect(type.references.map(reference => reference.id)).toEqual(['model.ts#Callable', 'model.ts#Constructor'])
    expect(referencedTypes.map(definition => definition.name).sort()).toEqual([
      'Callable',
      'Constructor',
      'HiddenInput',
      'HiddenResult',
    ])
    expect(knowledge.getTypeDefinition('Callable', project).type.references.map(reference => reference.id)).toEqual([
      'model.ts#HiddenInput',
      'model.ts#HiddenResult',
    ])
    expect(knowledge.getTypeDefinition('Constructor', project).type.references.map(reference => reference.id)).toEqual([
      'model.ts#HiddenInput',
      'model.ts#HiddenResult',
    ])
    const { component } = knowledge.getComponent('ContractConsumer', project)
    expect(component.events).toEqual([])
    expect(component.slots).toEqual([])
    expect(component.types).toEqual(expect.arrayContaining([
      'model.ts#Callable',
      'model.ts#Constructor',
      'model.ts#HiddenInput',
      'model.ts#HiddenResult',
    ]))
  })

  it('retains method parameter constraints and return types without duplicating cyclic definitions', () => {
    const method = knowledge.getTypeDefinition('Methods', project)
    expect(method.type.references.map(reference => reference.id)).toEqual(['model.ts#MethodInput', 'model.ts#MethodResult'])
    expect(method.referencedTypes.map(definition => definition.name).sort()).toEqual(['MethodInput', 'MethodResult'])

    const callback = knowledge.getTypeDefinition('Callable', project)
    expect(callback.referencedTypes.map(definition => definition.id).sort()).toEqual(['model.ts#HiddenInput', 'model.ts#HiddenResult'])
    expect(knowledge.getTypeDefinition('HiddenResult', project).type.references).toContainEqual(expect.objectContaining({
      id: 'model.ts#Callable',
    }))
    expect(callback.referencedBy.types).toEqual(expect.arrayContaining(['model.ts#Dictionary', 'model.ts#HiddenResult']))
    const manifest = knowledge.getManifest(project, 'ContractConsumer')
    expect(new Set(manifest.types.map(type => type.id)).size).toBe(manifest.types.length)
    expect(validateManifest(JSON.parse(knowledge.exportManifest(project, 'ContractConsumer').json))).toEqual(manifest)
    for (const type of manifest.types) {
      const text = readFileSync(join(project, type.source.path), 'utf8')
      expect(text.slice(type.source.start.offset, type.source.end.offset)).toBe(type.raw)
    }
  })

  it('preserves declaration references beyond the inline field limit while retaining its diagnostic', () => {
    const { component } = knowledge.getComponent('ContractConsumer', project)
    const large = component.props.find(prop => prop.name === 'large')!
    expect(large.type.shape.kind).toBe('object')
    expect(large.type.shape.fields).toHaveLength(40)
    expect(large.type.shape.fields?.some(field => field.name === 'tail')).toBe(false)
    expect(large.type.references).toContainEqual(expect.objectContaining({ id: 'model.ts#BeyondLimit' }))
    expect(knowledge.getTypeDefinition('Props', project).referencedTypes).toContainEqual(expect.objectContaining({ name: 'BeyondLimit' }))
    expect(component.extraction).toMatchObject({ status: 'partial', missing: expect.arrayContaining(['types']) })
    expect(knowledge.getDiagnostics(project, 'ContractConsumer').items).toContainEqual(expect.objectContaining({ code: 'TYPE_STRUCTURE_LIMIT' }))
  })
})
