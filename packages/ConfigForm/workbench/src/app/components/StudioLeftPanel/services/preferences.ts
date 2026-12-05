import { computed } from 'vue'
import { useWorkspacePreference } from '../../../../storage'

const key = 'config-form.studio.material-preferences.v1'

export function useMaterialPreferences() {
  const preference = useWorkspacePreference(key, (raw) => {
    const values = (items: unknown, maximum: number): string[] => Array.isArray(items)
      ? items.filter((item): item is string => typeof item === 'string').slice(0, maximum)
      : []
    try {
      const stored = JSON.parse(raw ?? '{}')
      return { recent: values(stored.recent, 16), favorites: values(stored.favorites, 128) }
    }
    catch {
      return { recent: [], favorites: [] }
    }
  })
  const recent = computed(() => preference.value.recent)
  const favorites = computed(() => preference.value.favorites)
  function remember(key: string): void {
    preference.value = { ...preference.value, recent: [key, ...recent.value.filter(item => item !== key)].slice(0, 16) }
  }
  function toggleFavorite(key: string): void {
    const next = favorites.value.includes(key)
      ? favorites.value.filter(item => item !== key)
      : [...favorites.value, key]
    preference.value = { ...preference.value, favorites: next }
  }
  return { recent, favorites, remember, toggleFavorite }
}
