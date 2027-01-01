import type { ConfigFormScopePath } from '@moluoxixi/config-form-core'
import type { Component } from 'vue'
import type {
  ConfigFormAttrs,
  ConfigFormCondition,
  ConfigFormField,
  ConfigFormNode,
  ConfigFormResolvedFieldState,
  ConfigFormValues,
} from '../types'
import { getConfigFormValueScopeInstanceKey } from '@moluoxixi/config-form-core'

/** 判断节点是否为真实字段；容器节点没有 field，也不会生成 FormItem。 */
export function isConfigFormField<
  TValues extends ConfigFormValues,
  TComponent = unknown,
  TFieldAttrs = ConfigFormAttrs,
  TCellAttrs = ConfigFormAttrs,
>(
  node: ConfigFormNode<TValues, TComponent, TFieldAttrs, TCellAttrs>,
): node is ConfigFormField<TValues, TComponent, TFieldAttrs, TCellAttrs> {
  return 'field' in node
}

/** 从顶层节点和配置化 slot 子树中收集当前可编辑字段。 */
export function collectConfigFormFields<
  TValues extends ConfigFormValues,
  TFieldAttrs = ConfigFormAttrs,
  TCellAttrs = ConfigFormAttrs,
  TComponent = Component | string,
>(
  nodes: ConfigFormNode<TValues, TComponent, TFieldAttrs, TCellAttrs>[],
  values: TValues,
): ConfigFormField<TValues, TComponent, TFieldAttrs, TCellAttrs>[] {
  return resolveConfigFormFieldStates(nodes, values)
    .filter(state => state.validatable)
    .map(state => state.field)
}

/** 收集全部静态声明字段；render function slot 无法在渲染前静态收集。 */
export function collectAllConfigFormFields<
  TValues extends ConfigFormValues,
  TFieldAttrs = ConfigFormAttrs,
  TCellAttrs = ConfigFormAttrs,
  TComponent = Component | string,
>(
  nodes: ConfigFormNode<TValues, TComponent, TFieldAttrs, TCellAttrs>[],
): ConfigFormField<TValues, TComponent, TFieldAttrs, TCellAttrs>[] {
  return collectAllConfigFormNodes(nodes).filter(isConfigFormField<TValues, TComponent, TFieldAttrs, TCellAttrs>)
}

/** 收集全部静态声明节点；供 reaction、诊断等配置投影统一遍历。 */
export function collectAllConfigFormNodes<
  TValues extends ConfigFormValues,
  TFieldAttrs = ConfigFormAttrs,
  TCellAttrs = ConfigFormAttrs,
  TComponent = Component | string,
>(
  nodes: ConfigFormNode<TValues, TComponent, TFieldAttrs, TCellAttrs>[],
): ConfigFormNode<TValues, TComponent, TFieldAttrs, TCellAttrs>[] {
  const result: typeof nodes = []
  const ancestors = new Set<object>()
  function visit(node: typeof nodes[number]): void {
    assertAcyclicConfigFormNode(node, ancestors)
    result.push(node)
    if (!node.slots)
      return
    ancestors.add(node)
    for (const slot of Object.values(node.slots)) {
      if (typeof slot === 'function')
        continue
      const children = Array.isArray(slot) ? slot : [slot]
      children.forEach(visit)
    }
    ancestors.delete(node)
  }
  nodes.forEach(visit)
  return result
}

/** 解析全部声明字段在当前模型下的统一状态。 */
export function resolveConfigFormFieldStates<
  TValues extends ConfigFormValues,
  TFieldAttrs = ConfigFormAttrs,
  TCellAttrs = ConfigFormAttrs,
  TComponent = Component | string,
>(
  nodes: ConfigFormNode<TValues, TComponent, TFieldAttrs, TCellAttrs>[],
  values: TValues,
  formReadonly?: ConfigFormCondition<TValues>,
  reactionStates: Record<string, Partial<Record<'disabled' | 'readonly' | 'required' | 'visible', boolean>>> = {},
): ConfigFormResolvedFieldState<TValues, TFieldAttrs, TCellAttrs, TComponent>[] {
  const all = collectAllConfigFormNodes(nodes)
  const policy = createNodeStateResolver(indexConfigFormNodes(all), values, formReadonly, reactionStates)
  return all.flatMap(node => 'field' in node ? [policy.field(node, [], true)] : [])
}

type InheritedState = NonNullable<ConfigFormResolvedFieldState['inherited']>
type NodeFlags = Partial<InheritedState & { required: boolean }>

export function isConfigFormContainerLocked(value: unknown, values: ConfigFormValues): boolean {
  return value === true || (typeof value === 'function' && Boolean(value(values)))
}

