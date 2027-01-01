import type { ConfigFormJsonValue, ConfigFormReactionProjection } from '@moluoxixi/config-form-core'
import type {
  ConfigFormAttrs,
  ConfigFormFieldAddress,
  ConfigFormValues,
  ConfigFormValueSchema,
  FormActions,
  FormFieldOptions,
} from '../types'
import type { ControllerFieldState, ControllerNode, ControllerState } from '../types/controller-internal'
import { getConfigFormValueScopeInstanceKey } from '@moluoxixi/config-form-core'
import { camelize, toHandlerKey } from 'vue'
import { shouldValidateConfigFormOn } from '../schemas'
import { collectAllConfigFormNodes } from '../utils'
import { deriveControllerValueSchema } from './controller-scope'
import { cloneControllerValue, equalControllerValues, readControllerValue } from './controller-values'

/** Payloads are already isolated from the owner. Only a second consumer needs another copy. */
export function combine<T, R>(first?: (value: T) => R, second?: (value: T) => R) {
  if (!first || !second)
    return first ?? second
  return (value: T) => {
    first(cloneControllerValue(value))
    return second(value)
  }
}

function nodePolicy<T extends ConfigFormValues>(node: ControllerNode<T>, snapshot: boolean) {
  const capture = snapshot ? cloneControllerValue : <V>(value: V) => value
  const children = Object.values(node.slots ?? {}).flatMap(slot =>
    typeof slot === 'function' ? [] : (Array.isArray(slot) ? slot : [slot]).map(child => child.id))
  const common = {
    id: node.id,
    children,
    visible: node.visible,
    hidden: node.hidden,
    reactions: capture(node.reactions),
    lock: [node.props?.disabled, node.props?.readonly],
  }
  if (!('field' in node))
    return { ...common, scope: capture(node.valueScope) }
  const { field, required, requiredMessage, validateOn, validator, schema, disabled, readonly, submitWhenDisabled, submitWhenHidden, transform, defaultValue } = node
  return {
    ...common,
    field,
    required,
    requiredMessage,
    validator,
    schema,
    disabled,
    readonly,
    submitWhenDisabled,
    submitWhenHidden,
    transform,
    validateOn: capture(validateOn),
    defaultValue: capture(defaultValue),
  }
}

/** Compare only execution policy. Props, slots that render functions and labels are presentation. */
export function formPolicy<T extends ConfigFormValues>(fields: ControllerNode<T>[], schema?: ConfigFormValueSchema) {
  const ids = new Set<string>()
  return {
    schema: cloneControllerValue(schema),
    rules: collectAllConfigFormNodes(fields).map((node) => {
      if (ids.has(node.id))
        throw new Error(`ConfigForm node "${node.id}" is declared more than once.`)
      ids.add(node.id)
      return nodePolicy(node, true)
    }),
  }
}

export function matchesFormPolicy<T extends ConfigFormValues>(
  policy: ReturnType<typeof formPolicy<T>>,
  fields: ControllerNode<T>[],
  schema?: ConfigFormValueSchema,
  target?: string | ConfigFormFieldAddress,
) {
  if (!equalControllerValues(policy.schema, schema))
    return false
  const nodes = collectAllConfigFormNodes(fields)
  return nodes.length === policy.rules.length && nodes.every((node, index) => {
    const rule = policy.rules[index]!
    // Other leaves can change the target through reactions, never through their own validation rules.
    if (target !== undefined && !node.slots && 'field' in node
      && (typeof target === 'string' ? node.field !== target : node.id !== target.nodeId)) {
      return 'field' in rule && rule.id === node.id && rule.field === node.field
        && !rule.children.length && equalControllerValues(rule.reactions, node.reactions)
    }
    return equalControllerValues(rule, nodePolicy(node, false))
  })
}

/** Merge hand-written root declarations without mutating the host tree or its compiled scopes. */
export function resolveFormFields<T extends ConfigFormValues>(
  fields: ControllerNode<T>[],
  schema: ConfigFormValueSchema | undefined,
  manual: ReadonlyMap<string, FormFieldOptions<T>>,
) {
  // Keep compiled ownership by node id and include locally declared fields before binding by name.
  if (schema)
    schema = deriveControllerValueSchema(fields, schema)
  if (!manual.size)
    return { fields, schema }
  const remaining = new Map(manual)
  const roots = new Map(schema?.scopedFields.filter(field => field.scopeId === undefined).map(field => [field.field, field.nodeId]))
  const ids = new Set<string>()
  schema?.valueScopes.forEach(scope => ids.add(scope.nodeId))
  schema?.scopedFields.forEach(field => ids.add(field.nodeId))
  function visit(node: ControllerNode<T>): ControllerNode<T> {
    let current = node
    if ('field' in node && remaining.has(node.field) && (!schema || roots.get(node.field) === node.id)) {
      const rules = remaining.get(node.field)!
      if (Object.keys(rules).length)
        current = { ...node, ...rules }
      remaining.delete(node.field)
    }
    if (('valueScope' in node && node.valueScope) || !node.slots || !remaining.size)
      return current
    const slots = Object.fromEntries(Object.entries(node.slots).map(([name, slot]) => [
      name,
      typeof slot === 'function' ? slot : Array.isArray(slot) ? slot.map(visit) : visit(slot),
    ]))
    return { ...current, slots }
  }
  const nodes = fields.map((node) => {
    // Nested slots must be checked for cycles and may own otherwise invisible IDs.
    if (node.slots)
      collectAllConfigFormNodes([node]).forEach(child => ids.add(child.id))
    else
      ids.add(node.id)
    return visit(node)
  })
  const definitions = schema?.scopedFields.map((definition) => {
    const value = definition.scopeId === undefined ? manual.get(definition.field)?.defaultValue : undefined
    return value === undefined ? definition : { ...definition, defaultValue: value as ConfigFormJsonValue }
  })
  for (const [field, options] of remaining) {
    let id = roots.get(field) ?? field
    while (!roots.has(field) && ids.has(id))
      id = `root:${id}`
    ids.add(id)
    nodes.push({ ...options, component: 'input', id, field })
    if (definitions && !roots.has(field)) {
      definitions.push({
        nodeId: id,
        field,
        ...(options.defaultValue !== undefined ? { defaultValue: options.defaultValue as ConfigFormJsonValue } : {}),
      })
    }
  }
  return { fields: nodes, schema: schema && definitions ? { ...schema, scopedFields: definitions } : schema }
}

