import type {
  ConfigFormFieldInstance,
  ConfigFormFieldMeta,
  ConfigFormMeta,
  ConfigFormValues,
} from '../types'
import type { ControllerMetaService } from '../types/controller-internal'
import { createControllerState } from './controller-state'
import { cloneControllerValue, equalControllerValues } from './controller-values'

interface CreateControllerMetaServiceOptions<TValues extends ConfigFormValues> {
  listInstances: () => readonly ConfigFormFieldInstance[]
  onMetaChange?: (meta: ConfigFormMeta) => void
  readResetValues: () => TValues
  readValues: () => TValues
  scoped: boolean
}

interface BaselineEntry {
  hasValue: boolean
  value: unknown
}

export function createControllerMetaService<TValues extends ConfigFormValues>(
  options: CreateControllerMetaServiceOptions<TValues>,
  state = createControllerState(),
): ControllerMetaService {
  const touchedFields = state.touched
  const baselineByInstance = new Map<string, BaselineEntry>()
  recaptureBaseline()
  state.meta = createMeta()

  function getFieldMeta(instanceKey: string, instance?: ConfigFormFieldInstance): ConfigFormFieldMeta {
    const touched = touchedFields.has(instanceKey)
    const baseline = baselineByInstance.get(instanceKey)
    if (options.scoped) {
      return {
        dirty: instance !== undefined && isValueDirty({ hasValue: instance.value !== undefined, value: instance.value }, baseline),
        touched,
      }
    }
    const path = instance?.valuePath ?? [instanceKey]
    return {
      dirty: isValueDirty(readPath(options.readValues(), path), baseline?.hasValue ? baseline : readPath(options.readResetValues(), path)),
      touched,
    }
  }

  function setTouched(instanceKeys: readonly string[], touched = true): void {
    instanceKeys.forEach(instanceKey => touched
      ? touchedFields.add(instanceKey)
      : touchedFields.delete(instanceKey))
    // Touching existing fields leaves their dirty baselines unchanged. Avoid rebuilding
    // every instance between the two submit policy evaluations.
    if (touched && instanceKeys.every(key => Object.hasOwn(state.meta.fields, key))) {
      const changed = instanceKeys.filter(key => !state.meta.fields[key]!.touched)
      if (changed.length) {
        const fields = { ...state.meta.fields }
        for (const key of changed)
          fields[key] = { ...fields[key]!, touched: true }
        publish({ ...state.meta, fields, touched: true })
      }
      return
    }
    commitMeta()
  }

  function clearTouched(instanceKeys?: readonly string[]): void {
    if (instanceKeys === undefined) {
      touchedFields.clear()
      return
    }
    instanceKeys.forEach(instanceKey => touchedFields.delete(instanceKey))
  }

  function reconcileInstances(instances: readonly ConfigFormFieldInstance[]): void {
    const active = new Set(instances.map(instance => instance.instanceKey))
    for (const instanceKey of touchedFields) {
      if (!active.has(instanceKey))
        touchedFields.delete(instanceKey)
    }
  }

  function refreshSchema(
    instances: readonly ConfigFormFieldInstance[],
    previousKeys: ReadonlyMap<string, string>,
    defaults: ReadonlyMap<string, unknown>,
    previousInstanceKeys: ReadonlySet<string>,
  ): void {
    const previousTouched = new Set(touchedFields)
    const previousBaseline = new Map(baselineByInstance)
    const resetValues = options.readResetValues()
    touchedFields.clear()
    baselineByInstance.clear()
    if (!options.scoped) {
      const currentKeys = new Set(instances.map(instance => instance.instanceKey))
      previousTouched.forEach((key) => {
        if (!previousInstanceKeys.has(key) && !currentKeys.has(key))
          touchedFields.add(key)
      })
    }
    instances.forEach((instance) => {
      const previousKey = previousKeys.get(instance.instanceKey)
      if (previousKey !== undefined) {
        if (previousTouched.has(previousKey))
          touchedFields.add(instance.instanceKey)
        const baseline = previousBaseline.get(previousKey)
        if (baseline) {
          baselineByInstance.set(instance.instanceKey, !baseline.hasValue && defaults.has(instance.address.nodeId)
            ? { hasValue: true, value: cloneControllerValue(defaults.get(instance.address.nodeId)) }
            : baseline)
        }
        return
      }
      const baseline = readPath(resetValues, instance.valuePath)
      baselineByInstance.set(instance.instanceKey, baseline.hasValue
        ? baseline
        : {
            hasValue: defaults.has(instance.address.nodeId),
            value: cloneControllerValue(defaults.get(instance.address.nodeId)),
          })
    })
  }

  function recaptureBaseline(): void {
    baselineByInstance.clear()
    const values = options.readValues()
    options.listInstances().forEach((instance) => {
      baselineByInstance.set(instance.instanceKey, cloneControllerValue(readPath(values, instance.valuePath)))
    })
  }

  function createMeta(): ConfigFormMeta {
    const values = options.readValues()
    const resetValues = options.readResetValues()
    const instanceByKey = new Map(options.listInstances().map(instance => [instance.instanceKey, instance]))
    const fieldKeys = new Set(instanceByKey.keys())
    if (!options.scoped) {
      for (const field of [...Object.keys(values), ...Object.keys(resetValues), ...touchedFields])
        fieldKeys.add(field)
    }
    const fields: ConfigFormMeta['fields'] = Object.fromEntries(
      [...fieldKeys].map(instanceKey => [instanceKey, {
        dirty: isInstanceDirty(
          instanceByKey.get(instanceKey) ?? { instanceKey, valuePath: [instanceKey] },
          values,
          resetValues,
        ),
        touched: touchedFields.has(instanceKey),
      }]),
    )

    return {
      dirty: !equalControllerValues(values, resetValues),
      fields,
      touched: Object.values(fields).some(field => field.touched),
    }
  }

  function isInstanceDirty(
    instance: Pick<ConfigFormFieldInstance, 'instanceKey' | 'valuePath'>,
    values: TValues,
    resetValues: TValues,
  ): boolean {
    const current = readPath(values, instance.valuePath)
    const baseline = baselineByInstance.get(instance.instanceKey)
    return isValueDirty(current, options.scoped || baseline?.hasValue ? baseline : readPath(resetValues, instance.valuePath))
  }

  function isValueDirty(current: BaselineEntry, baseline: BaselineEntry | undefined): boolean {
    return current.hasValue !== (baseline?.hasValue ?? false)
      || (current.hasValue && !equalControllerValues(current.value, baseline?.value))
  }

  function publish(next: ConfigFormMeta): void {
    state.meta = next
    options.onMetaChange?.(cloneControllerValue(next))
  }

  function commitMeta(): void {
    const next = createMeta()
    if (!equalControllerValues(state.meta, next))
      publish(next)
  }

  return {
    clearTouched,
    commitMeta,
    getFieldMeta,
    getMeta: createMeta,
    recaptureBaseline,
    reconcileInstances,
    refreshMeta() {
      commitMeta()
      return cloneControllerValue(state.meta)
    },
    refreshSchema,
    setTouched,
  }
}

function readPath(values: ConfigFormValues, path: readonly (number | string)[]): BaselineEntry {
  let current: unknown = values
  for (const segment of path) {
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, segment))
      return { hasValue: false, value: undefined }
    current = (current as Record<number | string, unknown>)[segment]
  }
  return { hasValue: true, value: current }
}
