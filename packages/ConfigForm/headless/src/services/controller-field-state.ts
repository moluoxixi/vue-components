import type { ConfigFormReactionProjection } from '@moluoxixi/config-form-core'
import type { ConfigFormCondition, ConfigFormFieldAddress, ConfigFormValidateTrigger, ConfigFormValues } from '../types'
import type { ControllerFieldState, ControllerNode, ControllerScopeService } from '../types/controller-internal'
import { shouldValidateConfigFormOn } from '../schemas'
import { collectAllConfigFormNodes, createNodeStateResolver, indexConfigFormNodes } from '../utils/node'

export function indexControllerFields<T extends ConfigFormValues>(tree: ControllerNode<T>[]) {
  const nodes = collectAllConfigFormNodes(tree)
  const { byId, parents } = indexConfigFormNodes(nodes)
  const fields = nodes.filter(node => 'field' in node)
  const byField = new Map(fields.map(node => [node.field, node]))
  const reactionNodes = nodes.filter(node => node.reactions?.length)
  function dynamic(node?: ControllerNode<T>) {
    return node && (typeof node.visible === 'function' || typeof node.hidden === 'function'
      || (node.slots && (typeof node.props?.readonly === 'function' || typeof node.props?.disabled === 'function'))
      || ('field' in node && (typeof node.required === 'function'
        || typeof node.readonly === 'function' || typeof node.disabled === 'function')))
  }
  function hasConditions(target?: ConfigFormFieldAddress) {
    if (!target)
      return nodes.some(dynamic)
    for (let id: string | undefined = target.nodeId; id !== undefined; id = parents.get(id)) {
      if (dynamic(byId.get(id)))
        return true
    }
    return false
  }
  return { byId, byField, parents, fields, nodes, reactionNodes, hasConditions }
}

export function resolveControllerFieldStates<T extends ConfigFormValues>(
  index: ReturnType<typeof indexControllerFields<T>>,
  values: T,
  states: ConfigFormReactionProjection<T>['states'],
  readonly: ConfigFormCondition<T> | undefined,
  dynamic: boolean,
  service?: ControllerScopeService,
  target?: ConfigFormFieldAddress,
) {
  const policy = createNodeStateResolver(index, values, readonly, states)
  const selected = target && index.byId.get(target.nodeId)
  const definitions = target ? (selected && 'field' in selected ? [selected] : []) : index.fields
  const fields: ControllerFieldState<T>[] = service
    ? (target ? [service.getInstance(target)] : service.listInstances()).flatMap(({ address, field, instanceKey, ownerScopeId, valuePath }) => {
        const node = index.byId.get(address.nodeId)
        if (!node || !('field' in node))
          return []
        const definition = node.field === field ? node : { ...node, field }
        return [{ ...policy.field(definition, address.scope, ownerScopeId === undefined), address, instanceKey, valuePath }]
      })
    : definitions.map(node => ({
        ...policy.field(node, [], true),
        address: { nodeId: node.id, scope: [] },
        instanceKey: node.field,
        valuePath: [node.field],
      }))
  if (!service)
    assertUniqueFields(fields)
  // A stable predicate may read external state that changed while a validator or hook awaited.
  function conditionsCurrent(previous: ControllerFieldState<T>[]) {
    policy.refreshConditions()
    return previous.every((state) => {
      const next = policy.field(state.field, state.address.scope, state.valuePath.length === 1)
      return state.visible === next.visible && state.disabled === next.disabled
        && state.readonly === next.readonly && state.required === next.required
    })
  }

  return { fields, container: policy.container, conditionsCurrent: dynamic ? conditionsCurrent : undefined }
}

export function shouldValidateControllerField<TValues extends ConfigFormValues>(
  state: ControllerFieldState<TValues>,
  trigger: ConfigFormValidateTrigger,
): boolean {
  const { field } = state
  if (!state.required && !field.schema && !field.validator)
    return false
  if (state.readonly)
    return false
  if (!state.visible && !(trigger === 'submit' && field.submitWhenHidden))
    return false
  if (state.disabled && !(trigger === 'submit' && field.submitWhenDisabled))
    return false
  return shouldValidateConfigFormOn(field.validateOn, trigger)
}

export function isControllerFieldSubmittable<TValues extends ConfigFormValues>(
  state: ControllerFieldState<TValues>,
): boolean {
  if (!state.visible && !state.field.submitWhenHidden)
    return false
  if (state.disabled && !state.field.submitWhenDisabled)
    return false
  return true
}

function assertUniqueFields<TValues extends ConfigFormValues>(
  states: ControllerFieldState<TValues>[],
): void {
  const names = new Set<string>()
  states.forEach(({ field }) => {
    if (names.has(field.field))
      throw new Error(`ConfigForm field "${field.field}" is declared more than once.`)
    names.add(field.field)
  })
}
