import type { ConfigFormReactionProjection } from '@moluoxixi/config-form-core'
import type {
  ConfigFormErrors,
  ConfigFormFieldInstance,
  ConfigFormValidateTrigger,
  ConfigFormValidationIssue,
  ConfigFormValues,
  FormConfiguration,
} from '../types'
import type {
  ControllerFieldPolicy,
  ControllerFieldState,
  ControllerFieldStateResolver,
  ControllerValidationResult,
} from '../types/controller-internal'
import { shouldValidateConfigFormOn, validateConfigFormFieldRuleIssues } from '../schemas'
import { shouldValidateControllerField } from './controller-field-state'
import { createControllerState } from './controller-state'
import {
  cloneControllerValue,
  equalControllerValues,
  readControllerValue,
} from './controller-values'

interface CreateControllerValidationServiceOptions<TValues extends ConfigFormValues> {
  resolvePolicy: ControllerFieldStateResolver<TValues>
  onErrorsChange?: FormConfiguration<TValues>['onErrorsChange']
  onIssuesChange?: FormConfiguration<TValues>['onIssuesChange']
  onValidatingChange?: FormConfiguration<TValues>['onValidatingChange']
  readValues: () => TValues
}

interface ActiveValidation {
  active: boolean
  controller: AbortController
  instanceKeys: string[]
}

