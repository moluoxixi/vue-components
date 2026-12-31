import type {
  ConfigFormJsonObject,
  ConfigFormJsonValue,
  ConfigFormReactionProjection,
  ConfigFormScopePath,
  ConfigFormValueScopeRemoveResult,
  ConfigFormValueScopeRow,
  ConfigFormValueScopeRowIdFactory,
  ConfigFormValueScopeRowMutationResult,
} from '@moluoxixi/config-form-core'
import type { Component } from 'vue'
import type {
  ConfigFormFieldChangePayload,
  ConfigFormFieldChangeRequest,
} from './emits'
import type {
  ConfigFormDiagnostic,
  ConfigFormLifecycleHook,
  ConfigFormLifecycleInput,
  ConfigFormLifecycleKind,
} from './lifecycle'
import type { ConfigFormFieldMeta, ConfigFormMeta } from './meta'
import type {
  ConfigFormAttrs,
  ConfigFormCondition,
  ConfigFormErrors,
  ConfigFormFieldKey,
  ConfigFormNode,
  ConfigFormValidateTrigger,
  ConfigFormValues,
} from './props'
import type {
  ConfigFormFieldAddress,
  ConfigFormFieldInstance,
  ConfigFormFieldInstanceChangeRequest,
  ConfigFormValidationIssue,
  ConfigFormValuePatch,
  ConfigFormValueSchema,
} from './scope'

/** UI packages validate their own heterogeneous layout and control attrs before registration. */
export type FormNodes<T extends ConfigFormValues> = ConfigFormNode<T, Component | string, any, any>[]

/** Hidden and disabled fields may be omitted, and transforms can change the output. */
export type FormSubmitValues<T extends ConfigFormValues = ConfigFormValues> = Partial<Record<keyof T, unknown>>

export interface FormConfiguration<TValues extends ConfigFormValues = ConfigFormValues> {
  /** Read the current node tree for validation, reset, reactions, and submit. */
  fields?: FormNodes<TValues> | (() => FormNodes<TValues>)
  /** Compiler-provided topology. When omitted, a topology is derived from component valueScope nodes. */
  valueSchema?: ConfigFormValueSchema
  /** Optional deterministic row identity factory for hosts and tests. */
  createRowId?: ConfigFormValueScopeRowIdFactory
  /** Explicit reset baseline; otherwise the form captures the first model and field defaults. */
  defaultValues?: Partial<TValues>
  /** Read the current form-level readonly condition. */
  readonly?: () => ConfigFormCondition<TValues> | undefined
  /** Host reaction state overlays participate in the same validation and submission policy. */
  reactionProjection?: () => Partial<Pick<ConfigFormReactionProjection<TValues>, 'states' | 'props' | 'validate'>> | undefined
  /** Lets adapters skip an async hook round-trip when a lifecycle has no subscriber. */
  shouldRunLifecycle?: (kind: ConfigFormLifecycleKind) => boolean
  onFieldChange?: (payload: ConfigFormFieldChangePayload<TValues>) => void
  onChange?: (values: TValues) => void
  onErrorsChange?: (errors: ConfigFormErrors) => void
  onIssuesChange?: (issues: readonly ConfigFormValidationIssue[]) => void
  onValidatingChange?: (validating: boolean) => void
  onMetaChange?: (meta: ConfigFormMeta) => void
  /** Row identities retired by a value mutation or external model replacement. */
  onScopeInvalidated?: (scope: ConfigFormScopePath) => void
  onLifecycle?: ConfigFormLifecycleHook<TValues>
  onDiagnostic?: (diagnostic: ConfigFormDiagnostic) => void
  onSubmit?: (values: FormSubmitValues<TValues>) => unknown
  onError?: (errors: ConfigFormErrors) => void
}

export type ConfigFormFieldValue<
  TValues extends ConfigFormValues,
  TField extends string,
> = TField extends ConfigFormFieldKey<TValues> ? TValues[TField] : unknown

export type ConfigFormFieldSelector<TValues extends ConfigFormValues>
  = | ConfigFormFieldKey<TValues>
    | string
    | Array<ConfigFormFieldKey<TValues> | string>

