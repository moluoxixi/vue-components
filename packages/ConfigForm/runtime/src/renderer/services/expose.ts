import type { ConfigFormValues } from '@moluoxixi/config-form-headless'
import type { ShallowRef } from 'vue'
import type { ConfigFormRendererExpose } from '../types'

/** 创建稳定的公开方法代理，renderer 挂载后始终读取最新实例。 */
export function createConfigFormRendererExpose<TValues extends ConfigFormValues = ConfigFormValues>(
  rendererRef: Readonly<ShallowRef<ConfigFormRendererExpose<TValues> | null>>,
): ConfigFormRendererExpose<TValues> {
  function readRenderer(): ConfigFormRendererExpose<TValues> {
    const renderer = rendererRef.value
    if (!renderer)
      throw new Error('ConfigFormRenderer is not mounted.')
    return renderer
  }

  return {
    get form() { return readRenderer().form },
    getDataSourceState: (sourceId, options) => readRenderer().getDataSourceState(sourceId, options),
    getOptionState: address => readRenderer().getOptionState(address),
    getVariables: () => readRenderer().getVariables(),
    loadDataSource: (sourceId, options) => readRenderer().loadDataSource(sourceId, options),
    scrollToField: field => readRenderer().scrollToField(field),
    scrollToFirstError: () => readRenderer().scrollToFirstError(),
    submit: () => readRenderer().submit(),
  }
}