/** Structural edges are independent of the current values and row order. */
export function indexConfigFormNodes<T extends ConfigFormValues, Component, FieldAttrs, CellAttrs>(
  nodes: ConfigFormNode<T, Component, FieldAttrs, CellAttrs>[],
) {
  const byId = new Map(nodes.map(node => [node.id, node]))
  const parents = new Map<string, string>()
  for (const node of nodes) {
    for (const slot of Object.values(node.slots ?? {})) {
      if (typeof slot !== 'function') {
        for (const child of Array.isArray(slot) ? slot : [slot])
          parents.set(child.id, node.id)
      }
    }
  }
  return { byId, parents }
}

/** Resolve each container once per row path. The same policy gates controls and submission. */
export function createNodeStateResolver<T extends ConfigFormValues, Component, FieldAttrs, CellAttrs>(
  { byId, parents }: ReturnType<typeof indexConfigFormNodes<T, Component, FieldAttrs, CellAttrs>>,
  values: T,
  readonly: ConfigFormCondition<T> | undefined,
  states: Record<string, NodeFlags>,
) {
  const rootState = () => ({ visible: true, disabled: false, readonly: resolveConfigFormCondition(readonly, values, false) })
  let base = rootState()
  const cache = new Map<string, InheritedState>()

  function refreshConditions() {
    base = rootState()
    cache.clear()
  }

  function container(id: string | undefined, scope: ConfigFormScopePath): InheritedState {
    if (!id)
      return base
    const key = getConfigFormValueScopeInstanceKey(id, scope)
    const cached = cache.get(key)
    if (cached)
      return cached
    const node = byId.get(id)
    if (!node)
      return base
    const row = scope.at(-1)?.scopeId === id
    const parent = row ? container(id, scope.slice(0, -1)) : container(parents.get(id), scope)
    const flags = states[key] ?? (row ? undefined : states[id] ?? ('field' in node ? states[node.field] : undefined))
    const result = {
      visible: parent.visible && (flags?.visible ?? (row || isConfigFormNodeVisible(node, values))),
      disabled: parent.disabled || (flags?.disabled ?? (!row && isConfigFormContainerLocked(node.props?.disabled, values))),
      readonly: parent.readonly || (flags?.readonly ?? (!row && isConfigFormContainerLocked(node.props?.readonly, values))),
    }
    cache.set(key, result)
    return result
  }

  function field(node: ConfigFormField<T, Component, FieldAttrs, CellAttrs>, scope: ConfigFormScopePath, root: boolean) {
    const flags = states[getConfigFormValueScopeInstanceKey(node.id, scope)] ?? states[node.id] ?? (root ? states[node.field] : undefined)
    return resolveConfigFormFieldState(node, values, container(parents.get(node.id), scope), isConfigFormNodeVisible(node, values), flags)
  }

  return { container, field, refreshConditions }
}

function assertAcyclicConfigFormNode(node: object, ancestors: ReadonlySet<object>): void {
  if (ancestors.has(node))
    throw new Error('ConfigForm node slots must not contain circular references.')
}

function resolveConfigFormFieldState<
  TValues extends ConfigFormValues,
  TFieldAttrs,
  TCellAttrs,
  TComponent,
>(
  field: ConfigFormField<TValues, TComponent, TFieldAttrs, TCellAttrs>,
  values: TValues,
  inherited: InheritedState,
  ownVisible: boolean,
  reactionState?: Partial<Record<'disabled' | 'readonly' | 'required' | 'visible', boolean>>,
): ConfigFormResolvedFieldState<TValues, TFieldAttrs, TCellAttrs, TComponent> {
  const effectiveVisible = inherited.visible && (reactionState?.visible ?? ownVisible)
  const disabled = inherited.disabled || (reactionState?.disabled ?? resolveConfigFormCondition(field.disabled, values, false))
  const readonly = inherited.readonly || (reactionState?.readonly ?? resolveConfigFormCondition(field.readonly, values, false))
  const required = reactionState?.required ?? resolveConfigFormCondition(field.required, values, false)

  return {
    disabled,
    field,
    inherited,
    readonly,
    required,
    validatable: effectiveVisible && !disabled && !readonly,
    visible: effectiveVisible,
  }
}

/** 解析字段或容器的布尔条件，支持静态值和基于当前 model 的派生函数。 */
export function resolveConfigFormCondition<TValues extends ConfigFormValues>(
  condition: ConfigFormCondition<TValues> | undefined,
  values: TValues,
  defaultValue: boolean,
): boolean {
  return typeof condition === 'function' ? condition(values) : (condition ?? defaultValue)
}

/** 节点可见性由当前 `visible` 与 `hidden` 条件共同决定。 */
export function isConfigFormNodeVisible<
  TValues extends ConfigFormValues,
  TComponent = unknown,
  TFieldAttrs = ConfigFormAttrs,
  TCellAttrs = ConfigFormAttrs,
>(
  node: ConfigFormNode<TValues, TComponent, TFieldAttrs, TCellAttrs>,
  values: TValues,
): boolean {
  return resolveConfigFormCondition(node.visible, values, true)
    && !resolveConfigFormCondition(node.hidden, values, false)
}
