import { computed, onBeforeUnmount, ref } from 'vue'

type Panel = 'palette' | 'properties'
export function useDesignPanelSizes(compact: boolean, workspaceWidth: () => number | undefined, studio = false, reversed = () => false) {
  const minimums = { palette: compact ? 248 : 320, properties: 220 }
  const resizing = ref(false)
  const resizeDirection = (panel: Panel): number => (panel === 'palette') !== reversed() ? 1 : -1
  const defaults = {
    desktop: studio ? { palette: 276, properties: 324 } : compact ? { palette: 276, properties: 300 } : { palette: 336, properties: 332 },
    compact: { palette: 248, properties: 272 },
    dock: { palette: 288, properties: 280 },
    drawer: { palette: 292, properties: 304 },
  }
  const profile = computed<keyof typeof defaults>(() => {
    const width = workspaceWidth() ?? 1440
    if (!studio || width >= 1440)
      return 'desktop'
    if (width >= 1200)
      return 'compact'
    return width >= 900 ? 'dock' : 'drawer'
  })
  const key = (name: keyof typeof defaults): string => studio
    ? `config-form.workbench.panel-widths${name === 'desktop' ? '' : `.${name}`}.v1`
    : 'config-form.designer.panel-sizes.v1'
  const preferred = ref(structuredClone(defaults))
  for (const name of (studio ? ['desktop', 'compact', 'dock', 'drawer'] : ['desktop']) as (keyof typeof defaults)[]) {
    try {
      const saved = JSON.parse(localStorage.getItem(key(name)) ?? '{}')
      for (const panel of ['palette', 'properties'] as const) {
        if (Number.isFinite(saved?.[panel]))
          preferred.value[name][panel] = Math.max(minimums[panel], Math.min(480, saved[panel]))
      }
    }
    catch {
      // Keep the defaults when storage is unavailable.
    }
  }
  const maximum = computed(() => {
    const width = workspaceWidth() ?? 1440
    if (profile.value === 'compact')
      return Math.floor((width - 600) / 2)
    if (profile.value === 'dock' || profile.value === 'drawer')
      return Math.min(400, Math.max(288, Math.floor(width * 0.45)))
    return compact && width && width > 1100 ? Math.min(480, Math.floor((width - 440) / 2)) : 480
  })
  const widths = computed(() => ({
    palette: Math.min(maximum.value, preferred.value[profile.value].palette),
    properties: Math.min(maximum.value, preferred.value[profile.value].properties),
  }))
  let cleanup: (() => void) | undefined
  function save(): void {
    try {
      localStorage.setItem(key(profile.value), JSON.stringify(preferred.value[profile.value]))
    }
    catch {
      /* The current session remains usable without storage. */
    }
  }
  function setWidth(panel: Panel, value: number): void {
    preferred.value[profile.value][panel] = Math.max(minimums[panel], Math.min(maximum.value, value))
  }
  function resetWidth(panel: Panel): void {
    setWidth(panel, defaults[profile.value][panel])
    save()
  }
  function startResize(event: PointerEvent, panel: Panel): void {
    if (event.button !== 0)
      return
    event.preventDefault()
    cleanup?.()
    resizing.value = true
    const handle = event.currentTarget instanceof HTMLElement ? event.currentTarget : undefined
    handle?.setPointerCapture(event.pointerId)
    const start = event.clientX
    const width = widths.value[panel]
    const move = (next: PointerEvent) =>
      setWidth(panel, width + (next.clientX - start) * resizeDirection(panel))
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
      if (handle?.hasPointerCapture(event.pointerId))
        handle.releasePointerCapture(event.pointerId)
      document.body.style.cursor = cursor
      document.body.style.userSelect = selection
      resizing.value = false
      cleanup = undefined
    }
  }
  function resizeWithKeyboard(event: KeyboardEvent, panel: Panel): void {
    if (event.key === 'Home') {
      setWidth(panel, defaults[profile.value][panel])
    }
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      setWidth(
        panel,
        widths.value[panel]
        + (event.key === 'ArrowRight' ? 1 : -1) * resizeDirection(panel) * (event.shiftKey ? 40 : 10),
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
    resizing,
    startResize,
    resizeWithKeyboard,
    panelStyle: computed(() => ({
      '--designer-palette-width': `${widths.value.palette}px`,
      '--designer-inspector-width': `${widths.value.properties}px`,
    })),
  }
}
