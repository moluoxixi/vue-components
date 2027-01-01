import type { Ref } from 'vue'
import type {
  ConfigFormContainerState,
  ConfigFormFieldAddress,
  ConfigFormLifecycleKind,
  ConfigFormValues,
  ConfigFormValueSchema,
  FormFieldOptions,
  FormRendererOptions,
  UseFormOptions,
  UseFormReturn,
} from '../types'
import type { ControllerDefinitionCheck, ControllerNode } from '../types/controller-internal'
import { computed, getCurrentScope, isReactive, isReadonly, isShallow, markRaw, onScopeDispose, readonly, shallowReactive, shallowRef, toRaw, watch } from 'vue'
import { createFormSession } from '../services/controller'
import { deriveControllerValueSchema } from '../services/controller-scope'
import { createControllerState } from '../services/controller-state'
import { cloneControllerValue, equalControllerValues, protectFormValues } from '../services/controller-values'
import { combine, createFieldBinding, formPolicy, indexFieldStates, matchesFormPolicy, resolveFormFields } from '../services/form-fields'
import { resolveConfigFormCondition } from '../utils'

/** One form owns one value ref. Rendering and hand-written controls share the same session. */
export function useForm<T extends ConfigFormValues = ConfigFormValues>(
  options: UseFormOptions<T>,
): UseFormReturn<T> {
  if (options.values && isReadonly(options.values))
    throw new TypeError('Form values require a writable ref or writable computed.')
  const source = options.values ?? (shallowRef(cloneControllerValue(options.initialValues)) as Ref<T>)
  const state = shallowReactive(createControllerState())
  state.touched = shallowReactive(state.touched)
  state.validating = shallowReactive(state.validating)
  const renderer = shallowRef<FormRendererOptions<T>>()
  const manual = shallowReactive(new Map<string, FormFieldOptions<T>>())
  const revision = shallowRef(0)
  const empty: ControllerNode<T>[] = []
  const configuredSchema = () => options.valueSchema
  const declared = () => typeof options.fields === 'function' ? options.fields() : options.fields ?? empty
  const definition = shallowRef({ fields: declared(), schema: configuredSchema() })
  const tree = computed(() => resolveFormFields(definition.value.fields, definition.value.schema, manual))
  const readFields = () => tree.value.fields
  const readPolicy = () => formPolicy(tree.value.fields, tree.value.schema)
  let policy = readPolicy()
  const readonlyCondition = () => options.readonly?.()
  const reactionProjection = () => options.reactionProjection?.()
  const pendingRoots = shallowRef(false)
  let pendingDefinition: typeof definition.value | undefined
  const observes = (hooks: FormRendererOptions<T> | undefined, kind: ConfigFormLifecycleKind) =>
    !!hooks?.onLifecycle && (hooks.shouldRunLifecycle?.(kind) ?? true)
  const subscribed = (kind: ConfigFormLifecycleKind) => observes(options, kind) || observes(renderer.value, kind)

  let disposed = false
  let notifying: T | undefined
  let queued = false
  let previous: T | undefined
  const session = createFormSession<T>({
    ...options,
    source,
    fields: readFields,
    isManualRoot: field => manual.has(field),
    flushRegistrations,
    syncDefinition,
    getContainerState,
    valueSchema: tree.value.schema,
    readonly: readonlyCondition,
    reactionProjection,
    shouldRunLifecycle: subscribed,
    async onLifecycle(kind, context) {
      const current = renderer.value
      const owner = observes(options, kind)
      if (observes(current, kind)) {
        const { signal, ...payload } = context
        const result = await current?.onLifecycle?.(kind, owner ? { ...cloneControllerValue(payload), signal } : context)
        if (result === false || signal.aborted)
          return false
      }
      if (owner)
        return options.onLifecycle?.(kind, context)
    },
    get onChange() {
      return options.onChange || renderer.value?.onChange ? notifyChange : undefined
    },
    get onSubmit() { return combine(renderer.value?.onSubmit, options.onSubmit) },
    get onScopeInvalidated() { return combine(options.onScopeInvalidated, renderer.value?.onScopeInvalidated) },
    get onFieldChange() { return combine(options.onFieldChange, renderer.value?.onFieldChange) },
    get onMetaChange() { return combine(options.onMetaChange, renderer.value?.onMetaChange) },
    get onError() { return combine(options.onError, renderer.value?.onError) },
    get onErrorsChange() { return combine(options.onErrorsChange, renderer.value?.onErrorsChange) },
  }, state)
  const { actions } = session

  function notifyChange(next: T) {
    const parent = notifying
    notifying = next
    try {
      combine(renderer.value?.onChange, options.onChange)?.(next)
    }
    finally {
      notifying = parent
    }
  }

  function flushRegistrations() {
    if (disposed)
      return
    if (pendingDefinition)
      return updateDefinition(pendingDefinition.fields, pendingDefinition.schema)
    if (!pendingRoots.value)
      return
    pendingRoots.value = false
    if (definition.value.fields.length || definition.value.schema)
      policy = readPolicy()
    if (session.scoped)
      session.updateValueSchema(tree.value.schema)
    else
      session.initializeDefaults(manual)
  }

  // 普通数组和浅响应式 slots 的原地修改不会触发 watch，主动校验时也要核对跨字段联动。
  function syncDefinition(mode?: ControllerDefinitionCheck) {
    flushRegistrations()
    const { fields, schema } = definition.value
    if (disposed || (!schema && !fields.length && !policy.rules.length))
      return
    const current = resolveFormFields(fields, schema, manual)
    if (mode === 'structure' && equalControllerValues(current.schema ?? deriveControllerValueSchema(current.fields), state.schema))
      return
    const target = typeof mode === 'object' ? mode.target : undefined
    if (!matchesFormPolicy(policy, current.fields, current.schema, target))
      updateDefinition(fields, schema)
  }

  function updateDefinition(fields: ControllerNode<T>[], schema?: ConfigFormValueSchema) {
    if (disposed)
      return
    pendingDefinition = undefined
    const registering = pendingRoots.value
    pendingRoots.value = false
    const prior = definition.value
    definition.value = { fields, schema }
    try {
      const next = readPolicy()
      if (equalControllerValues(policy, next))
        return
      if (!session.updateValueSchema(tree.value.schema))
        session.refreshReactions('rules')
      policy = next
      revision.value++
    }
    catch (error) {
      definition.value = prior
      pendingRoots.value = registering
      throw error
    }
  }

  const stopTree = watch([declared, configuredSchema], ([fields, schema], [priorFields, priorSchema]) => {
    const activeSchema = schema === priorSchema ? definition.value.schema : schema
    if (fields !== priorFields || schema !== priorSchema)
      return updateDefinition(fields, activeSchema)
    // A reorder can expose duplicate nodes. Settle the final tree on the next read or microtask.
    if (!pendingDefinition)
      queueMicrotask(flushRegistrations)
    pendingDefinition = { fields, schema: activeSchema }
  }, { deep: true, flush: 'sync' })
  const stopConditions = watch(
    () => ({
      readonly: readonlyCondition() ?? false,
      states: Object.fromEntries(Object.entries(reactionProjection()?.states ?? {}).map(([key, flags]) => [key, { ...flags }])),
    }),
    (next, prior) => {
      if (!equalControllerValues(next, prior)) {
        session.refreshReactions('conditions')
        revision.value++
      }
    },
    { deep: true, flush: 'sync' },
  )

  const stopTargets = watch(() => reactionProjection()?.validate, (targets) => {
    for (const field of targets ?? [])
      void actions.validateField(field)
  }, { deep: true })

  function remember() {
    previous = !session.scoped && subscribed('form.valuesChange')
      ? isReactive(source.value) ? cloneControllerValue(source.value) : source.value
      : undefined
  }
  const stopSubscription = options.values && watch(() => subscribed('form.valuesChange'), remember, { immediate: true, flush: 'sync' })

  function syncHost(next: T, before: T) {
    if (session.writing) {
      remember()
      return
    }
    if (notifying && next !== before && toRaw(next) === notifying && equalControllerValues(before, next)) {
      session.observeHostEcho(next)
      remember()
      return
    }
    session.invalidateHost()
    if (session.scoped) {
      if (next === before) {
        // reverse/sort can synchronously publish several intermediate row orders.
        // Explicit scoped reads reconcile immediately, otherwise wait for the final order.
        if (!queued) {
          queued = true
          queueMicrotask(() => {
            queued = false
            // Explicit reads (including submit) retry and reject invalid identities.
            // Do not let a deferred observer publish an unhandled exception.
            try {
              session.synchronizeScopedModel()
            }
            catch (cause) {
              session.reportDiagnostic({
                cause,
                code: 'CONFIG_FORM_HOST_VALUES_INVALID',
                message: cause instanceof Error ? cause.message : String(cause),
              })
            }
          })
        }
        revision.value++
      }
      else {
        session.synchronizeScopedModel()
      }
      return
    }
    const start = previous
    session.refreshReactions('host')
    if (next === before)
      revision.value++
    remember()
    if (start && previous)
      session.scheduleValuesChange(start, previous)
  }
  const stopSource = options.values && watch(() => source.value, syncHost, { deep: !isShallow(source), flush: 'sync' })

  const values = computed(() => {
    flushRegistrations()
    const current = source.value
    return readonly(protectFormValues(revision.value && !isReactive(current) ? { ...current } : current))
  })
  const snapshot = computed(() => {
    void revision.value
    flushRegistrations()
    return session.bindingSnapshot()
  })

  const fields = computed(() => indexFieldStates(snapshot.value))

  function getContainerState(address: ConfigFormFieldAddress): ConfigFormContainerState {
    return snapshot.value.container(address.nodeId, address.scope)
  }

  function binding(target: string | ConfigFormFieldAddress, options: FormFieldOptions<T> = {}) {
    if (typeof target === 'string') {
      const { valueProp, trigger, blurTrigger, getValueFromEvent, ...supplied } = options
      const rules = Object.fromEntries(Object.entries(supplied).filter(([, value]) => value !== undefined))
      const prior = manual.get(target)
      const next = { ...prior, ...rules }
      if (!prior || !equalControllerValues(prior, next)) {
        const pending = state.submitting || session.pendingValidation
        const current = pending || supplied.reactions ? fields.value(target)?.state.field : undefined
        const reactionsChanged = supplied.reactions && !equalControllerValues(current?.reactions ?? [], supplied.reactions)
        if (pending && (!current || Object.entries(rules).some(([key, value]) =>
          key === 'reactions' ? reactionsChanged : !equalControllerValues(Reflect.get(current, key), value)))) {
          session.cancelPending('manual field rules changed')
        }
        manual.set(target, next)
        if (!pendingRoots.value && (session.needsRoot(target) || next.defaultValue !== undefined
          || (definition.value.fields.length && (!session.scoped || Object.keys(rules).length)))) {
          pendingRoots.value = true
          queueMicrotask(flushRegistrations)
        }
        if (reactionsChanged)
          actions.refreshReactions()
      }
    }
    const root = typeof target !== 'string' && !target.scope.length && manual.size
      ? fields.value(target)?.state
      : undefined
    const key = root?.valuePath.length === 1 && manual.has(root.field.field) ? root.field.field : target
    return createFieldBinding(actions, state, target, () => fields.value(key), options, session.validateBlur)
  }

  function connectRenderer(next: FormRendererOptions<T>) {
    if (disposed)
      throw new Error('Cannot mount a disposed form.')
    if (renderer.value)
      throw new Error('A form can only be mounted in one renderer.')
    renderer.value = next
    return () => {
      if (disposed || renderer.value !== next)
        return
      renderer.value = undefined
    }
  }

  function dispose() {
    if (disposed)
      return
    disposed = true
    stopSource?.()
    stopSubscription?.()
    stopTree()
    stopConditions()
    stopTargets()
    actions.dispose()
    renderer.value = undefined
  }
  if (getCurrentScope())
    onScopeDispose(dispose)

  const form: UseFormReturn<T> = {
    ...actions,
    connectRenderer,
    dispose,
    getInstanceKey: address => fields.value(address)?.state.instanceKey ?? actions.getInstanceKey(address),
    getContainerState,
    fields: computed(() => [...definition.value.fields]),
    updateValueSchema: schema => updateDefinition(declared(), schema),
    valueSchema: computed(() => {
      flushRegistrations()
      const schema = !session.scoped && manual.size ? deriveControllerValueSchema(tree.value.fields) : state.schema
      // Avoid recursively expanding the JSON default-value type in Vue’s DeepReadonly.
      return readonly(schema as object) as ConfigFormValueSchema
    }),
    values,
    errors: computed(() => readonly(state.validation.errors)),
    issues: computed(() => readonly(state.validation.issues)),
    meta: computed(() => {
      flushRegistrations()
      if (revision.value && queued)
        session.synchronizeScopedModel()
      // A newly registered optional root can have neither a value nor a baseline yet.
      if (!session.scoped && manual.size && [...manual.keys()].some(key => !Object.hasOwn(state.meta.fields, key)))
        return readonly(session.readMeta())
      return readonly(state.meta)
    }),
    isReadonly: computed(() => resolveConfigFormCondition(readonlyCondition(), values.value as T, false)),
    isSubmitting: computed(() => state.submitting),
    isValidating: computed(() => state.validating.size > 0),
    refreshReactions() {
      definition.value = { ...definition.value, fields: declared() }
      session.invalidateHost()
      actions.refreshReactions()
      revision.value++
    },
    refreshMeta() {
      session.invalidateHost()
      revision.value++
      return actions.refreshMeta()
    },
    defineField: ((target, options) => {
      const control = binding(target, options as FormFieldOptions<T>)
      const value = computed({ get: control.read, set: control.write })
      return [value, computed(previous => control.attrs(false, previous))]
    }) as UseFormReturn<T>['defineField'],
    bindField: (target, options) => {
      const control = binding(target, options as FormFieldOptions<T>)
      return computed(previous => control.attrs(true, previous))
    },
    handleSubmit: save => (event) => {
      event?.preventDefault()
      syncDefinition()
      return session.submit(save)
    },
  }
  return markRaw(form)
}
