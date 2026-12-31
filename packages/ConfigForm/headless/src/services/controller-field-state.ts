import type { ConfigFormReactionProjection } from '@moluoxixi/config-form-core'
import type { ConfigFormCondition, ConfigFormValidateTrigger, ConfigFormValues } from '../types'
import type { ControllerFieldState, ControllerNode, ControllerScopeService } from '../types/controller-internal'
import { shouldValidateConfigFormOn } from '../schemas'
import { createNodeStateResolver } from '../utils/node'

export function resolveControllerFieldStates<T extends ConfigFormValues>(
  nodes: ControllerNode<T>[],
  values: T,
  states: ConfigFormReactionProjection<T>['states'],
  readonly: ConfigFormCondition<T> | undefined,
  dynamic: boolean,
  service?: ControllerScopeService,
) {
  const policy = createNodeStateResolver(nodes, values, readonly, states)
  const definitions = nodes.filter(node => 'field' in node)
  const byId = new Map(definitions.map(node => [node.id, node]))
  const fields: ControllerFieldState<T>[] = service
    ? service.listInstances().flatMap(({ address, field, instanceKey, ownerScopeId, valuePath }) => {
        const node = byId.get(address.nodeId)
        if (!node)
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