export interface FormActions<TValues extends ConfigFormValues = ConfigFormValues> {
  /** Root-field component write path. */
  applyFieldChange: (request: ConfigFormFieldChangeRequest<TValues>) => void
  /** Exact component write path for object/array field instances. */
  applyFieldInstanceChange: (request: ConfigFormFieldInstanceChangeRequest) => void
  getValues: () => TValues
  getFieldMeta: (field: ConfigFormFieldKey<TValues> | string) => ConfigFormFieldMeta
  getInstanceMeta: (address: ConfigFormFieldAddress) => ConfigFormFieldMeta
  refreshMeta: () => ConfigFormMeta
  refreshReactions: () => void
  /** Atomically refresh value definitions; omitted schema is derived from the current fields. */
  updateValueSchema: (schema?: ConfigFormValueSchema) => void
  runLifecycle: (
    kind: ConfigFormLifecycleKind,
    input?: ConfigFormLifecycleInput<TValues>,
  ) => Promise<boolean>
  getValue: <TField extends string>(field: TField) => ConfigFormFieldValue<TValues, TField>
  getInstanceValue: (address: ConfigFormFieldAddress) => ConfigFormJsonValue | undefined
  getInstanceKey: (address: ConfigFormFieldAddress) => string
  listFieldInstances: (nodeId?: string) => readonly ConfigFormFieldInstance[]
  getInstanceErrors: (address: ConfigFormFieldAddress) => string[]
  getReactionProps: (target: string | ConfigFormFieldAddress, field?: string) => ConfigFormAttrs
  getReactionState: (
    target: string | ConfigFormFieldAddress,
    field?: string,
  ) => Partial<Record<'disabled' | 'readonly' | 'required' | 'visible', boolean>>
  isFieldValidating: (field: ConfigFormFieldKey<TValues> | string) => boolean
  applyValuePatch: (patch: ConfigFormValuePatch) => void
  isInstanceValidating: (address: ConfigFormFieldAddress) => boolean
  setValue: <TField extends string>(
    field: TField,
    value: ConfigFormFieldValue<TValues, NoInfer<TField>>,
  ) => void
  setInstanceValue: (address: ConfigFormFieldAddress, value: ConfigFormJsonValue) => void
  setValues: {
    (values: Partial<TValues>, replace?: false): void
    (values: TValues, replace: true): void
  }
  validate: () => Promise<boolean>
  validateField: (
    field: ConfigFormFieldKey<TValues> | string,
    trigger?: ConfigFormValidateTrigger,
  ) => Promise<boolean>
  validateInstance: (
    address: ConfigFormFieldAddress,
    trigger?: ConfigFormValidateTrigger,
  ) => Promise<boolean>
  clearValidate: (fields?: ConfigFormFieldSelector<TValues>) => void
  clearInstanceValidate: (addresses: ConfigFormFieldAddress | readonly ConfigFormFieldAddress[]) => void
  setErrors: (errors: ConfigFormErrors) => void
  setTouched: {
    (): void
    (touched: boolean): void
    (fields: ConfigFormFieldSelector<TValues>, touched?: boolean): void
  }
  setInstanceTouched: (address: ConfigFormFieldAddress, touched?: boolean) => void
  resetForm: (fields?: ConfigFormFieldSelector<TValues>) => Promise<boolean>
  listRows: (scopeId: string, parentScope?: ConfigFormScopePath) => readonly ConfigFormValueScopeRow[]
  appendRow: (
    scopeId: string,
    value?: ConfigFormJsonObject,
    parentScope?: ConfigFormScopePath,
  ) => ConfigFormValueScopeRowMutationResult
  insertRow: (
    scopeId: string,
    index: number,
    value?: ConfigFormJsonObject,
    parentScope?: ConfigFormScopePath,
  ) => ConfigFormValueScopeRowMutationResult
  duplicateRow: (
    scopeId: string,
    rowId: string,
    parentScope?: ConfigFormScopePath,
  ) => ConfigFormValueScopeRowMutationResult
  removeRow: (
    scopeId: string,
    rowId: string,
    parentScope?: ConfigFormScopePath,
  ) => ConfigFormValueScopeRemoveResult
  moveRow: (
    scopeId: string,
    rowId: string,
    toIndex: number,
    parentScope?: ConfigFormScopePath,
  ) => ConfigFormValueScopeRowMutationResult
  dispose: () => void
}
