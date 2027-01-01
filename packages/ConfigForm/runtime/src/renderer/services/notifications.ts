import type { ConfigFormEmits, ConfigFormValues, FormNotifications, FormRendererOptions } from '@moluoxixi/config-form-headless'
import type { ComponentInternalInstance } from 'vue'
import { getCurrentInstance, inject } from 'vue'

interface RendererEvents<T extends ConfigFormValues> {
  owner: ComponentInternalInstance
  emit: ConfigFormEmits<T>
}

export function createRendererNotifications<T extends ConfigFormValues>(
  emit: ConfigFormEmits<T>,
  lifecycle: Pick<FormRendererOptions<T>, 'onScopeInvalidated' | 'onLifecycle' | 'shouldRunLifecycle'>,
): FormRendererOptions<T> {
  const instance = getCurrentInstance()!
  // Only a direct adapter owns this renderer's events. Slotted renderers own their own.
  const adapter = inject<RendererEvents<T> | null>('moluoxixi:config-form:renderer-events', null)
  const source = adapter?.owner === instance.parent ? adapter : { owner: instance, emit }
  const listeners: Required<FormNotifications<T>> = {
    onChange: values => source.emit('change', values),
    onError: errors => source.emit('error', errors),
    onErrorsChange: errors => source.emit('errorsChange', errors),
    onFieldChange: payload => source.emit('fieldChange', payload),
    onMetaChange: meta => source.emit('metaChange', meta),
    onSubmit: values => source.emit('submit', values),
  }

  function listener<K extends keyof FormNotifications<T>>(key: K) {
    // Listener-only updates can skip rendering. Vue handles .once when dispatching.
    const props = source.owner.vnode.props
    return props?.[key] || props?.[`${key}Once`] ? listeners[key] : undefined
  }

  return {
    ...lifecycle,
    get onChange() { return listener('onChange') },
    get onError() { return listener('onError') },
    get onErrorsChange() { return listener('onErrorsChange') },
    get onFieldChange() { return listener('onFieldChange') },
    get onMetaChange() { return listener('onMetaChange') },
    get onSubmit() { return listener('onSubmit') },
  }
}