export function createControllerValidationService<TValues extends ConfigFormValues>(
  options: CreateControllerValidationServiceOptions<TValues>,
  status = createControllerState(),
) {
  let valuesRevision = 0
  let validationRequestId = 0
  let disposed = false
  const activeFieldValidationCounts = status.validating
  const latestFieldRequest = new Map<string, number>()
  const activeValidations = new Set<ActiveValidation>()

  function getErrors(): ConfigFormErrors {
    return cloneControllerValue(status.validation.errors)
  }

  function getIssues(): ConfigFormValidationIssue[] {
    return cloneControllerValue(status.validation.issues)
  }

  function getInstanceErrors(instanceKey: string): string[] {
    const { errors } = status.validation
    return Object.hasOwn(errors, instanceKey) ? [...errors[instanceKey]!] : []
  }

  function getValidating(): boolean {
    return activeFieldValidationCounts.size > 0
  }

  function isFieldValidating(instanceKey: string): boolean {
    return (activeFieldValidationCounts.get(instanceKey) ?? 0) > 0
  }

  function commitIssues(issues: ConfigFormValidationIssue[]): void {
    if (disposed || equalControllerValues(status.validation.issues, issues))
      return
    const errors = errorsFromIssues(issues)
    const errorsChanged = !equalControllerValues(status.validation.errors, errors)
    status.validation = { issues, errors }
    options.onIssuesChange?.(getIssues())
    if (errorsChanged)
      options.onErrorsChange?.(getErrors())
  }

  function beginValidation(instanceKeys: string[]): ActiveValidation {
    const validation: ActiveValidation = {
      active: true,
      controller: new AbortController(),
      instanceKeys: [...instanceKeys],
    }
    activeValidations.add(validation)
    if (instanceKeys.length === 0)
      return validation

    const wasValidating = getValidating()
    instanceKeys.forEach((instanceKey) => {
      activeFieldValidationCounts.set(
        instanceKey,
        (activeFieldValidationCounts.get(instanceKey) ?? 0) + 1,
      )
    })
    if (!wasValidating)
      options.onValidatingChange?.(true)
    return validation
  }

  function finishValidation(validation: ActiveValidation, publish = true): void {
    if (!validation.active)
      return
    validation.active = false
    activeValidations.delete(validation)
    if (validation.instanceKeys.length === 0)
      return

    validation.instanceKeys.forEach((instanceKey) => {
      const count = (activeFieldValidationCounts.get(instanceKey) ?? 1) - 1
      if (count <= 0)
        activeFieldValidationCounts.delete(instanceKey)
      else
        activeFieldValidationCounts.set(instanceKey, count)
    })
    if (publish && !disposed && !getValidating())
      options.onValidatingChange?.(false)
  }

  function cancelActive(reason: string, publish = true): void {
    for (const validation of [...activeValidations]) {
      validation.controller.abort(reason)
      finishValidation(validation, publish)
    }
  }

  function invalidate(reason = 'values changed'): void {
    if (disposed)
      return
    valuesRevision += 1
    latestFieldRequest.clear()
    cancelActive(reason)
  }

  async function validateField(
    instanceKey: string,
    trigger: ConfigFormValidateTrigger = 'submit',
    projection?: ConfigFormReactionProjection<TValues>,
  ): Promise<boolean> {
    if (disposed)
      return false
    const values = options.readValues()
    const policy = options.resolvePolicy(values, projection)
    const state = policy.fields.find(item => item.instanceKey === instanceKey)
    if (!state || !shouldValidateControllerField(state, trigger)) {
      // An unrelated blur must not supersede the most recent change request.
      if (state?.validatable && !shouldValidateConfigFormOn(state.field.validateOn, trigger))
        return true
      latestFieldRequest.set(instanceKey, ++validationRequestId)
      clearErrors([instanceKey])
      return true
    }
    const result = await runValidation(values, policy, state)
    return result.status === 'valid'
  }

  async function validateValues(
    snapshot: TValues,
  ): Promise<ControllerValidationResult<TValues>> {
    if (disposed)
      return { states: [], status: 'stale' }
    return runValidation(snapshot, options.resolvePolicy(snapshot))
  }

  async function runValidation(
    snapshot: TValues,
    policy: ControllerFieldPolicy<TValues>,
    target?: ControllerFieldState<TValues>,
  ): Promise<ControllerValidationResult<TValues>> {
    const states = target ? [target] : policy.fields
    const active = target ? states : states.filter(state => shouldValidateControllerField(state, 'submit'))
    const conditionsCurrent = policy.conditionsCurrent?.bind(undefined, states)
    const field = target?.instanceKey
    const previous = target ? cloneControllerValue(readControllerValue(snapshot, target.valuePath)) : snapshot
    const revision = valuesRevision
    const requestId = ++validationRequestId
    states.forEach(state => latestFieldRequest.set(state.instanceKey, requestId))
    const validation = beginValidation(active.map(state => state.instanceKey))
    const signal = validation.controller.signal
    try {
      let next: ConfigFormValidationIssue[]
      try {
        const results = await awaitValidation(
          Promise.all(active.map(state => validateState(state, snapshot, signal))),
          signal,
        )
        next = results.flat()
      }
      catch (cause) {
        if (signal.aborted)
          return { states, status: 'stale' }
        next = active.map(state => createIssue(state, 'validation_exception', validationErrorMessage(cause)))
      }
      if (disposed || revision !== valuesRevision || signal.aborted
        || !equalControllerValues(previous, target ? readControllerValue(options.readValues(), target.valuePath) : options.readValues())
        || states.some(state => latestFieldRequest.get(state.instanceKey) !== requestId)
        || conditionsCurrent?.() === false) {
        return { states, status: 'stale' }
      }
      commitIssues(field === undefined ? next : [...status.validation.issues.filter(issue => issue.instanceKey !== field), ...next])
      return { states, conditionsCurrent, status: next.length ? 'invalid' : 'valid' }
    }
    finally {
      finishValidation(validation)
    }
  }

  function clearValidate(instanceKeys?: readonly string[]): void {
    invalidate('validation cleared')
    clearErrors(instanceKeys)
  }

  function clearErrors(instanceKeys?: readonly string[]): void {
    if (disposed)
      return
    if (instanceKeys === undefined) {
      commitIssues([])
      return
    }
    const selected = new Set(instanceKeys)
    commitIssues(status.validation.issues.filter(issue => !selected.has(issue.instanceKey)))
  }

  function setErrors(nextErrors: ConfigFormErrors): void {
    invalidate('errors replaced')
    const { fields: states } = options.resolvePolicy(getValues())
    const stateByKey = new Map(states.map(state => [state.instanceKey, state]))
    const nextIssues = Object.entries(nextErrors).flatMap(([instanceKey, messages]) => {
      const state = stateByKey.get(instanceKey)
      if (state)
        return messages.map(message => createIssue(state, 'external', message))
      return messages.map(message => ({
        address: { nodeId: instanceKey, scope: [] },
        code: 'external',
        instanceKey,
        message,
        nodeId: instanceKey,
        scope: [],
        valuePath: [instanceKey],
      }))
    })
    commitIssues(nextIssues)
  }

  function reconcileInstances(instances: readonly ConfigFormFieldInstance[]): void {
    const current = new Map(instances.map(instance => [instance.instanceKey, instance]))
    commitIssues(status.validation.issues.flatMap((issue) => {
      const instance = current.get(issue.instanceKey)
      if (!instance)
        return []
      return [{
        ...issue,
        address: cloneControllerValue(instance.address),
        nodeId: instance.address.nodeId,
        scope: cloneControllerValue(instance.address.scope),
        valuePath: [...instance.valuePath],
      }]
    }))
  }

  function getValues(): TValues {
    return cloneControllerValue(options.readValues())
  }

  async function validateState(
    state: ControllerFieldState<TValues>,
    values: TValues,
    signal: AbortSignal,
  ): Promise<ConfigFormValidationIssue[]> {
    // Only a custom validator can read or mutate other fields.
    const validatorValues = state.field.validator ? cloneControllerValue(values) : values
    const input = readControllerValue(validatorValues, state.valuePath)
    const value = state.field.schema && !state.field.validator ? cloneControllerValue(input) : input
    try {
      const ruleIssues = await validateConfigFormFieldRuleIssues(
        value,
        validatorValues,
        { ...state.field, required: state.required },
        {
          address: cloneControllerValue(state.address),
          signal,
          valuePath: [...state.valuePath],
        },
      )
      return ruleIssues.map(issue => createIssue(state, issue.code, issue.message))
    }
    catch (cause) {
      if (signal.aborted)
        throw cause
      return [createIssue(state, 'validation_exception', validationErrorMessage(cause))]
    }
  }

  function dispose(): void {
    if (disposed)
      return
    disposed = true
    valuesRevision += 1
    latestFieldRequest.clear()
    cancelActive('controller disposed', false)
    activeFieldValidationCounts.clear()
  }

  return {
    clearErrors,
    clearValidate,
    dispose,
    getErrors,
    getInstanceErrors,
    getIssues,
    getValidating,
    invalidate,
    isFieldValidating,
    reconcileInstances,
    setErrors,
    validateField,
    validateValues,
  }
}

