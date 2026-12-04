import { computed, onBeforeUnmount, ref } from 'vue'

type Panel = 'palette' | 'properties'
const storageKey = 'config-form.designer.panel-sizes.v1'
export function useDesignPanelSizes(compact: boolean, workspaceWidth: () => number | undefined) {
  const defaults = compact ? { palette: 276, properties: 300 } : { palette: 336, properties: 332 }
  const minimums = { palette: compact ? 248 : 320, properties: 220 }
  const preferredWidths = ref({ ...defaults })
  const maximum = computed(() => {
    const width = workspaceWidth()
    return compact && width && width > 1100 ? Math.min(480, Math.floor((width - 440) / 2)) : 480
  })
  const widths = computed(() => ({
    palette: Math.min(maximum.value, preferredWidths.value.palette),
    properties: Math.min(maximum.value, preferredWidths.value.properties),
  }))
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}')
    for (const key of ['palette', 'properties'] as const) {
      if (Number.isFinite(saved[key]))
        preferredWidths.value[key] = Math.max(minimums[key], Math.min(480, saved[key]))
    }
  }
  catch {
    /* Layout preferences are optional in restricted storage contexts. */
  }
  let cleanup: (() => void) | undefined
  function save(): void {
    try {
      localStorage.setItem(storageKey, JSON.stringify(preferredWidths.value))
    }
    catch {
      /* The current session remains usable without storage. */
    }
  }
  function setWidth(panel: Panel, value: number): void {
    preferredWidths.value = { ...preferredWidths.value, [panel]: Math.max(minimums[panel], Math.min(maximum.value, value)) }
  }
  function resetWidth(panel: Panel): void {
    setWidth(panel, defaults[panel])
    save()
  }
  function startResize(event: PointerEvent, panel: Panel): void {
    if (event.button !== 0)
      return
    event.preventDefault()
    cleanup?.()
    const start = event.clientX
    const width = widths.value[panel]
    const move = (next: PointerEvent) =>
      setWidth(panel, width + (next.clientX - start) * (panel === 'palette' ? 1 : -1))
    const end = () => {
      cleanup?.()
      save()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end, { once: true })
    window.addEventListener('pointercancel', end, { once: true })
    const cursor = document.body.style.cursor
    const selection = document.body.style.userSelect
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    cleanup = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      document.body.style.cursor = cursor
      document.body.style.userSelect = selection
      cleanup = undefined
    }
  }
  function resizeWithKeyboard(event: KeyboardEvent, panel: Panel): void {
    if (event.key === 'Home') {
      setWidth(panel, defaults[panel])
    }
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      setWidth(
        panel,
        widths.value[panel]
        + (event.key === 'ArrowRight' ? 1 : -1) * (panel === 'palette' ? 1 : -1) * (event.shiftKey ? 40 : 10),
      )
    }
    else {
      return
    }
    event.preventDefault()
    save()
  }
  onBeforeUnmount(() => cleanup?.())
  return {
    widths,
    minimums,
    maximum,
    resetWidth,
    startResize,
    resizeWithKeyboard,
    panelStyle: computed(() => ({
      '--designer-palette-width': `${widths.value.palette}px`,
      '--designer-inspector-width': `${widths.value.properties}px`,
    })),
  }
}
