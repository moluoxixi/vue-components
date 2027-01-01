import type { ConfigFormDataSourceState, ConfigFormScopePath } from '@moluoxixi/config-form-core'
import type {
  ConfigFormFieldAddress,
  ConfigFormFieldKey,
  ConfigFormValues,
  UseFormReturn,
} from '@moluoxixi/config-form-headless'
import type { ConfigFormSurfaceRuntimeLoadOptions, ConfigFormSurfaceRuntimeOptionState } from '../../runtime'

export interface ConfigFormRendererExpose<TValues extends ConfigFormValues = ConfigFormValues> {
  readonly form: UseFormReturn<TValues>
  /** Submit from the UI and reveal the first invalid control. */
  submit: () => Promise<boolean>
  getVariables: () => Readonly<Record<string, unknown>>
  /** Latest started consumer for this source/scope; per-field state uses getOptionState. */
  getDataSourceState: (sourceId: string, options?: { scope?: ConfigFormScopePath }) => ConfigFormDataSourceState
  loadDataSource: (
    sourceId: string,
    options?: ConfigFormSurfaceRuntimeLoadOptions,
  ) => Promise<ConfigFormDataSourceState>
  getOptionState: (address: ConfigFormFieldAddress) => ConfigFormSurfaceRuntimeOptionState | undefined
  scrollToField: (field: ConfigFormFieldKey<TValues> | string) => void
  scrollToFirstError: () => void
}
