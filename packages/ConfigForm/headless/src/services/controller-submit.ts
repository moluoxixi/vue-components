import type { ConfigFormValues } from '../types'
import type { ControllerFieldState, ControllerState, ControllerSubmitServiceOptions } from '../types/controller-internal'
import { isControllerFieldSubmittable } from './controller-field-state'
import { cloneControllerValue, equalControllerValues, readControllerValue, setConfigFormValue } from './controller-values'

export function createControllerSubmitService<TValues extends ConfigFormValues>(
  options: ControllerSubmitServiceOptions<TValues>,
  state: ControllerState,
) {
  return async (onValid?: ControllerSubmitServiceOptions<TValues>['onSubmit']): Promise<boolean> => {
    if (state.submitting || !options.isActive())
      return false
    state.submitting = true
    const token = options.getOperationToken()
    const isCurrent = () => options.isOperationCurrent(token)
    try {
      if (options.hasLifecycle('form.beforeSubmit') && !await options.runLifecycle('form.beforeSubmit'))
        return false
      if (!isCurrent())
        return false

      const values = options.getValues()
      const { fields: states } = options.resolvePolicy(values)
      const touchedInstanceKeys = states
        .filter(state => state.visible && !state.disabled && !state.readonly)
        .map(state => state.instanceKey)
      if (!isCurrent())
        return false
      if (touchedInstanceKeys.length > 0)
        options.setTouched(touchedInstanceKeys)
      if (!isCurrent())
        return false

      // Marking touched can change dynamic required, visible and disabled policies.
      const result = await options.validateValues(values)
      const isValidated = () => isCurrent() && equalControllerValues(options.readValues(), values)
        && (result.conditionsCurrent?.() ?? true)
      if (result.status === 'stale' || !isValidated())
        return false
      if (result.status === 'invalid') {
        const errors = options.getErrors()
        if (options.hasLifecycle('form.validationFailure')
          && (!await options.runLifecycle('form.validationFailure', { errors, values }) || !isValidated())) {
          return false
        }
        try {
          options.onError?.(errors)
        }
        catch (cause) {
          if (isCurrent())
            reportSubmitError(options, cause)
        }
        return false
      }

      if (options.hasLifecycle('form.validationSuccess')
        && (!await options.runLifecycle('form.validationSuccess', { values }) || !isValidated())) {
        return false
      }

      const submittedValues = createSubmittedValues(result.states, values, options.scoped)
      if (!isValidated())
        return false
      if (options.hasLifecycle('form.submit')
        && (!await options.runLifecycle('form.submit', { values: submittedValues }) || !isValidated())) {
        return false
      }

      const save = onValid ?? options.onSubmit
      await save?.(cloneControllerValue(submittedValues))
      return isCurrent()
    }
    catch (cause) {
      if (isCurrent())
        reportSubmitError(options, cause)
      return false
    }
    finally {
      state.submitting = false
    }
  }
}

function createSubmittedValues<TValues extends ConfigFormValues>(
  states: ControllerFieldState<TValues>[],
  values: TValues,
  scoped: boolean,
): TValues {
  const submitted = states.filter(isControllerFieldSubmittable)
  const inputs = submitted.some(state => state.field.transform) ? cloneControllerValue(values) : values
  function output(state: ControllerFieldState<TValues>) {
    const value = readControllerValue(inputs, state.valuePath)
    return state.field.transform ? state.field.transform(value, inputs) : value
  }

  if (!scoped)
    return Object.fromEntries(submitted.map(state => [state.field.field, output(state)])) as TValues
  if (submitted.length === states.length && inputs === values)
    return values

  const result = cloneControllerValue(values)
  for (const state of states) {
    const included = isControllerFieldSubmittable(state)
    if (included && !state.field.transform)
      continue
    const key = state.valuePath.at(-1)
    const parent = readControllerValue(result, state.valuePath.slice(0, -1))
    if (key === undefined || !parent || typeof parent !== 'object')
      continue
    if (included)
      setConfigFormValue(parent, String(key), output(state))
    else
      delete (parent as ConfigFormValues)[key]
  }
  return result
}

function reportSubmitError<TValues extends ConfigFormValues>(
  options: ControllerSubmitServiceOptions<TValues>,
  cause: unknown,
): void {
  options.reportDiagnostic({
    code: 'CONFIG_FORM_SUBMIT_ERROR',
    message: cause instanceof Error ? cause.message : String(cause),
    cause,
  })
}