function awaitValidation<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      signal.removeEventListener('abort', onAbort)
      reject(signal.reason)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    // Keep observing the original work after cancellation, including late rejections.
    pending.then(
      (result) => {
        signal.removeEventListener('abort', onAbort)
        resolve(result)
      },
      (cause) => {
        signal.removeEventListener('abort', onAbort)
        reject(cause)
      },
    )
    if (signal.aborted)
      onAbort()
  })
}

function createIssue<TValues extends ConfigFormValues>(
  state: ControllerFieldState<TValues>,
  code: string,
  message: string,
): ConfigFormValidationIssue {
  return {
    address: cloneControllerValue(state.address),
    code,
    instanceKey: state.instanceKey,
    message,
    nodeId: state.address.nodeId,
    scope: cloneControllerValue(state.address.scope),
    valuePath: [...state.valuePath],
  }
}

function errorsFromIssues(issues: readonly ConfigFormValidationIssue[]): ConfigFormErrors {
  const errors = new Map<string, string[]>()
  for (const issue of issues) {
    const messages = errors.get(issue.instanceKey)
    if (messages)
      messages.push(issue.message)
    else
      errors.set(issue.instanceKey, [issue.message])
  }
  return Object.fromEntries(errors)
}

function validationErrorMessage(cause: unknown): string {
  return cause instanceof Error && cause.message ? cause.message : 'Validation failed.'
}
