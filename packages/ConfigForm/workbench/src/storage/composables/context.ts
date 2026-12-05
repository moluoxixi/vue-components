import type { InjectionKey, MaybeRefOrGetter, ShallowRef } from 'vue'
import type { WorkspaceAccess } from '../types'
import { inject, provide, shallowRef, toValue, watch } from 'vue'

const key: InjectionKey<WorkspaceAccess> = Symbol('config-form-workspace-storage')

export function provideWorkspaceStorage(access: WorkspaceAccess): void {
  provide(key, access)
}

export function useWorkspaceStorage(): WorkspaceAccess {
  const storage = useOptionalWorkspaceStorage()
  if (!storage)
    throw new Error('Workspace storage is unavailable.')
  return storage
}

export function useOptionalWorkspaceStorage(): WorkspaceAccess | undefined {
  return inject(key, undefined)
}

export function useWorkspacePreference<T>(
  name: MaybeRefOrGetter<string>,
  decode: (stored: string | null) => T,
  encode: (value: T) => string = JSON.stringify,
): ShallowRef<T> {
  const workspace = inject(key, undefined)
  const preference = shallowRef<T>(decode(null))
  let restoring = false
  watch([() => toValue(name), () => workspace?.getItem(toValue(name))], ([, raw]) => {
    restoring = true
    preference.value = decode(raw ?? null)
    restoring = false
  }, { immediate: true, flush: 'sync' })
  watch(preference, (value) => {
    if (!restoring && workspace?.adapter.value)
      void workspace.setPreference(toValue(name), encode(value)).catch(workspace.reportPreferenceError)
  }, { flush: 'sync' })
  return preference
}
