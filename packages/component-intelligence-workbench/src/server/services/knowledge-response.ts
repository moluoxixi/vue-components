import type { ComponentKnowledge, ComponentManifest, ComponentRecord, Diagnostic, TypeDefinition, TypeUse } from '@moluoxixi/ai-doc-assistant'

const limit = 96_000
export function fitsKnowledgeResponse(value: unknown) {
  return JSON.stringify(value).length <= limit
}

function unavailable<T extends Record<string, unknown>>(error: string, identity: T, next: string) {
  const response = { format: 'unavailable' as const, complete: false, next }
  const result = { error, ...identity, response }
  return fitsKnowledgeResponse(result) ? result : { error, response }
}

function sourceType(type: TypeDefinition) {
  const { id, name, kind, description, raw, source, references } = type
  return { id, name, kind, description, raw, source, references }
}

function sourceUse(type: TypeUse) {
  return {
    raw: type.raw,
    references: type.references,
    kind: type.shape.kind,
    // Preserve short primitive/name displays when there is no authored annotation.
    ...(type.shape.text.length <= 2000 && { display: type.shape.text }),
  }
}

interface PropsResponse {
  componentId: string
  items: ComponentRecord['props']
  types: (TypeDefinition | Pick<TypeDefinition, 'id' | 'name' | 'source'>)[]
  diagnostics: Diagnostic[]
  extraction: ComponentRecord['extraction']
}

export function componentPropsResponse<T extends PropsResponse>(result: T) {
  if (fitsKnowledgeResponse(result))
    return result
  const next = '使用 get_component_props 的 component 和 name 查询单个属性；使用 get_type_definition 的 type 参数按引用 ID 查询类型。'
  const summary = {
    ...result,
    items: result.items.map(item => ({ ...item, type: sourceUse(item.type) })),
    types: result.types.map(type => 'raw' in type ? sourceType(type) : type),
    response: { format: 'source-summary' as const, complete: false, omitted: ['expanded type shapes', 'expanded type fields, parameters and inheritance'], next },
  }
  if (fitsKnowledgeResponse(summary))
    return summary
  return unavailable(
    'Props 源码摘要仍超过单次容量，未返回成员列表。请查询单个属性。',
    { componentId: result.componentId, extraction: result.extraction, diagnostics: result.diagnostics },
    next,
  )
}

export function typeDefinitionResponse(result: ReturnType<ComponentKnowledge['getTypeDefinition']>) {
  if (fitsKnowledgeResponse(result))
    return result
  const next = '使用 get_type_definition 的 type 参数查询引用 ID；组件具体属性可通过 get_component_props 的 name 参数查询。'
  const summary = {
    ...result,
    type: sourceType(result.type),
    referencedTypes: result.referencedTypes.map(sourceType),
    response: { format: 'source-summary' as const, complete: false, omitted: ['expanded type fields, parameters and inheritance'], next },
  }
  if (fitsKnowledgeResponse(summary))
    return summary
  return unavailable(
    '类型源码摘要仍超过单次容量，未返回声明内容。请查询具体属性或引用类型，并检查标注的源码位置。',
    { type: { id: result.type.id, name: result.type.name, source: result.type.source } },
    next,
  )
}

export function typeContextResponse(type: TypeDefinition) {
  if (fitsKnowledgeResponse(type))
    return type
  const next = '使用 get_type_definition 的 type 参数按引用 ID 查询；组件属性可通过 get_component_props 的 name 参数查询。'
  const summary = { ...sourceType(type), response: { format: 'source-summary' as const, complete: false, omitted: ['expanded type fields, parameters and inheritance'], next } }
  if (fitsKnowledgeResponse(summary))
    return summary
  return unavailable(
    '所选类型的源码摘要仍超过单次容量，未返回声明内容。请检查标注的源码位置。',
    { id: type.id, name: type.name, source: type.source },
    next,
  )
}

export function componentManifestResponse(manifest: ComponentManifest) {
  if (fitsKnowledgeResponse(manifest))
    return manifest
  return unavailable(
    '完整组件 Manifest 超过单次容量，本次未提供 Manifest。请分别查询组件 API 和类型。',
    manifest.scope.kind === 'component' ? { componentId: manifest.scope.componentId } : {},
    '使用 get_component_props（可指定 name）、get_component_events、get_component_slots 或 get_type_definition（按 type ID）；需要完整 Manifest 时在工作台导出。',
  )
}
