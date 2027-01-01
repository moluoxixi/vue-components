import type { ConfigFormEmits, ConfigFormValues } from '@moluoxixi/config-form-headless'
import type { ConfigFormSurfaceRuntimeDataSourceStateChange } from '../../runtime'

export interface ConfigFormRendererEmits<TValues extends ConfigFormValues = ConfigFormValues>
  extends ConfigFormEmits<TValues> {
  (event: 'variablesChange', variables: Readonly<Record<string, unknown>>): void
  (event: 'dataSourceStateChange', change: ConfigFormSurfaceRuntimeDataSourceStateChange): void
}
