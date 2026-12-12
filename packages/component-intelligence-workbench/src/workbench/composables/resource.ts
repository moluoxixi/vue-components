import { computed, ref, shallowRef, watchEffect } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { errorMessage } from '../services/api'

export function useResource<T>(load: (signal: AbortSignal) => Promise<T> | undefined) {
  const value = shallowRef<T>()
  const loading = ref(true)
  const error = ref('')
  const refreshKey = ref(0)
  watchEffect((cleanup) => {
    void refreshKey.value
    const controller = new AbortController()
    cleanup(() => controller.abort())
    error.value = ''
    const pending = load(controller.signal)
    loading.value = Boolean(pending)
    if (!pending) {
      value.value = undefined
      return
    }
    void pending.then((next) => {
      if (!controller.signal.aborted)
        value.value = next
    }).catch((cause) => {
      if (!controller.signal.aborted)
        error.value = errorMessage(cause)
    }).finally(() => {
      if (!controller.signal.aborted)
        loading.value = false
    })
  })
  return { value, loading, error, refresh: () => {
    refreshKey.value++
  } }
}

export function useFilters() {
  const route = useRoute()
  const router = useRouter()
  function value(key: string, fallback = '') {
    const selected = route.query[key]
    return typeof selected === 'string' ? selected : fallback
  }
  function set(key: string, next: string) {
    void router.replace({ query: { ...route.query, ...(key === 'page' ? {} : { page: undefined }), [key]: next || undefined } })
  }
  function model(key: string) {
    return computed({ get: () => value(key), set: next => set(key, next) })
  }
  return { value, set, model, offset: (size: number) => Math.max(0, (Number(value('page', '1')) || 1) - 1) * size }
}
