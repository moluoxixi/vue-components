import type { ComputedRef } from 'vue'
import type { DatasetTableColumn } from '../types'
import { computed, onBeforeUnmount, shallowRef } from 'vue'
import { useWorkspacePreference } from '../../../storage'

export function useDatasetColumnLayout(columns: ComputedRef<DatasetTableColumn[]>, scope: () => string) {
  const layout = useWorkspacePreference<{ widths: Record<string, number>, hidden: string[], pinned: string }>(() => `config-form.workbench.columns.${scope()}`, (raw) => {
    const defaults = { widths: {}, hidden: [], pinned: '' }
    try {
      const saved = JSON.parse(raw ?? '{}')
      return {
        widths: saved.widths && typeof saved.widths === 'object'
          ? Object.fromEntries(Object.entries(saved.widths)
              .filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1]))
              .map(([name, value]) => [name, Math.max(100, Math.min(800, value))]))
          : {},
        hidden: Array.isArray(saved.hidden) ? saved.hidden.filter((value: unknown) => typeof value === 'string') : [],
        pinned: typeof saved.pinned === 'string' ? saved.pinned : '',
      }
    }
    catch {
      return defaults
    }
  })
  const hidden = computed(() => columns.value.some(column => !layout.value.hidden.includes(column.key)) ? layout.value.hidden : [])
  const pinned = computed({ get: () => layout.value.pinned, set: pinned => layout.value = { ...layout.value, pinned } })
  const dragWidth = shallowRef<{ key: string, width: number }>()
  const displayed = computed(() => {
    const visible = columns.value.filter(column => !hidden.value.includes(column.key))
    // A stale preference must not hide every column in a changed dataset.
    const items = visible.length ? visible : columns.value
    return [...items].sort((a, b) => Number(b.key === pinned.value) - Number(a.key === pinned.value)).map(column => ({ ...column, width: dragWidth.value?.key === column.key ? dragWidth.value.width : layout.value.widths[column.key] ?? column.width }))
  })
  function toggleVisible(key: string): void {
    if (hidden.value.includes(key))
      layout.value = { ...layout.value, hidden: hidden.value.filter(value => value !== key) }
    else if (displayed.value.length > 1)
      layout.value = { ...layout.value, hidden: [...hidden.value, key] }
  }
  function reset(): void {
    layout.value = { widths: {}, hidden: [], pinned: '' }
  }
  function fit(key?: string): void {
    if (key) {
      const next = { ...layout.value.widths }
      delete next[key]
      layout.value = { ...layout.value, widths: next }
    }
    else {
      layout.value = { ...layout.value, widths: {} }
    }
  }
  function setWidth(key: string, width: number): void {
    layout.value = { ...layout.value, widths: { ...layout.value.widths, [key]: Math.max(100, Math.min(800, width)) } }
  }
  let cleanup: (() => void) | undefined
  function resize(event: PointerEvent, column: DatasetTableColumn): void {
    if (event.button !== 0)
      return
    event.preventDefault()
    cleanup?.()
    const start = event.clientX
    const width = column.width
    const source = scope()
    const move = (next: PointerEvent) => {
      dragWidth.value = { key: column.key, width: Math.max(100, Math.min(800, width + next.clientX - start)) }
    }
    const cursor = document.body.style.cursor
    const selection = document.body.style.userSelect
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    const end = () => {
      if (dragWidth.value && scope() === source)
        setWidth(dragWidth.value.key, dragWidth.value.width)
      cleanup?.()
    }
    cleanup = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      document.body.style.cursor = cursor
      document.body.style.userSelect = selection
      dragWidth.value = undefined
      cleanup = undefined
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end, { once: true })
    window.addEventListener('pointercancel', end, { once: true })
  }
  function resizeWithKeyboard(event: KeyboardEvent, column: DatasetTableColumn): void {
    if (event.key === 'Home')
      fit(column.key)
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
      setWidth(column.key, column.width + (event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? 40 : 10))
    else
      return
    event.preventDefault()
  }
  onBeforeUnmount(() => cleanup?.())
  return { displayed, hidden, pinned, reset, fit, resize, resizeWithKeyboard, toggleVisible }
}
