import type {
  ConfigFormJsonObject,
  ConfigFormJsonValue,
  ConfigFormReactionProjection,
  ConfigFormScopePath,
  ConfigFormValueScopeMutationResult,
  ConfigFormValueScopePatch,
  ConfigFormValueScopeRemoveResult,
  ConfigFormValueScopeRowMutationResult,
} from '@moluoxixi/config-form-core'
import type { Ref } from 'vue'
import type {
  ConfigFormAttrs,
  ConfigFormCondition,
  ConfigFormContainerState,
  ConfigFormDiagnostic,
  ConfigFormFieldAddress,
  ConfigFormFieldChangeRequest,
  ConfigFormFieldInstance,
  ConfigFormFieldInstanceChangeRequest,
  ConfigFormFieldSelector,
  ConfigFormFieldValue,
  ConfigFormLifecycleInput,
  ConfigFormLifecycleKind,
  ConfigFormValuePatch,
  ConfigFormValues,
  ConfigFormValueSchema,
  FormActions,
  FormConfiguration,
} from '../types'
import type {
  ControllerMetaService,
  ControllerNode,
  ControllerScopeService,
  ControllerState,
} from '../types/controller-internal'
import { createConfigFormValueScopeStore, getConfigFormValueScopeInstanceKey } from '@moluoxixi/config-form-core'
import { isReactive, isShallow, toRaw } from 'vue'
import { collectAllConfigFormFields, collectAllConfigFormNodes } from '../utils'
import { resolveControllerFieldStates } from './controller-field-state'
import { createControllerMetaService } from './controller-meta'
import { createControllerResetService } from './controller-reset'
import {
  createControllerModelObserver,
  createControllerScopeService,
  resolveControllerValueSchema,
} from './controller-scope'
import { createControllerRowIdFactory, prepareControllerSchemaRefresh, restoreScopeService } from './controller-scope-refresh'
import { createControllerSubmitService } from './controller-submit'
import { createControllerValidationService } from './controller-validation'
import {
  cloneControllerValue,
  createInitialControllerValues,
  createResetControllerValues,
  equalControllerValues,
  normalizeControllerFieldNames,
  readControllerValue,
  setConfigFormValue,
} from './controller-values'
import { applyConfigFormReactions, applyNodeReactions } from './reactions'

const MAX_LIFECYCLE_REENTRY = 32

interface ScopedCommit<TValues extends ConfigFormValues> {
  invalidatedScopes: ConfigFormScopePath[]
  projection: ConfigFormReactionProjection<TValues>
  values: TValues
}

