import type { ConfigFormJsonValue } from '@moluoxixi/config-form-core'
import type { ComputedRef, DeepReadonly, Ref, UnwrapNestedRefs, WritableComputedRef } from 'vue'
import type { ZodType, ZodTypeDef } from 'zod'
import type { FormActions, FormConfiguration, FormNodes } from './form-actions'
import type { ConfigFormMeta } from './meta'
import type { ConfigFormContainerState } from './node'
import type {
  ConfigFormAttrs,
  ConfigFormComponentRegistration,
  ConfigFormErrors,
  ConfigFormField,
  ConfigFormFieldKey,
  ConfigFormFieldValidator,
  ConfigFormValues,
} from './props'
import type { ConfigFormFieldAddress, ConfigFormValidationIssue, ConfigFormValueSchema } from './scope'

export type UseFormOptions<T extends ConfigFormValues = ConfigFormValues> = FormConfiguration<T> & (
  | { initialValues: T, values?: never }
  | { values: (Ref<T> & { effect?: never }) | WritableComputedRef<T>, initialValues?: never }
)

/** Views subscribe to the owner. They never supply schema, rules or values. */
export type FormRendererOptions<T extends ConfigFormValues> = Pick<
  FormConfiguration<T>,
  'onChange' | 'onSubmit' | 'onError' | 'onScopeInvalidated' | 'onFieldChange'
  | 'onMetaChange' | 'onErrorsChange' | 'onLifecycle' | 'shouldRunLifecycle'
>

interface BindingOptions<V> extends Pick<ConfigFormComponentRegistration, 'valueProp' | 'trigger' | 'blurTrigger'> {
  getValueFromEvent?: (...args: unknown[]) => V
}

type FieldRuleKeys
  = | 'required' | 'requiredMessage' | 'validateOn'
    | 'reactions' | 'hidden' | 'visible' | 'disabled' | 'readonly'
    | 'submitWhenHidden' | 'submitWhenDisabled'

export interface FormFieldOptions<T extends ConfigFormValues = ConfigFormValues, V = unknown>
  extends Pick<ConfigFormField<T>, FieldRuleKeys>, BindingOptions<V> {
  defaultValue?: V
  schema?: ZodType<V, ZodTypeDef, unknown>
  validator?: ConfigFormFieldValidator<T, V>
  transform?: (value: V, values: T) => unknown
}

export type FormFieldBinding<V = unknown> = readonly [
  value: WritableComputedRef<V>,
  attrs: ComputedRef<ConfigFormAttrs>,
]

type FieldTarget<T extends ConfigFormValues> = ConfigFormFieldKey<T> | ConfigFormFieldAddress
type FieldValue<T extends ConfigFormValues, K> = K extends keyof T ? T[K] : ConfigFormJsonValue | undefined
type FieldOptions<T extends ConfigFormValues, K> = K extends string
  ? FormFieldOptions<T, FieldValue<T, K>>
  : BindingOptions<unknown>

export interface UseFormReturn<T extends ConfigFormValues = ConfigFormValues>
  extends FormActions<T> {
  connectRenderer: (renderer: FormRendererOptions<T>) => () => void
  getContainerState: (address: ConfigFormFieldAddress) => ConfigFormContainerState
  readonly fields: ComputedRef<FormNodes<T>>
  readonly valueSchema: ComputedRef<ConfigFormValueSchema>
  readonly values: ComputedRef<DeepReadonly<UnwrapNestedRefs<T>>>
  readonly errors: ComputedRef<DeepReadonly<ConfigFormErrors>>
  readonly issues: ComputedRef<DeepReadonly<ConfigFormValidationIssue[]>>
  readonly meta: ComputedRef<DeepReadonly<ConfigFormMeta>>
  readonly isReadonly: ComputedRef<boolean>
  readonly isSubmitting: ComputedRef<boolean>
  readonly isValidating: ComputedRef<boolean>
  defineField: <K extends FieldTarget<T>>(target: K, options?: FieldOptions<T, NoInfer<K>>) => FormFieldBinding<FieldValue<T, K>>
  bindField: <K extends FieldTarget<T>>(target: K, options?: FieldOptions<T, NoInfer<K>>) => ComputedRef<ConfigFormAttrs>
  handleSubmit: (save?: FormConfiguration<T>['onSubmit']) => (event?: Event) => Promise<boolean>
}
