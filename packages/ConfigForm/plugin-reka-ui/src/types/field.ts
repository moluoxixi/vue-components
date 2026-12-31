import type { FieldConfig, ReadonlyAdapterRegistry } from '@moluoxixi/config-form/plugins'

export type RekaUiFieldBinding = Required<Pick<FieldConfig, 'valueProp' | 'trigger'>>
  & Pick<FieldConfig, 'blurTrigger' | 'getValueFromEvent' | 'props'>

export interface RekaUiPluginOptions {
  name?: string
  bindings?: Record<string, RekaUiFieldBinding>
  readonlyAdapters?: ReadonlyAdapterRegistry
  strict?: boolean
}

export interface RekaUiOption {
  value: string | number
  label?: string
  disabled?: boolean
  disabledReason?: string
}

export interface RekaFieldProps {
  name?: string
  required?: boolean
  disabled?: boolean
  readonly?: boolean
  disabledReason?: string
}

export interface RekaFieldEmits<T> {
  'update:modelValue': [value: T]
  'blur': []
}

export interface RekaFlagProps extends RekaFieldProps {
  trueLabel?: string
  falseLabel?: string
  indeterminateLabel?: string
}

type Choice = RekaUiOption['value']

export interface RekaChoiceProps extends RekaFieldProps {
  modelValue?: Choice | Choice[] | null
  options?: readonly RekaUiOption[]
  placeholder?: string
  multiple?: boolean
}