export function createFormSession<TValues extends ConfigFormValues>(
  options: FormConfiguration<TValues> & {
    fields: () => ControllerNode<TValues>[]
    isManualRoot: (field: string) => boolean
    flushRegistrations: () => void
    getContainerState: (address: ConfigFormFieldAddress) => ConfigFormContainerState
    source: Ref<TValues>
  },
  state: ControllerState,
) {
  const { source, flushRegistrations } = options
  const readFields = () => {
    flushRegistrations()
    return options.fields()
  }
  let disposed = false
  let lifecycleDepth = 0
  let operationLifetime = new AbortController()
  let synchronizingModel = false
  let synchronizedHostValues: TValues | undefined
  let validationService: ReturnType<typeof createControllerValidationService<TValues>> | undefined
  let metaService: ControllerMetaService | undefined

  function readFormReadonly(): ConfigFormCondition<TValues> | undefined {
    return options.readonly?.()
  }

  function reportDiagnostic(diagnostic: ConfigFormDiagnostic): void {
    try {
      options.onDiagnostic?.(diagnostic)
    }
    catch {
      // Diagnostic sinks must never make controller operations reject.
    }
  }

  const initialFields = readFields()
  const topology = resolveControllerValueSchema(initialFields, options.valueSchema)
  state.schema = topology.schema
  const createRowId = createControllerRowIdFactory(options.createRowId)
  let scopeService: ControllerScopeService | undefined = topology.scoped
    ? createControllerScopeService(
        topology.schema,
        applyExplicitDefaults(source.value, options.defaultValues) as unknown as ConfigFormJsonObject,
        createRowId,
      )
    : undefined

  let initialValues = scopeService
    ? scopeService.store.getValues() as unknown as TValues
    : createInitialControllerValues(source.value, initialFields, options.defaultValues)
  let reactionProjection = applyConfigFormReactions(initialFields, initialValues)

  if (scopeService && !equalControllerValues(initialValues, reactionProjection.values))
    applyProjectionToScope(scopeService, reactionProjection.values)
  if (scopeService)
    reactionProjection.values = scopeService.store.getValues() as unknown as TValues
  if (!equalControllerValues(source.value, reactionProjection.values))
    reactionProjection = writeValues(reactionProjection, scopeService).projection
  if (scopeService)
    initialValues = reactionProjection.values
  synchronizedHostValues = source.value
  let modelObserver = scopeService ? createControllerModelObserver(scopeService, source.value) : undefined

  function createResetValues(): TValues {
    flushRegistrations()
    return scopeService
      ? initialValues
      : createResetControllerValues(initialValues, readFields())
  }

  function listInternalInstances(nodeId?: string): ConfigFormFieldInstance[] {
    if (scopeService)
      return scopeService.listInstances(nodeId)
    return collectAllConfigFormFields(readFields()).flatMap((field) => {
      if (nodeId !== undefined && field.id !== nodeId)
        return []
      return [{
        address: { nodeId: field.id, scope: [] },
        field: field.field,
        instanceKey: field.field,
        value: cloneControllerValue(source.value[field.field]),
        valuePath: [field.field],
      }]
    })
  }

  function getFlatInstance(address: ConfigFormFieldAddress): ConfigFormFieldInstance {
    if (address.scope.length > 0)
      throw new Error(`Flat ConfigForm field ${address.nodeId} cannot use a row scope.`)
    const field = collectAllConfigFormFields(readFields()).find(item => item.id === address.nodeId)
    if (!field)
      throw new Error(`Unknown ConfigForm field node: ${address.nodeId}`)
    return {
      address: { nodeId: field.id, scope: [] },
      field: field.field,
      instanceKey: field.field,
      value: cloneControllerValue(source.value[field.field]),
      valuePath: [field.field],
    }
  }

  function getInternalInstance(address: ConfigFormFieldAddress): ConfigFormFieldInstance {
    synchronizeScopedModel()
    return scopeService ? scopeService.getInstance(address) : getFlatInstance(address)
  }

  function resolveRootInstanceKey(field: string): string {
    flushRegistrations()
    const definition = scopeService?.getRootDefinition(field)
    return definition ? getConfigFormValueScopeInstanceKey(definition.nodeId, []) : field
  }

  function renewOperationLifetime(reason: string): void {
    operationLifetime.abort(reason)
    operationLifetime = new AbortController()
  }

  function notifyInvalidatedScopes(scopes: readonly ConfigFormScopePath[]): void {
    for (const scope of scopes)
      options.onScopeInvalidated?.(cloneScope(scope))
  }

  function synchronizeScopedModel(): TValues | undefined {
    flushRegistrations()
    if (!scopeService || synchronizingModel || disposed)
      return
    const hostValues = source.value
    if (hostValues === synchronizedHostValues && (isShallow(source) || isReactive(hostValues)))
      return
    const observation = modelObserver?.prepare(hostValues)
    if (!observation?.changed) {
      const ownedValues = scopeService.store.getValues() as unknown as TValues
      if (equalControllerValues(hostValues, ownedValues)) {
        synchronizedHostValues = hostValues
        return ownedValues
      }
    }
    synchronizedHostValues = undefined

    synchronizingModel = true
    try {
      // Reconcile row references against the host before passing a proxy-free snapshot to Core.
      const before = hasLifecycle('form.valuesChange') ? scopeService.store.getValues() as unknown as TValues : undefined
      const snapshot = cloneControllerValue(hostValues) as unknown as ConfigFormJsonObject
      const mutation = scopeService.store.replaceValues(snapshot, observation?.retainedArrays)
      let next = mutation.values as unknown as TValues
      let projection = applyConfigFormReactions(readFields(), next)
      let retired = mutation.invalidatedScopes
      if (!equalControllerValues(next, projection.values)) {
        const projected = applyProjectionToScope(scopeService, projection.values)
        retired = mergeInvalidatedScopes(retired, projected.invalidatedScopes)
        next = projected.values as unknown as TValues
      }
      projection = { ...projection, values: next }
      if (!equalControllerValues(hostValues, next)) {
        const accepted = writeValues(projection, scopeService)
        if (accepted.projection !== projection)
          retired = modelObserver?.retired(scopeService) ?? []
        projection = accepted.projection
        next = projection.values
      }
      if (retired.length)
        renewOperationLifetime('value scope replaced')
      reactionProjection = projection
      observeHostEcho(source.value)
      const instances = listInternalInstances()
      validationService?.invalidate('external values replaced')
      validationService?.reconcileInstances(instances)
      metaService?.reconcileInstances(instances)
      notifyInvalidatedScopes(retired)
      metaService?.commitMeta()
      if (before)
        scheduleValuesChange(before, next, { instancesChanged: retired.length > 0 })
      scheduleReactionValidation(projection.validate, undefined, reactionProjection)
      return next
    }
    finally {
      synchronizingModel = false
    }
  }

  // Internal comparisons can read the host directly. Core already returns a snapshot.
  function readValues(): TValues {
    flushRegistrations()
    if (!scopeService)
      return source.value
    return synchronizeScopedModel() ?? scopeService.store.getValues() as unknown as TValues
  }

  function getValues(): TValues {
    const values = readValues()
    return scopeService ? values : cloneControllerValue(values)
  }

  function getValue<TField extends string>(
    field: TField,
  ): ConfigFormFieldValue<TValues, TField> {
    flushRegistrations()
    return scopeService ? getValues()[field] : cloneControllerValue(source.value[field])
  }

  function getInstanceValue(address: ConfigFormFieldAddress): ConfigFormJsonValue | undefined {
    return getInternalInstance(address).value
  }

  function getInstanceKey(address: ConfigFormFieldAddress): string {
    synchronizeScopedModel()
    return scopeService ? scopeService.getInstanceKey(address) : getFlatInstance(address).instanceKey
  }

  function listFieldInstances(nodeId?: string): readonly ConfigFormFieldInstance[] {
    synchronizeScopedModel()
    return listInternalInstances(nodeId)
  }

  function resolvePolicy(
    values: TValues,
    projection?: ConfigFormReactionProjection<TValues>,
  ) {
    const fields = readFields()
    const nodes = collectAllConfigFormNodes(fields)
    const nextProjection = projection ?? applyNodeReactions(nodes, values)
    const readonly = readFormReadonly()
    // Only user-supplied conditions need a private copy of the projected values.
    const dynamic = typeof readonly === 'function' || nodes.some(node =>
      typeof node.visible === 'function' || typeof node.hidden === 'function'
      || (node.slots && (typeof node.props?.readonly === 'function' || typeof node.props?.disabled === 'function'))
      || ('field' in node && (typeof node.required === 'function'
        || typeof node.readonly === 'function' || typeof node.disabled === 'function')))
    const policyValues = dynamic ? cloneControllerValue(nextProjection.values) : nextProjection.values
    const projectedStates = {
      ...nextProjection.states,
      ...(options.reactionProjection?.()?.states ?? {}),
    }
    reactionProjection = nextProjection
    return resolveControllerFieldStates(nodes, policyValues, projectedStates, readonly, dynamic, scopeService)
  }

  function bindingSnapshot() {
    synchronizeScopedModel()
    const values = toRaw(source.value)
    return { ...resolvePolicy(values), values, props: { ...reactionProjection.props, ...options.reactionProjection?.()?.props } }
  }

  const meta = createControllerMetaService({
    listInstances: listInternalInstances,
    get onMetaChange() { return options.onMetaChange },
    readResetValues: createResetValues,
    readValues,
    get scoped() { return Boolean(scopeService) },
  }, state)
  metaService = meta

  const validation = createControllerValidationService({
    resolvePolicy,
    get onErrorsChange() { return options.onErrorsChange },
    onIssuesChange: options.onIssuesChange,
    onValidatingChange: options.onValidatingChange,
    readValues() {
      synchronizeScopedModel()
      return source.value
    },
  }, state)
  validationService = validation

  function hasLifecycle(kind: ConfigFormLifecycleKind): boolean {
    return options.onLifecycle !== undefined && (options.shouldRunLifecycle?.(kind) ?? true)
  }

  async function runLifecycle(
    kind: ConfigFormLifecycleKind,
    input: ConfigFormLifecycleInput<TValues> = {},
  ): Promise<boolean> {
    if (disposed || operationLifetime.signal.aborted)
      return false
    if (!hasLifecycle(kind))
      return true
    if (lifecycleDepth >= MAX_LIFECYCLE_REENTRY) {
      reportDiagnostic({
        code: 'CONFIG_FORM_LIFECYCLE_REENTRY_LIMIT',
        kind,
        message: `ConfigForm lifecycle reentry exceeded ${MAX_LIFECYCLE_REENTRY} active hooks.`,
      })
      return false
    }

    const lifetime = operationLifetime
    const address = input.address ? cloneAddress(input.address) : undefined
    const scope = input.scope ? cloneScope(input.scope) : address?.scope
    lifecycleDepth += 1
    try {
      const result = await awaitControllerLifecycle(options.onLifecycle?.(kind, {
        kind,
        values: input.values === undefined ? getValues() : cloneControllerValue(input.values),
        ...(input.previousValues === undefined
          ? {}
          : { previousValues: cloneControllerValue(input.previousValues) }),
        errors: input.errors ? cloneControllerValue(input.errors) : validation.getErrors(),
        ...(input.fields === undefined ? {} : { fields: [...input.fields] }),
        ...(address === undefined ? {} : { address }),
        ...(scope === undefined ? {} : { scope: cloneScope(scope) }),
        signal: lifetime.signal,
      }), lifetime.signal)
      return result !== false
        && !disposed
        && operationLifetime === lifetime
        && !lifetime.signal.aborted
    }
    catch (cause) {
      if (!disposed && operationLifetime === lifetime && !lifetime.signal.aborted) {
        reportDiagnostic({
          cause,
          code: 'CONFIG_FORM_LIFECYCLE_ERROR',
          kind,
          message: cause instanceof Error ? cause.message : String(cause),
        })
      }
      return false
    }
    finally {
      lifecycleDepth = Math.max(0, lifecycleDepth - 1)
    }
  }

  function scheduleValuesChange(
    previousValues: TValues,
    values: TValues,
    input: Pick<ConfigFormLifecycleInput<TValues>, 'address' | 'scope'> & { instancesChanged?: boolean } = {},
  ): void {
    if (!hasLifecycle('form.valuesChange') || (!input.instancesChanged && equalControllerValues(previousValues, values)))
      return
    void runLifecycle('form.valuesChange', { address: input.address, scope: input.scope, previousValues, values })
  }

  function projected<P>(
    source: Record<string, P> | undefined,
    target: string | ConfigFormFieldAddress,
    field?: string,
  ) {
    if (!source)
      return
    if (typeof target === 'string')
      return source[target]
    const root = field !== undefined && (!scopeService || scopeService.getRootDefinition(field)?.nodeId === target.nodeId)
    return source[getConfigFormValueScopeInstanceKey(target.nodeId, target.scope)]
      ?? source[target.nodeId]
      ?? (root ? source[field] : undefined)
  }

  function getReactionProps(target: string | ConfigFormFieldAddress, field?: string): ConfigFormAttrs {
    return {
      ...projected(reactionProjection.props, target, field),
      ...projected(options.reactionProjection?.()?.props, target, field),
    }
  }

  function getReactionState(target: string | ConfigFormFieldAddress, field?: string) {
    return {
      ...projected(reactionProjection.states, target, field),
      ...projected(options.reactionProjection?.()?.states, target, field),
    }
  }

  function reconcileInstanceState(commitMeta = true): void {
    const instances = listInternalInstances()
    validation.reconcileInstances(instances)
    meta.reconcileInstances(instances)
    if (commitMeta)
      meta.commitMeta()
  }

  function finalizeScopedMutation(
    previousValues: TValues,
    mutation: ConfigFormValueScopeMutationResult,
    commitOptions: {
      address?: ConfigFormFieldAddress
      clearInstanceKeys?: readonly string[]
      commitMeta?: boolean
      projection?: ConfigFormReactionProjection<TValues>
      emitFieldChange?: boolean
      field?: string
      notifyValuesChange?: boolean
      scope?: ConfigFormScopePath
    } = {},
  ): ScopedCommit<TValues> {
    if (!scopeService)
      throw new Error('ConfigForm value scopes are not enabled.')
    let next = mutation.values as unknown as TValues
    let projection = commitOptions.projection ?? applyConfigFormReactions(readFields(), next)
    let invalidatedScopes = mutation.invalidatedScopes.map(cloneScope)
    if (!equalControllerValues(next, projection.values)) {
      const projected = applyProjectionToScope(scopeService, projection.values)
      next = projected.values as unknown as TValues
      invalidatedScopes = mergeInvalidatedScopes(invalidatedScopes, projected.invalidatedScopes)
    }

    projection = { ...projection, values: next }
    const accepted = writeValues(projection, scopeService, { previousValues, invalidatedScopes })
    if (accepted.projection !== projection) {
      scopeService = accepted.service!
      invalidatedScopes = modelObserver?.retired(scopeService) ?? []
      projection = accepted.projection
      next = projection.values
      modelObserver = createControllerModelObserver(scopeService, accepted.host)
      synchronizedHostValues = accepted.host
    }
    else {
      observeHostEcho(accepted.host)
    }
    if (invalidatedScopes.length > 0)
      renewOperationLifetime('value scope invalidated')
    reactionProjection = projection
    // A commit that leaves the values unchanged (a scoped update re-committing touched
    // roots, for example) must not invalidate work in flight: doing so silently
    // discarded validation that had just produced issues. Comparing is only worth its
    // cost while something is actually in flight; otherwise keep the plain invalidation.
    if (!validation.getValidating() || !equalControllerValues(previousValues, next))
      validation.invalidate('scoped values committed')
    reconcileInstanceState(false)
    notifyInvalidatedScopes(invalidatedScopes)
    if (commitOptions.clearInstanceKeys !== undefined)
      validation.clearErrors(commitOptions.clearInstanceKeys)
    if (commitOptions.commitMeta !== false)
      meta.commitMeta()

    if (commitOptions.emitFieldChange) {
      const instance = commitOptions.address
        ? scopeService.getInstance(commitOptions.address)
        : undefined
      const field = instance?.field ?? commitOptions.field
      if (field !== undefined) {
        options.onFieldChange?.({
          ...(instance
            ? { address: cloneAddress(instance.address), scope: cloneScope(instance.address.scope) }
            : {}),
          field,
          value: cloneControllerValue(instance ? instance.value : next[field]),
          values: cloneControllerValue(next),
        })
      }
    }
    notifyChange(next)
    if (commitOptions.notifyValuesChange !== false) {
      scheduleValuesChange(previousValues, next, {
        instancesChanged: invalidatedScopes.length > 0,
        ...(commitOptions.address ? { address: cloneAddress(commitOptions.address) } : {}),
        ...(commitOptions.scope ? { scope: cloneScope(commitOptions.scope) } : {}),
      })
    }
    return { invalidatedScopes, projection, values: next }
  }

  /** Finalize row identities only after the host has accepted, reordered or rejected the write. */
  function writeValues(
    projection: ConfigFormReactionProjection<TValues>,
    service?: ControllerScopeService,
    mutation?: { previousValues: TValues, invalidatedScopes: readonly ConfigFormScopePath[] },
  ) {
    const wasSynchronizing = synchronizingModel
    synchronizedHostValues = undefined
    synchronizingModel = true
    try {
      const proposed = projection.values
      source.value = cloneControllerValue(proposed)
      const host = source.value
      if (equalControllerValues(host, proposed))
        return { host, service, projection }

      let values = host
      if (service) {
        // Core may have retired rows that the setter kept. Recover their original identities.
        const rejected = mutation && equalControllerValues(host, mutation.previousValues)
        const restore = mutation && (rejected || mutation.invalidatedScopes.length)
        if (restore)
          service = restoreScopeService(service.schema, mutation.previousValues as ConfigFormJsonObject, modelObserver?.rowIds(), createRowId)
        if (rejected) {
          values = service.store.getValues() as unknown as TValues
        }
        else {
          const order = createControllerModelObserver(service, restore ? mutation.previousValues : proposed)
          const retained = order.prepare(host, true).retainedArrays
          values = service.store.replaceValues(cloneControllerValue(host) as ConfigFormJsonObject, retained).values as unknown as TValues
        }
      }
      return { host, service, projection: { ...applyConfigFormReactions(readFields(), values), values } }
    }
    finally {
      synchronizingModel = wasSynchronizing
    }
  }

  function notifyChange(values: TValues): void {
    options.onChange?.(cloneControllerValue(values))
  }

  function observeHostEcho(host: TValues): void {
    modelObserver?.observe(host)
    synchronizedHostValues = host
  }

  function commitFlatValues(
    values: TValues,
    fieldsToClear?: string[],
    notifyValuesChange = true,
    change?: { field: string, address?: ConfigFormFieldAddress, previous: TValues },
  ): ConfigFormReactionProjection<TValues> {
    if (disposed)
      return reactionProjection
    const previousValues = change?.previous ?? (hasLifecycle('form.valuesChange') ? getValues() : readValues())
    reactionProjection = writeValues(applyConfigFormReactions(readFields(), values)).projection
    validation.invalidate(change ? 'field value committed' : 'values committed')
    validation.clearErrors(fieldsToClear)
    meta.commitMeta()
    const committed = reactionProjection.values
    const address = change?.address
    if (change) {
      options.onFieldChange?.({
        ...(address ? { address: cloneAddress(address), scope: cloneScope(address.scope) } : {}),
        field: change.field,
        value: cloneControllerValue(committed[change.field]),
        values: cloneControllerValue(committed),
      })
    }
    notifyChange(committed)
    if (notifyValuesChange)
      scheduleValuesChange(previousValues, committed, address ? { address } : {})
    return reactionProjection
  }

  function patchScopedRootFields(
    values: TValues,
    fieldNames: readonly string[],
  ): ConfigFormValueScopeMutationResult {
    if (!scopeService)
      throw new Error('ConfigForm value scopes are not enabled.')
    const patch = Object.fromEntries(fieldNames
      .filter(field => Object.hasOwn(values, field))
      .map(field => [field, values[field]])) as ConfigFormJsonObject
    return scopeService.store.patchValues(patch, fieldNames.filter(field => !Object.hasOwn(values, field)))
  }

  function commitValues(
    values: TValues,
    fieldsToClear?: string[],
    notifyValuesChange = true,
    patchRootFields = false,
  ): ConfigFormReactionProjection<TValues> {
    if (!scopeService)
      return commitFlatValues(values, fieldsToClear, notifyValuesChange)
    if (disposed)
      return reactionProjection
    const previousValues = getValues()
    const mutation = patchRootFields
      ? patchScopedRootFields(values, fieldsToClear ?? [])
      : scopeService.store.replaceValues(values as unknown as ConfigFormJsonObject)
    return finalizeScopedMutation(previousValues, mutation, {
      clearInstanceKeys: fieldsToClear?.map(resolveRootInstanceKey),
      notifyValuesChange,
    }).projection
  }

  function commitFlatFieldValue(
    field: string,
    value: unknown,
    address?: ConfigFormFieldAddress,
  ): ConfigFormReactionProjection<TValues> {
    if (disposed)
      return reactionProjection
    const previous = hasLifecycle('form.valuesChange') ? getValues() : readValues()
    const values = { ...previous }
    setConfigFormValue(values, field, value)
    return commitFlatValues(values, [field], true, { field, address, previous })
  }

  function commitRootFieldValue(
    field: string,
    value: unknown,
  ): ConfigFormReactionProjection<TValues> {
    if (!scopeService)
      return commitFlatFieldValue(field, value)
    if (disposed)
      return reactionProjection
    const previousValues = getValues()
    const definition = scopeService.getRootDefinition(field)
    let mutation: ConfigFormValueScopeMutationResult
    let address: ConfigFormFieldAddress | undefined
    if (definition) {
      address = { nodeId: definition.nodeId, scope: [] }
      mutation = scopeService.store.setValue(
        definition.nodeId,
        value as ConfigFormJsonValue,
        [],
      )
    }
    else {
      mutation = scopeService.store.patchValues({ [field]: value as ConfigFormJsonValue })
    }
    return finalizeScopedMutation(previousValues, mutation, {
      ...(address ? { address } : {}),
      clearInstanceKeys: [address ? scopeService.getInstanceKey(address) : field],
      emitFieldChange: true,
      field,
    }).projection
  }

  function applyValuePatch(patch: ConfigFormValuePatch): void {
    if (disposed)
      return
    if (!patch || typeof patch !== 'object' || Array.isArray(patch))
      throw new Error('ConfigForm value patch must be an object.')
    const instances = patch.instances === undefined ? [] : patch.instances
    if (!Array.isArray(instances))
      throw new Error('ConfigForm value patch instances must be an array.')
    const corePatch: ConfigFormValueScopePatch = {
      set: patch.set,
      remove: patch.remove,
      instances: Array.from(instances, (instance) => {
        if (!instance?.address || !Array.isArray(instance.address.scope))
          throw new Error('ConfigForm value patch requires a stable field address.')
        const { address, ...operation } = instance
        return { ...operation, nodeId: address.nodeId, scope: address.scope }
      }),
    }
    const previousValues = getValues()
    if (!scopeService) {
      // Share patch validation without restricting unrelated non-JSON host values.
      const store = createConfigFormValueScopeStore({
        scopes: [],
        fields: collectAllConfigFormFields(readFields()).map(field => ({ nodeId: field.id, field: field.field })),
      })
      const mutation = store.applyPatch(corePatch)
      const next = cloneControllerValue(previousValues)
      Object.entries(mutation.values).forEach(([field, value]) => setConfigFormValue(next, field, value))
      patch.remove?.forEach(field => delete next[field])
      const removedFields = instances.filter(instance => instance.remove)
        .map(instance => store.resolvePath(instance.address.nodeId, instance.address.scope)[0] as string)
      removedFields.forEach(field => delete next[field])
      const projection = commitFlatValues(next, [...Object.keys(mutation.values), ...(patch.remove ?? []), ...removedFields])
      scheduleReactionValidation(projection.validate)
      return
    }

    const service = scopeService
    const clearInstanceKeys = [...new Set([
      ...Object.keys(patch.set ?? {}).map(resolveRootInstanceKey),
      ...(patch.remove ?? []).map(resolveRootInstanceKey),
      ...instances.map(instance => service.getInstanceKey(instance.address)),
    ])]
    const prepared = service.store.transaction((store) => {
      const mutation = store.applyPatch(corePatch)
      let projection = applyConfigFormReactions(readFields(), mutation.values as unknown as TValues)
      let invalidatedScopes = mutation.invalidatedScopes.map(cloneScope)
      if (!equalControllerValues(mutation.values, projection.values)) {
        const projected = applyProjectionToScope({ ...service, store }, projection.values)
        invalidatedScopes = mergeInvalidatedScopes(invalidatedScopes, projected.invalidatedScopes)
      }
      projection = { ...projection, values: store.getValues() as unknown as TValues }
      return { mutation: { ...mutation, values: projection.values as unknown as ConfigFormJsonObject, invalidatedScopes }, projection }
    })
    const commit = finalizeScopedMutation(previousValues, prepared.mutation, {
      clearInstanceKeys,
      projection: prepared.projection,
    })
    scheduleReactionValidation(commit.projection.validate, undefined, commit.projection)
  }

  function setValue<TField extends string>(
    field: TField,
    value: ConfigFormFieldValue<TValues, NoInfer<TField>>,
  ): void {
    if (disposed)
      return
    const projection = commitRootFieldValue(field, value)
    scheduleReactionValidation(projection.validate)
  }

  function setInstanceValue(address: ConfigFormFieldAddress, value: ConfigFormJsonValue): void {
    if (disposed)
      return
    if (!scopeService) {
      const instance = getFlatInstance(address)
      const projection = commitFlatFieldValue(instance.field, value, address)
      scheduleReactionValidation(projection.validate, instance.instanceKey)
      return
    }
    const previousValues = getValues()
    const instance = scopeService.getInstance(address)
    const mutation = scopeService.store.setValue(address.nodeId, value, address.scope)
    const commit = finalizeScopedMutation(previousValues, mutation, {
      address,
      clearInstanceKeys: [instance.instanceKey],
      emitFieldChange: true,
    })
    scheduleReactionValidation(commit.projection.validate, instance.instanceKey)
  }

  function setValues(values: Partial<TValues>, replace?: false): void
  function setValues(values: TValues, replace: true): void
  function setValues(
    ...args: [values: Partial<TValues>, replace?: false] | [values: TValues, replace: true]
  ): void {
    if (disposed)
      return
    const next = args[1] === true ? cloneControllerValue(args[0]) : getValues()
    if (args[1] !== true) {
      Object.entries(args[0]).forEach(([field, value]) => {
        setConfigFormValue(next, field, value)
      })
    }
    const projection = commitValues(next as TValues, Object.keys(args[0]), true, args[1] !== true)
    scheduleReactionValidation(projection.validate)
  }

  function applyFieldChange(request: ConfigFormFieldChangeRequest<TValues>): void {
    if (disposed)
      return
    const projection = commitRootFieldValue(request.field, request.value)
    const instanceKey = resolveRootInstanceKey(request.field)
    void validation.validateField(instanceKey, 'change', projection)
    scheduleReactionValidation(projection.validate, instanceKey)
  }

  function applyFieldInstanceChange(request: ConfigFormFieldInstanceChangeRequest): void {
    if (disposed)
      return
    if (!scopeService) {
      const instance = getFlatInstance(request.address)
      const projection = commitFlatFieldValue(instance.field, request.value, request.address)
      void validation.validateField(instance.instanceKey, 'change', projection)
      scheduleReactionValidation(projection.validate, instance.instanceKey)
      return
    }
    const previousValues = getValues()
    const instance = scopeService.getInstance(request.address)
    const mutation = scopeService.store.setValue(
      request.address.nodeId,
      request.value,
      request.address.scope,
    )
    const commit = finalizeScopedMutation(previousValues, mutation, {
      address: request.address,
      clearInstanceKeys: [instance.instanceKey],
      emitFieldChange: true,
    })
    void validation.validateField(instance.instanceKey, 'change', commit.projection)
    scheduleReactionValidation(commit.projection.validate, instance.instanceKey)
  }

  function scheduleReactionValidation(
    targets: string[],
    excludedInstanceKey?: string,
    projection?: ConfigFormReactionProjection<TValues>,
  ): void {
    if (disposed)
      return
    for (const key of new Set(targets.flatMap(resolveReactionTargetInstanceKeys))) {
      if (key !== excludedInstanceKey)
        void validation.validateField(key, 'change', projection)
    }
  }

  function resolveReactionTargetInstanceKeys(target: string): string[] {
    if (!scopeService)
      return [resolveRootInstanceKey(target)]
    const byNodeId = scopeService.listInstances(target)
    if (byNodeId.length > 0)
      return byNodeId.map(instance => instance.instanceKey)
    const root = scopeService.getRootDefinition(target)
    return root ? [scopeService.getInstanceKey({ nodeId: root.nodeId, scope: [] })] : []
  }

  function initializeDefaults(roots: ReadonlyMap<string, { defaultValue?: unknown }>) {
    let next: TValues | undefined
    for (const [field, rules] of roots) {
      if (rules.defaultValue === undefined)
        continue
      if (!Object.hasOwn(initialValues, field))
        setConfigFormValue(initialValues, field, rules.defaultValue)
      if (Object.hasOwn(source.value, field))
        continue
      next ??= { ...source.value }
      setConfigFormValue(next, field, rules.defaultValue)
    }
    if (next)
      commitFlatValues(next, [], false)
  }

  function updateValueSchema(schema?: ConfigFormValueSchema) {
    if (disposed)
      return false
    const nodes = readFields()
    const { schema: nextSchema, scoped } = resolveControllerValueSchema(nodes, schema)
    if (scoped === Boolean(scopeService)
      && equalControllerValues(state.schema, nextSchema)) {
      return false
    }

    const previousValues = source.value
    const candidate = prepareControllerSchemaRefresh({
      createRowId,
      isManualRoot: options.isManualRoot,
      previousSchema: state.schema,
      previousService: scopeService,
      resetValues: initialValues,
      schema: nextSchema,
      scoped,
      values: previousValues,
    })
    let projection = applyConfigFormReactions(nodes, candidate.values)
    if (candidate.scopeService) {
      if (!equalControllerValues(candidate.values, projection.values))
        applyProjectionToScope(candidate.scopeService, projection.values)
      projection = { ...projection, values: candidate.scopeService.store.getValues() as unknown as TValues }
    }
    const valuesChanged = !equalControllerValues(previousValues, projection.values)
    if (valuesChanged)
      projection = writeValues(projection, candidate.scopeService).projection
    const instances = candidate.scopeService?.listInstances() ?? candidate.instances
    const surviving = instances.filter(instance => candidate.previousKeys.has(instance.instanceKey))
    const errors = validation.getErrors()
    const remapped = surviving.some(instance => candidate.previousKeys.get(instance.instanceKey) !== instance.instanceKey)

    const currentKeys = new Set(instances.map(instance => instance.instanceKey))
    const unboundInstances: ConfigFormFieldInstance[] = !scopeService && !candidate.scopeService
      ? Object.keys(errors).filter(key => !candidate.previousInstanceKeys.has(key) && !currentKeys.has(key)).map(key => ({
          address: { nodeId: key, scope: [] },
          field: key,
          instanceKey: key,
          value: cloneControllerValue(projection.values[key]),
          valuePath: [key],
        }))
      : []

    const retired = modelObserver?.retired(candidate.scopeService) ?? []
    scopeService = candidate.scopeService
    synchronizedHostValues = undefined
    initialValues = candidate.resetValues
    reactionProjection = projection
    modelObserver = scopeService ? createControllerModelObserver(scopeService, source.value) : undefined
    synchronizedHostValues = source.value
    state.schema = nextSchema
    cancelPending('value schema updated')
    if (remapped) {
      validation.setErrors(Object.fromEntries(surviving.flatMap((instance) => {
        const messages = errors[candidate.previousKeys.get(instance.instanceKey)!]
        return messages ? [[instance.instanceKey, messages]] : []
      })))
    }
    else {
      validation.reconcileInstances([...surviving, ...unboundInstances])
    }
    meta.refreshSchema(instances, candidate.previousKeys, candidate.defaults, candidate.previousInstanceKeys)
    notifyInvalidatedScopes(retired)
    meta.commitMeta()
    if (valuesChanged)
      notifyChange(projection.values)
    scheduleReactionValidation(projection.validate, undefined, projection)
    return true
  }

  function refreshReactions(change?: 'rules' | 'conditions' | 'host'): void {
    if (disposed)
      return
    if (change) {
      renewOperationLifetime(`form ${change} changed`)
      if (change !== 'rules')
        validation.clearErrors()
    }
    const values = readValues()
    const projection = applyConfigFormReactions(readFields(), values)
    if (scopeService) {
      if (!equalControllerValues(values, projection.values)) {
        const mutation = applyProjectionToScope(scopeService, projection.values)
        const commit = finalizeScopedMutation(values, mutation, { notifyValuesChange: false })
        scheduleReactionValidation(commit.projection.validate, undefined, commit.projection)
        return
      }
      reactionProjection = projection
      validation.invalidate('reactions refreshed')
      reconcileInstanceState()
      scheduleReactionValidation(projection.validate, undefined, projection)
      return
    }

    reactionProjection = projection
    validation.invalidate('reactions refreshed')
    if (!equalControllerValues(values, projection.values)) {
      reactionProjection = writeValues(projection).projection
      notifyChange(reactionProjection.values)
    }
    meta.commitMeta()
    scheduleReactionValidation(reactionProjection.validate, undefined, reactionProjection)
  }

  function cancelPending(reason: string): void {
    renewOperationLifetime(reason)
    validation.invalidate(reason)
  }

  function beginReset(): void {
    cancelPending('form reset')
  }

  const resetFlat = createControllerResetService({
    beginReset,
    clearTouched: meta.clearTouched,
    commitValues,
    createResetValues,
    readValues,
    runLifecycle,
  })

  async function resetForm(fields?: ConfigFormFieldSelector<TValues>): Promise<boolean> {
    if (disposed)
      return false
    if (!scopeService)
      return resetFlat(fields as string | string[] | undefined)

    beginReset()
    const fieldNames = normalizeControllerFieldNames(fields as string | string[] | undefined)
    const previousValues = getValues()
    if (fieldNames === undefined) {
      meta.clearTouched()
      const mutation = scopeService.store.replaceValues(createResetValues() as unknown as ConfigFormJsonObject)
      const commit = finalizeScopedMutation(previousValues, mutation, {
        commitMeta: false,
        notifyValuesChange: false,
      })
      validation.clearErrors()
      meta.recaptureBaseline()
      meta.commitMeta()
      return runLifecycle('form.reset', { values: commit.values })
    }

    const instanceKeys = fieldNames.map(resolveRootInstanceKey)
    meta.clearTouched(instanceKeys)
    const next = getValues()
    const resetValues = createResetValues()
    fieldNames.forEach((field) => {
      if (Object.hasOwn(resetValues, field))
        setConfigFormValue(next, field, resetValues[field])
      else
        delete next[field]
    })
    const mutation = patchScopedRootFields(next, fieldNames)
    const commit = finalizeScopedMutation(previousValues, mutation, {
      clearInstanceKeys: instanceKeys,
      notifyValuesChange: false,
    })
    return runLifecycle('form.reset', { fields: fieldNames, values: commit.values })
  }

  async function validate(): Promise<boolean> {
    if (disposed)
      return false
    const values = getValues()
    const result = await validation.validateValues(values)
    if (result.status === 'stale')
      return false
    const kind = result.status === 'valid' ? 'form.validationSuccess' : 'form.validationFailure'
    const allowed = !hasLifecycle(kind) || await runLifecycle(kind, { values })
    return allowed
      && result.status === 'valid'
      && equalControllerValues(readValues(), values)
      && (result.conditionsCurrent?.() ?? true)
  }

  function validateField(field: string, trigger?: Parameters<typeof validation.validateField>[1]): Promise<boolean> {
    return validation.validateField(resolveRootInstanceKey(field), trigger)
  }

  function validateInstance(
    address: ConfigFormFieldAddress,
    trigger?: Parameters<typeof validation.validateField>[1],
  ): Promise<boolean> {
    return validation.validateField(getInstanceKey(address), trigger)
  }

  function clearValidate(fields?: ConfigFormFieldSelector<TValues>): void {
    renewOperationLifetime('validation cleared')
    const fieldNames = normalizeControllerFieldNames(fields as string | string[] | undefined)
    validation.clearValidate(fieldNames?.map(resolveRootInstanceKey))
  }

  function clearInstanceValidate(
    addresses: ConfigFormFieldAddress | readonly ConfigFormFieldAddress[],
  ): void {
    const list = Array.isArray(addresses) ? addresses : [addresses]
    const instanceKeys = list.map(getInstanceKey)
    renewOperationLifetime('instance validation cleared')
    validation.clearValidate(instanceKeys)
  }

  function getFieldMeta(field: string) {
    synchronizeScopedModel()
    const definition = scopeService?.getRootDefinition(field)
    const instance = definition && scopeService?.getInstance({ nodeId: definition.nodeId, scope: [] })
    return meta.getFieldMeta(instance?.instanceKey ?? field, instance)
  }

  function getInstanceMeta(address: ConfigFormFieldAddress) {
    const instance = getInternalInstance(address)
    return meta.getFieldMeta(instance.instanceKey, instance)
  }

  function setTouched(): void
  function setTouched(touched: boolean): void
  function setTouched(fields: ConfigFormFieldSelector<TValues>, touched?: boolean): void
  function setTouched(
    fieldsOrTouched?: ConfigFormFieldSelector<TValues> | boolean,
    touched = true,
  ): void {
    if (disposed)
      return
    if (fieldsOrTouched === undefined || typeof fieldsOrTouched === 'boolean') {
      const nextTouched = typeof fieldsOrTouched === 'boolean' ? fieldsOrTouched : true
      if (!nextTouched) {
        meta.clearTouched()
        meta.commitMeta()
      }
      else {
        meta.setTouched(Object.keys(meta.getMeta().fields), true)
      }
      return
    }
    const fieldNames = normalizeControllerFieldNames(fieldsOrTouched as string | string[]) ?? []
    meta.setTouched(fieldNames.map(resolveRootInstanceKey), touched)
  }

  function setInstanceTouched(address: ConfigFormFieldAddress, touched = true): void {
    if (!disposed)
      meta.setTouched([getInstanceKey(address)], touched)
  }

  const submit = createControllerSubmitService({
    getErrors: validation.getErrors,
    resolvePolicy,
    getValues,
    hasLifecycle,
    isActive: () => !disposed,
    getOperationToken: () => operationLifetime,
    isOperationCurrent: token => !disposed && token === operationLifetime && !operationLifetime.signal.aborted,
    get onError() { return options.onError },
    get onSubmit() { return options.onSubmit },
    readValues,
    reportDiagnostic,
    runLifecycle,
    get scoped() { return Boolean(scopeService) },
    setTouched: instanceKeys => meta.setTouched(instanceKeys),
    validateValues: validation.validateValues,
  }, state)

  function requireScopeService(scopeId?: string, parentScope: ConfigFormScopePath = [], rowId?: string): ControllerScopeService {
    if (scopeId && disposed)
      throw new Error('ConfigForm controller is disposed.')
    if (!scopeService)
      throw new Error('ConfigForm value scopes are not enabled.')
    if (scopeId) {
      const scope = rowId ? [...parentScope, { scopeId, rowId }] : parentScope
      const state = options.getContainerState({ nodeId: scopeId, scope })
      if (state.disabled || state.readonly || !state.visible)
        throw new Error(`Array scope "${scopeId}" is locked.`)
    }
    return scopeService
  }

  function listRows(scopeId: string, parentScope: ConfigFormScopePath = []) {
    synchronizeScopedModel()
    return requireScopeService().store.listRows(scopeId, parentScope)
  }

  function appendRow(
    scopeId: string,
    value?: ConfigFormJsonObject,
    parentScope: ConfigFormScopePath = [],
  ): ConfigFormValueScopeRowMutationResult {
    const service = requireScopeService(scopeId, parentScope)
    const previousValues = getValues()
    const result = service.store.appendRow(scopeId, value, parentScope)
    return finalizeRowMutation(result, previousValues, result.row.scope)
  }

  function insertRow(
    scopeId: string,
    index: number,
    value?: ConfigFormJsonObject,
    parentScope: ConfigFormScopePath = [],
  ): ConfigFormValueScopeRowMutationResult {
    const service = requireScopeService(scopeId, parentScope)
    const previousValues = getValues()
    const result = service.store.insertRow(scopeId, index, value, parentScope)
    return finalizeRowMutation(result, previousValues, result.row.scope)
  }

  function duplicateRow(
    scopeId: string,
    rowId: string,
    parentScope: ConfigFormScopePath = [],
  ): ConfigFormValueScopeRowMutationResult {
    const service = requireScopeService(scopeId, parentScope, rowId)
    const previousValues = getValues()
    const result = service.store.duplicateRow(scopeId, rowId, parentScope)
    return finalizeRowMutation(result, previousValues, result.row.scope)
  }

  function removeRow(
    scopeId: string,
    rowId: string,
    parentScope: ConfigFormScopePath = [],
  ): ConfigFormValueScopeRemoveResult {
    const service = requireScopeService(scopeId, parentScope, rowId)
    const previousValues = getValues()
    const result = service.store.removeRow(scopeId, rowId, parentScope)
    const commit = finalizeScopedMutation(previousValues, result, { scope: result.removedRow.scope })
    scheduleReactionValidation(commit.projection.validate, undefined, commit.projection)
    return {
      ...result,
      invalidatedScopes: commit.invalidatedScopes,
      values: commit.values as unknown as ConfigFormJsonObject,
    }
  }

  function moveRow(
    scopeId: string,
    rowId: string,
    toIndex: number,
    parentScope: ConfigFormScopePath = [],
  ): ConfigFormValueScopeRowMutationResult {
    const service = requireScopeService(scopeId, parentScope, rowId)
    const previousValues = getValues()
    const result = service.store.moveRow(scopeId, rowId, toIndex, parentScope)
    return finalizeRowMutation(result, previousValues, result.row.scope)
  }

  function finalizeRowMutation(
    result: ConfigFormValueScopeRowMutationResult,
    previousValues: TValues,
    scope: ConfigFormScopePath,
  ): ConfigFormValueScopeRowMutationResult {
    const commit = finalizeScopedMutation(previousValues, result, { scope })
    scheduleReactionValidation(commit.projection.validate, undefined, commit.projection)
    let { row, path } = result
    if (commit.values !== result.values && modelObserver) {
      const location = modelObserver.rowLocation(scope)
      path = location.path
      row = { ...row, index: location.index, value: cloneControllerValue(readControllerValue(commit.values, path)) as ConfigFormJsonObject }
    }
    return {
      row,
      path,
      invalidatedScopes: commit.invalidatedScopes,
      values: commit.values as unknown as ConfigFormJsonObject,
    }
  }

  function dispose(): void {
    if (disposed)
      return
    disposed = true
    operationLifetime.abort('controller disposed')
    validation.dispose()
  }

  const actions: FormActions<TValues> = {
    appendRow,
    applyValuePatch,
    applyFieldChange,
    applyFieldInstanceChange,
    clearInstanceValidate,
    clearValidate,
    dispose,
    duplicateRow,
    getFieldMeta,
    getInstanceErrors: address => validation.getInstanceErrors(getInstanceKey(address)),
    getInstanceKey,
    getInstanceMeta,
    getInstanceValue,
    getReactionProps,
    getReactionState,
    getValue,
    getValues,
    insertRow,
    isFieldValidating: field => validation.isFieldValidating(resolveRootInstanceKey(field)),
    isInstanceValidating: address => validation.isFieldValidating(getInstanceKey(address)),
    listFieldInstances,
    listRows,
    moveRow,
    refreshMeta: () => disposed ? cloneControllerValue(state.meta) : meta.refreshMeta(),
    refreshReactions: () => refreshReactions(),
    removeRow,
    resetForm,
    runLifecycle,
    setErrors: validation.setErrors,
    setInstanceTouched,
    setInstanceValue,
    setTouched,
    setValue,
    setValues,
    updateValueSchema,
    validate,
    validateField,
    validateInstance,
  }
  return {
    actions,
    bindingSnapshot,
    refreshReactions,
    reportDiagnostic,
    initializeDefaults,
    updateValueSchema,
    readMeta: meta.getMeta,
    scheduleValuesChange,
    submit,
    observeHostEcho,
    get writing() { return synchronizingModel },
    get scoped() { return Boolean(scopeService) },
    synchronizeScopedModel,
    cancelPending,
    needsRoot: (field: string) => !!scopeService && !scopeService.getRootDefinition(field),
    invalidateHost() { synchronizedHostValues = undefined },
  }
}

