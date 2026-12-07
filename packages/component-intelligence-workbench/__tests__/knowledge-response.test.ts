import type { ComponentRecord, Diagnostic, TypeDefinition } from '@moluoxixi/ai-doc-assistant'
import { fileURLToPath } from 'node:url'
import { ComponentKnowledge, validateManifest } from '@moluoxixi/ai-doc-assistant'
import { describe, expect, it } from 'vitest'
import { componentManifestResponse, componentPropsResponse, fitsKnowledgeResponse, typeContextResponse, typeDefinitionResponse } from '../src/server/services/knowledge-response'

const source = { path: 'props.ts', start: { offset: 0, line: 1, column: 1 }, end: { offset: 60, line: 2, column: 1 } }
const extraction: ComponentRecord['extraction'] = { status: 'partial', missing: ['types'], parser: 'vue-component-meta', parserVersion: '3.1.8', analyzedAt: '2026-12-07T00:00:00.000Z' }
const diagnostic: Diagnostic = { code: 'TYPE_STRUCTURE_LIMIT', severity: 'warning', componentId: 'Card.vue#default', message: 'An inferred type was not fully expanded.', source }
const prop: ComponentRecord['props'][number] = {
  name: 'target',
  required: false,
  default: 'undefined',
  defaultSource: source,
  source: [source],
  description: '弹层定位目标',
  origin: 'inherited',
  type: { raw: 'HTMLElement | undefined', shape: { kind: 'reference', text: 'HTMLElement | undefined' }, references: [{ name: 'HTMLElement', kind: 'external' }] },
}
const type: TypeDefinition = {
  id: 'props.ts#CardProps',
  name: 'CardProps',
  kind: 'interface',
  description: 'Card inputs',
  raw: 'export interface CardProps { target?: HTMLElement }',
  source,
  typeParameters: [],
  extends: [],
  fields: [{ name: 'target', optional: true, description: null, source, type: prop.type }],
  references: prop.type.references,
}
const props = { componentId: diagnostic.componentId!, items: [prop], types: [type], extraction, diagnostics: [diagnostic] }
const definition = { type, referencedTypes: [], referencedBy: { types: [], components: [props.componentId] } }

function expandedType() {
  const expanded = structuredClone(type)
  // Simulate a checker-expanded DOM tree without enlarging its authored declaration.
  expanded.fields[0].type.shape = { kind: 'object', text: 'HTMLElement', fields: Array.from({ length: 1800 }, (_, index) => ({ name: `domField${index}`, optional: false, type: { kind: 'function', text: '(...args: unknown[]) => HTMLElement | null' } })) }
  return expanded
}

describe('bounded knowledge responses', () => {
  it('uses the existing 96,000 UTF-16 unit boundary and leaves small results untouched', () => {
    expect(fitsKnowledgeResponse('a'.repeat(95_998))).toBe(true)
    expect(fitsKnowledgeResponse('a'.repeat(95_999))).toBe(false)
    expect(fitsKnowledgeResponse('中'.repeat(95_998))).toBe(true)
    expect(componentPropsResponse(props)).toBe(props)
    expect(typeDefinitionResponse(definition)).toBe(definition)
    expect(typeContextResponse(type)).toBe(type)
  })

  it('retains every prop and its evidence when expanded shapes exceed the boundary', () => {
    const largeProp = { ...prop, type: expandedType().fields[0].type }
    const input = { ...props, items: [largeProp, { ...prop, name: 'label', required: true, default: null }] }
    expect(fitsKnowledgeResponse(input)).toBe(false)
    const output = componentPropsResponse(input)
    expect(fitsKnowledgeResponse(output)).toBe(true)
    expect(output).toMatchObject({ componentId: input.componentId, extraction, diagnostics: [diagnostic], response: { format: 'source-summary', complete: false } })
    if (!('items' in output))
      throw new Error('Expected all prop summaries.')
    expect(output.items.map(({ type: _type, ...item }) => item)).toEqual(input.items.map(({ type: _type, ...item }) => item))
    expect(output.items.map(item => item.type.raw)).toEqual(input.items.map(item => item.type.raw))
    expect(output.items.map(item => item.type.references)).toEqual(input.items.map(item => item.type.references))
    expect(output.items[0].type).not.toHaveProperty('shape')
    expect(JSON.parse(JSON.stringify(output))).toEqual(output)
  })

  it('summarizes large declarations reached by a single prop query without losing raw declarations', () => {
    const expanded = expandedType()
    const output = componentPropsResponse({ ...props, types: [expanded] })
    expect(output).toMatchObject({ types: [{ id: type.id, raw: type.raw, references: type.references }], diagnostics: [diagnostic], response: { format: 'source-summary' } })
    expect(fitsKnowledgeResponse(output)).toBe(true)
  })

  it('retains source and reference IDs in oversized type closures and selected type context', () => {
    const expanded = expandedType()
    const linked = { ...expanded, id: 'base.ts#BaseProps', name: 'BaseProps', raw: 'export interface BaseProps { target?: HTMLElement }' }
    const input = { ...definition, type: expanded, referencedTypes: [linked] }
    const output = typeDefinitionResponse(input)
    expect(output).toMatchObject({ type: { id: expanded.id, raw: expanded.raw, source, references: expanded.references }, referencedTypes: [{ id: linked.id, raw: linked.raw, source, references: linked.references }], referencedBy: definition.referencedBy, response: { format: 'source-summary', complete: false } })
    expect(fitsKnowledgeResponse(output)).toBe(true)
    if (!('type' in output))
      throw new Error('Expected the selected type summary.')
    expect(output.type).not.toHaveProperty('fields')
    const context = typeContextResponse(expanded)
    expect(context).toMatchObject({ id: type.id, raw: type.raw, source, references: type.references, response: { format: 'source-summary' } })
    expect(fitsKnowledgeResponse(context)).toBe(true)
  })

  it('reports an unavailable summary instead of truncating a declaration that still cannot fit', () => {
    const oversized = { ...type, raw: `export type Large = ${'string | '.repeat(15_000)}never` }
    for (const output of [typeDefinitionResponse({ ...definition, type: oversized }), typeContextResponse(oversized)]) {
      expect(output).toMatchObject({ response: { format: 'unavailable', complete: false } })
      expect(fitsKnowledgeResponse(output)).toBe(true)
      expect(JSON.stringify(output)).not.toContain(oversized.raw)
      expect(JSON.parse(JSON.stringify(output))).toEqual(output)
    }
    const output = componentPropsResponse({ ...props, items: [{ ...prop, type: { ...prop.type, raw: oversized.raw } }] })
    expect(output).toMatchObject({ diagnostics: [diagnostic], extraction, response: { format: 'unavailable' } })
    expect(fitsKnowledgeResponse(output)).toBe(true)
  })
})

