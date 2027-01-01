import type {
  ConfigFormScopedFieldDefinition,
  ConfigFormValueScopeStore,
} from '@moluoxixi/config-form-core'
import type { Component } from 'vue'
import type { FormConfiguration } from './form-actions'
import type {
  ConfigFormDiagnostic,
  ConfigFormLifecycleInput,
  ConfigFormLifecycleKind,
} from './lifecycle'
import type { ConfigFormMeta } from './meta'
import type { ConfigFormResolvedFieldState } from './node'
import type {
  ConfigFormErrors,
  ConfigFormNode,
  ConfigFormValues,
} from './props'
import type {
  ConfigFormFieldAddress,
  ConfigFormFieldInstance,
  ConfigFormValidationIssue,
  ConfigFormValueSchema,
} from './scope'

export type ControllerNode<TValues extends ConfigFormValues> = ConfigFormNode<
  TValues,
  Component | string,
  unknown,
  unknown
>

export type ControllerFieldState<TValues extends ConfigFormValues> = ConfigFormResolvedFieldState<
  TValues,
  unknown,
  unknown
> & {
  address: ConfigFormFieldAddress
  instanceKey: string
  valuePath: readonly (number | string)[]
}

export interface ControllerState {
  schema: ConfigFormValueSchema
  meta: ConfigFormMeta
  submitting: boolean
  touched: Set<string>
  validating: Map<string, number>
  validation: { errors: ConfigFormErrors, issues: ConfigFormValidationIssue[] }
}

export interface ControllerFieldPolicy<TValues extends ConfigFormValues> {
  fields: ControllerFieldState<TValues>[]
  conditionsCurrent?: (states: ControllerFieldState<TValues>[]) => boolean
}

export interface ControllerValidationResult<TValues extends ConfigFormValues> {
  status: 'valid' | 'invalid'
  states: ControllerFieldState<TValues>[]
  signal: AbortSignal
  isCurrent: () => boolean
}

export interface ControllerMetaService {
  clearTouched: (instanceKeys?: readonly string[]) => void
  commitMeta: () => void
  getFieldMeta: (instanceKey: string, instance?: ConfigFormFieldInstance) => ConfigFormMeta['fields'][string]
  getMeta: () => ConfigFormMeta
  recaptureBaseline: () => void
  reconcileInstances: (instances: readonly ConfigFormFieldInstance[]) => void
  refreshSchema: (
    instances: readonly ConfigFormFieldInstance[],
    previousKeys: ReadonlyMap<string, string>,
    defaults: ReadonlyMap<string, unknown>,
    previousInstanceKeys: ReadonlySet<string>,
  ) => void
  refreshMeta: () => ConfigFormMeta
  setTouched: (instanceKeys: readonly string[], touched?: boolean) => void
}

export type ControllerDefinitionCheck = 'structure' | { target: string | ConfigFormFieldAddress }

export type ControllerFieldStateResolver<TValues extends ConfigFormValues> = (
  values: TValues,
  target?: ConfigFormFieldAddress,
  refreshProjection?: boolean,
) => ControllerFieldPolicy<TValues>

export interface ControllerResetServiceOptions<TValues extends ConfigFormValues> {
  beginReset: () => void
  clearTouched: (fields?: string[]) => void
  commitValues: (values: TValues, fieldsToClear?: string[], notifyValuesChange?: boolean) => void
  createResetValues: () => TValues
  readValues: () => TValues
  runLifecycle: (kind: ConfigFormLifecycleKind, input?: ConfigFormLifecycleInput<TValues>) => Promise<boolean>
}

export interface ControllerSubmitServiceOptions<TValues extends ConfigFormValues> {
  getErrors: () => ConfigFormErrors
  resolvePolicy: ControllerFieldStateResolver<TValues>
  hasLifecycle: (kind: ConfigFormLifecycleKind) => boolean
  getValues: () => TValues
  isActive: () => boolean
  getOperationToken: () => object
  isOperationCurrent: (token: object) => boolean
  onError?: (errors: ConfigFormErrors) => void
  onSubmit?: FormConfiguration<TValues>['onSubmit']
  reportDiagnostic: (diagnostic: ConfigFormDiagnostic) => void
  runLifecycle: (kind: ConfigFormLifecycleKind, input?: ConfigFormLifecycleInput<TValues>, signal?: AbortSignal) => Promise<boolean>
  scoped: boolean
  setTouched: (instanceKeys: readonly string[]) => void
  validateForm: (
    values: TValues,
    complete: (result: ControllerValidationResult<TValues>) => Promise<boolean>,
  ) => Promise<boolean>
}

export type ControllerReset = (fields?: string | string[]) => Promise<boolean>

export interface ControllerScopeService {
  definitions: readonly ConfigFormScopedFieldDefinition[]
  getDefinition: (nodeId: string) => ConfigFormScopedFieldDefinition
  getInstance: (address: ConfigFormFieldAddress) => ConfigFormFieldInstance
  getInstanceKey: (address: ConfigFormFieldAddress) => string
  getRootDefinition: (field: string) => ConfigFormScopedFieldDefinition | undefined
  listInstances: (nodeId?: string) => ConfigFormFieldInstance[]
  listRowIds: (scopeIds?: ReadonlySet<string>) => Map<string, string[]>
  schema: ConfigFormValueSchema
  store: ConfigFormValueScopeStore
}