function applyExplicitDefaults<TValues extends ConfigFormValues>(
  values: TValues,
  defaults?: Partial<TValues>,
): TValues {
  const result = cloneControllerValue(values)
  Object.entries(defaults ?? {}).forEach(([field, value]) => setConfigFormValue(result, field, value))
  return result
}

function applyProjectionToScope<TValues extends ConfigFormValues>(
  service: ControllerScopeService,
  projectedValues: TValues,
): ConfigFormValueScopeMutationResult {
  const current = service.store.getValues() as unknown as TValues
  const changedFields = new Set([...Object.keys(current), ...Object.keys(projectedValues)])
  const changed = [...changedFields].filter(field =>
    Object.hasOwn(current, field) !== Object.hasOwn(projectedValues, field)
    || !equalControllerValues(current[field], projectedValues[field]))
  if (changed.length === 0)
    return { invalidatedScopes: [], path: [], values: current as unknown as ConfigFormJsonObject }

  return service.store.applyPatch({
    set: Object.fromEntries(changed.filter(field => Object.hasOwn(projectedValues, field))
      .map(field => [field, projectedValues[field]])) as ConfigFormJsonObject,
    remove: changed.filter(field => !Object.hasOwn(projectedValues, field)),
  })
}

function mergeInvalidatedScopes(
  left: readonly ConfigFormScopePath[],
  right: readonly ConfigFormScopePath[],
): ConfigFormScopePath[] {
  const values = new Map<string, ConfigFormScopePath>()
  ;[...left, ...right].forEach((scope) => {
    values.set(JSON.stringify(scope), cloneScope(scope))
  })
  return [...values.values()]
}

function cloneAddress(address: ConfigFormFieldAddress): ConfigFormFieldAddress {
  return { nodeId: address.nodeId, scope: cloneScope(address.scope) }
}

function cloneScope(scope: ConfigFormScopePath): ConfigFormScopePath {
  return scope.map(entry => ({ rowId: entry.rowId, scopeId: entry.scopeId }))
}

function awaitControllerLifecycle<T>(pending: T | Promise<T>, signal: AbortSignal): Promise<T | false> {
  return new Promise((resolve, reject) => {
    const onAbort = (): void => {
      signal.removeEventListener('abort', onAbort)
      resolve(false)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    Promise.resolve(pending).then((result) => {
      signal.removeEventListener('abort', onAbort)
      resolve(result)
    }, (cause) => {
      signal.removeEventListener('abort', onAbort)
      reject(cause)
    })
    if (signal.aborted)
      onAbort()
  })
}
