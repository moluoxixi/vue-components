import type { Component } from 'vue'
import type {
  ConfigFormAttrs,
  ConfigFormField,
  ConfigFormValues,
} from './props'

export type ConfigFormContainerState = Readonly<{ visible: boolean, disabled: boolean, readonly: boolean }>

export interface ConfigFormResolvedFieldState<
  TValues extends ConfigFormValues = ConfigFormValues,
  TFieldAttrs = ConfigFormAttrs,
  TCellAttrs = ConfigFormAttrs,
  TComponent = Component | string,
> {
  field: ConfigFormField<TValues, TComponent, TFieldAttrs, TCellAttrs>
  visible: boolean
  disabled: boolean
  readonly: boolean
  required: boolean
  validatable: boolean
  /** A field reaction may not unlock or reveal a restricted ancestor. */
  inherited?: ConfigFormContainerState
}