interface IndexedField<T extends ConfigFormValues> {
  state: ControllerFieldState<T>
  props: ConfigFormAttrs | undefined
  value: unknown
}

export function indexFieldStates<T extends ConfigFormValues>(snapshot: {
  fields: ControllerFieldState<T>[]
  values: T
  props: ConfigFormReactionProjection<T>['props']
}) {
  const roots = new Map<string, IndexedField<T>>()
  const instances = new Map<string, IndexedField<T>>()
  const { fields, values, props } = snapshot
  for (const state of fields) {
    const { nodeId, scope } = state.address
    const key = getConfigFormValueScopeInstanceKey(nodeId, scope)
    const root = state.valuePath.length === 1
    const field = {
      state,
      props: props[key] ?? props[nodeId] ?? (root ? props[state.field.field] : undefined),
      value: readControllerValue(values, state.valuePath),
    }
    if (root)
      roots.set(state.field.field, field)
    instances.set(key, field)
  }
  return (target: string | ConfigFormFieldAddress) => typeof target === 'string'
    ? roots.get(target)
    : instances.get(getConfigFormValueScopeInstanceKey(target.nodeId, target.scope))
}

export function createFieldBinding<T extends ConfigFormValues>(
  controller: FormActions<T>,
  status: ControllerState,
  target: string | ConfigFormFieldAddress,
  resolve: () => IndexedField<T> | undefined,
  options: FormFieldOptions<T>,
  onBlur: (address: ConfigFormFieldAddress) => Promise<boolean> | undefined,
) {
  const read = () => cloneControllerValue(resolve()?.value)

  function write(value: unknown) {
    const state = resolve()?.state
    if (!state?.validatable)
      return
    if (typeof target === 'string')
      controller.applyFieldChange({ field: target, value })
    else
      controller.applyFieldInstanceChange({ address: state.address, value: value as ConfigFormJsonValue })
  }

  function validateBlur(key: string) {
    const current = resolve()?.state
    if (current?.validatable && current.instanceKey === key)
      return onBlur(current.address)
  }

  function blur() {
    const state = resolve()?.state
    if (!state?.validatable)
      return
    controller.setInstanceTouched(state.address)
    return validateBlur(state.instanceKey)
  }

  function update(...args: unknown[]) {
    const extract = options.getValueFromEvent ?? resolve()?.state.field.getValueFromEvent
    write(extract ? extract(...args) : args[0])
  }

  function updateAndBlur(...args: unknown[]) {
    const state = resolve()?.state
    if (!state?.validatable)
      return
    controller.setInstanceTouched(state.address)
    update(...args)
    if (!shouldValidateConfigFormOn(state.field.validateOn, 'change'))
      return validateBlur(state.instanceKey)
  }

  function attrs(full: boolean, previous?: ConfigFormAttrs): ConfigFormAttrs {
    const indexed = resolve()
    if (!indexed)
      return { hidden: true }
    const { state } = indexed
    const { instanceKey, field } = state
    const valueProp = options.valueProp ?? field.valueProp ?? 'modelValue'
    const updateKey = toHandlerKey(camelize(options.trigger ?? field.trigger ?? 'update:modelValue'))
    const blurKey = toHandlerKey(camelize(options.blurTrigger ?? field.blurTrigger ?? 'blur'))
    if (!full && (blurKey === updateKey || blurKey === 'onUpdate:modelValue'))
      throw new Error(`Conflicting update and blur events for field "${field.field}".`)
    const result: ConfigFormAttrs = { ...indexed.props }
    for (const key of [valueProp, updateKey, 'modelValue', 'onUpdate:modelValue'])
      delete result[key]
    if (state.disabled)
      result.disabled = true
    if (state.readonly)
      result.readonly = true
    if (!state.visible)
      result.hidden = true
    if (state.required)
      result['aria-required'] = true
    if (Object.hasOwn(status.validation.errors, instanceKey))
      result['aria-invalid'] = true
    if (status.validating.has(instanceKey))
      result['aria-busy'] = true
    result[blurKey] = blur
    if (full) {
      result[valueProp] = cloneControllerValue(indexed.value)
      result[updateKey] = blurKey === updateKey ? updateAndBlur : update
    }
    return previous && equalControllerValues(previous, result) ? previous : result
  }

  return { read, write, attrs }
}
