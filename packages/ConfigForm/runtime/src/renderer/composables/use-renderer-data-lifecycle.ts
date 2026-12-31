import type {
  ConfigFormLifecycleHook,
  ConfigFormLifecycleKind,
  ConfigFormValues,
} from '@moluoxixi/config-form-headless'
import type { ConfigFormRendererEmits, ConfigFormRendererProps } from '../types'
import { onMounted, onScopeDispose, watch } from 'vue'
import { useRendererData } from './use-renderer-data'

export function useRendererDataLifecycle<TValues extends ConfigFormValues>(options: {
  props: Readonly<ConfigFormRendererProps<TValues>>
  emit: ConfigFormRendererEmits<TValues>
}) {
  const { props } = options
  let disposed = false
  let generation = 0
  let mounted = false
  const data = useRendererData({
    ...options,
    canPublish: () => mounted && !disposed && props.mode !== 'design',
  })

  const lifecycle: ConfigFormLifecycleHook<TValues> = (kind, context) => {
    if (props.mode === 'design' || disposed)
      return true
    if (kind === 'form.reset')
      data.reset(context.fields !== undefined)
    else if (kind === 'form.valuesChange')
      data.refresh()
    return true
  }

  function hasLifecycle(kind: ConfigFormLifecycleKind): boolean {
    return !disposed
      && props.mode !== 'design'
      && !!props.plan
      && (kind === 'form.reset' || (kind === 'form.valuesChange' && !!(props.plan.optionBindings.length || props.plan.runtime.dataSources.length)))
  }

  function activate(): void {
    const token = ++generation
    data.stop()
    data.prepare()
    if (!mounted || disposed || props.mode === 'design')
      return
    void props.form.runLifecycle('form.initialize').then((initialized) => {
      if (initialized && mounted && !disposed && token === generation)
        data.start()
    })
  }

  watch(
    [() => props.form, () => props.mode, () => props.plan, () => props.dataSourceHost],
    activate,
    { deep: true },
  )

  onMounted(() => {
    mounted = true
    activate()
  })

  onScopeDispose(() => {
    mounted = false
    disposed = true
    generation += 1
    data.stop()
  })

  return {
    cancelScope: data.cancelScope,
    data,
    hasLifecycle,
    lifecycle,
  }
}
