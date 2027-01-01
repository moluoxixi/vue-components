import type { ConfigFormDataSourceHost } from '@moluoxixi/config-form-core'
import type {
  ConfigFormReadonlyRender,
  ConfigFormValues,
  FormNotifications,
  UseFormReturn,
} from '@moluoxixi/config-form-headless'
import type { Component } from 'vue'
import type { ConfigFormSurfaceRuntimePlan, FormRuntimeOptions } from '../../runtime'
import type {
  ConfigFormComponentRegistry,
  ConfigFormControlBindingResolver,
  ConfigFormRendererCellAttrs,
  ConfigFormRendererFieldAttrs,
  ConfigFormRendererFormAttrs,
  ConfigFormRendererLayoutAttrs,
  ConfigFormRendererSemanticActivation,
  ConfigFormRenderMode,
  ConfigFormRuntimeEditorBridge,
} from './contracts'
import type { ConfigFormBreakpoint, ConfigFormResponsiveLayout } from './responsive'

export interface ConfigFormRendererProps<TValues extends ConfigFormValues = ConfigFormValues> extends FormNotifications<TValues> {
  form: UseFormReturn<TValues>
  runtime?: FormRuntimeOptions
  /** View subscriptions. Field paths and row ownership come from the form. */
  plan?: Pick<ConfigFormSurfaceRuntimePlan, 'runtime' | 'optionBindings'>
  dataSourceHost?: ConfigFormDataSourceHost
  components?: ConfigFormComponentRegistry
  readonlyRender?: ConfigFormReadonlyRender<
    TValues,
    Component | string,
    ConfigFormRendererFieldAttrs,
    ConfigFormRendererCellAttrs
  >
  formAttrs?: ConfigFormRendererFormAttrs
  inline?: boolean
  columns?: number
  gap?: string
  fieldSpan?: number
  labelPosition?: 'left' | 'top'
  labelWidth?: string | number
  /** Spacing preset; explicit gap still takes precedence. */
  density?: 'compact' | 'comfortable'
  /** Accessible issue list with links to concrete field instances. */
  errorSummary?: boolean
  errorSummaryLabel?: string
  /** Focus and reveal the first invalid control after a failed submit. */
  focusFirstError?: boolean
  /** Keep the named actions slot visible while a long form scrolls. */
  stickyActions?: boolean
  loadingText?: string
  validatingText?: string
  responsive?: ConfigFormResponsiveLayout
  layoutAttrs?: ConfigFormRendererLayoutAttrs
  cellAttrs?: ConfigFormRendererCellAttrs
  namespace?: string
  defaultValueProp?: string
  defaultTrigger?: string
  resolveBinding?: ConfigFormControlBindingResolver<TValues>
  mode?: ConfigFormRenderMode
  breakpoint?: ConfigFormBreakpoint
  editor?: ConfigFormRuntimeEditorBridge<TValues>
  /** Receives only declared semantic activations from compiled provider nodes. */
  onSemanticActivate?: (activation: ConfigFormRendererSemanticActivation) => unknown
}
