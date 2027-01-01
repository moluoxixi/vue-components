import type {
  ConfigFormErrors,
  ConfigFormFieldAddress,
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
  let disposed = false
  const activeFieldValidationCounts = status.validating
  // undefined owns the whole form. Completed results remain revocable until delivered.
  const requests = new Map<string | undefined, ActiveValidation>()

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

  function release(signal: AbortSignal, field?: string) {
    if (requests.get(field)?.controller.signal === signal)
      requests.delete(field)
  }

  function beginValidation(instanceKeys: string[], field?: string): ActiveValidation {
    const validation: ActiveValidation = {
      active: true,
      controller: new AbortController(),
      instanceKeys,
    }
    const previous = field === undefined
      ? [...requests.values()]
      : [requests.get(undefined), requests.get(field)]
    if (field === undefined)
      requests.clear()
    else
      requests.delete(undefined)
    requests.set(field, validation)
    const wasValidating = getValidating()
    instanceKeys.forEach((instanceKey) => {
      activeFieldValidationCounts.set(
        instanceKey,
        (activeFieldValidationCounts.get(instanceKey) ?? 0) + 1,
      )
    })
    // Register first so a replacement never publishes an idle state between requests.
    for (const request of previous) {
      if (request)
        cancel(request, 'validation superseded')
    }
    if (!wasValidating && validation.active && instanceKeys.length)
      options.onValidatingChange?.(true)
    return validation
  }

  function finishValidation(validation: ActiveValidation): void {
    if (!validation.active)
      return
    validation.active = false
    if (validation.instanceKeys.length === 0)
      return

    validation.instanceKeys.forEach((instanceKey) => {
      const count = (activeFieldValidationCounts.get(instanceKey) ?? 1) - 1
      if (count <= 0)
        activeFieldValidationCounts.delete(instanceKey)
      else
        activeFieldValidationCounts.set(instanceKey, count)
    })
    if (!disposed && !getValidating())
      options.onValidatingChange?.(false)
  }

  function cancel(validation: ActiveValidation, reason: string): void {
    validation.controller.abort(reason)
    finishValidation(validation)
  }

  function invalidate(reason = 'values changed'): void {
    const pending = [...requests.values()]
    requests.clear()
    for (const request of pending)
      cancel(request, reason)
  }

  async function validateField(
    instanceKey: string,
    trigger: ConfigFormValidateTrigger = 'submit',
    address?: ConfigFormFieldAddress,
    recheck?: () => void,
  ): Promise<boolean> {
    if (disposed)
      return false
    const values = options.readValues()
    const policy = options.resolvePolicy(values, address, !!recheck)
    const state = policy.fields.find(item => item.instanceKey === instanceKey)
    if (!state || !shouldValidateControllerField(state, trigger)) {
      // An unrelated blur must not supersede the most recent change request.
      if (state?.validatable && !shouldValidateConfigFormOn(state.field.validateOn, trigger))
        return true
      const previous = requests.get(instanceKey)
      if (previous) {
        requests.delete(instanceKey)
        cancel(previous, 'field inactive')
      }
      clearErrors([instanceKey])
      return true
    }
    const result = await runValidation(values, policy, state)
    if (result.status === 'stale')
      return false
    try {
      if (result.status !== 'valid' || !result.isCurrent())
        return false
      recheck?.()
      return result.isCurrent()
    }
    finally {
      release(result.signal, instanceKey)
    }
  }

  async function validateValues(
    snapshot: TValues,
  ): Promise<ControllerValidationResult<TValues> | { status: 'stale' }> {
    if (disposed)
      return { status: 'stale' }
    return runValidation(snapshot, options.resolvePolicy(snapshot))
  }

  async function runValidation(
    snapshot: TValues,
    policy: ControllerFieldPolicy<TValues>,
    target?: ControllerFieldState<TValues>,
  ): Promise<ControllerValidationResult<TValues> | { status: 'stale' }> {
    const states = target ? [target] : policy.fields
    const active = target ? states : states.filter(state => shouldValidateControllerField(state, 'submit'))
    const field = target?.instanceKey
    const previous = target ? cloneControllerValue(readControllerValue(snapshot, target.valuePath)) : snapshot
    const validation = beginValidation(active.map(state => state.instanceKey), field)
    const signal = validation.controller.signal
    const isLatest = () => !disposed && !signal.aborted && requests.get(field) === validation
    const isCurrent = () => isLatest()
      && equalControllerValues(previous, target ? readControllerValue(options.readValues(), target.valuePath) : options.readValues())
      && policy.conditionsCurrent?.(states) !== false
      && isLatest()
    try {
      if (!isLatest())
        return { status: 'stale' }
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
          return { status: 'stale' }
        next = active.map(state => createIssue(state, 'validation_exception', validationErrorMessage(cause)))
      }
      if (!isCurrent()) {
        release(signal, field)
        return { status: 'stale' }
      }
      commitIssues(field === undefined ? next : [...status.validation.issues.filter(issue => issue.instanceKey !== field), ...next])
      return { states, signal, isCurrent: target ? isLatest : isCurrent, status: next.length ? 'invalid' : 'valid' }
    }
    catch (error) {
      release(signal, field)
      throw error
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
    invalidate('controller disposed')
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
    release,
    get pending() { return requests.size > 0 },
    get pendingForm() { return requests.has(undefined) },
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