it('delivers bounded source summaries for the real component library without losing diagnostics', () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url))
  const project = 'packages/components'
  const knowledge = new ComponentKnowledge({ root })
  knowledge.scanProject(project)
  const manifest = knowledge.getManifest(project)
  expect(manifest.components.length).toBeGreaterThan(10)
  for (const component of manifest.components) {
    const api = knowledge.componentApi(component.id, 'props', project)
    const full = { ...api, types: api.types.map(({ id, name, source }) => ({ id, name, source })) }
    const output = componentPropsResponse(full)
    expect(fitsKnowledgeResponse(output), component.name).toBe(true)
    expect(output).not.toHaveProperty('error')
    expect(output).toMatchObject({ componentId: component.id, extraction: component.extraction, diagnostics: api.diagnostics })
    if (!('items' in output))
      throw new Error(`Missing prop summaries for ${component.name}.`)
    expect(output.items.map(({ type: _type, ...prop }) => prop)).toEqual(api.items.map(({ type: _type, ...prop }) => prop))
    if (fitsKnowledgeResponse(full))
      expect(output).toBe(full)
    else
      expect(output).toHaveProperty('response.format', 'source-summary')
    for (const prop of api.items) {
      const single = componentPropsResponse({ ...api, items: [prop], types: api.types.filter(type => prop.type.references.some(ref => ref.id === type.id)) })
      expect(fitsKnowledgeResponse(single), `${component.name}.${prop.name}`).toBe(true)
      expect(single).not.toHaveProperty('error')
      expect(single).toMatchObject({ diagnostics: api.diagnostics, extraction: api.extraction })
    }
    const scoped = knowledge.getManifest(project, component.id)
    const scopedResponse = componentManifestResponse(scoped)
    expect(fitsKnowledgeResponse(scopedResponse)).toBe(true)
    if (fitsKnowledgeResponse(scoped)) {
      expect(scopedResponse).toBe(scoped)
      expect(validateManifest(scopedResponse).scope).toEqual(scoped.scope)
    }
    else {
      expect(scopedResponse).toMatchObject({ componentId: component.id, response: { format: 'unavailable', complete: false } })
      expect(scopedResponse).not.toHaveProperty('schemaVersion')
    }
  }
  for (const type of manifest.types) {
    const input = knowledge.getTypeDefinition(type.id, project)
    const output = typeDefinitionResponse(input)
    expect(fitsKnowledgeResponse(output), type.name).toBe(true)
    expect(output).not.toHaveProperty('error')
    expect(output).toMatchObject({ type: { id: type.id, raw: type.raw, source: type.source, references: type.references } })
    if (fitsKnowledgeResponse(input))
      expect(output).toBe(input)
    else
      expect(output).toHaveProperty('response.format', 'source-summary')
    expect(fitsKnowledgeResponse(typeContextResponse(type)), `context: ${type.name}`).toBe(true)
  }
}, 60_000)
