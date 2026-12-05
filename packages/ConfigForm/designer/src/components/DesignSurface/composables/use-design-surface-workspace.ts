import type { ConfigFormBreakpoint } from '../../DesignerCanvas/types'
import type { DesignerWorkspaceMode, DesignSurfaceExpose } from '../types'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, useId, watch } from 'vue'

type WorkspaceView = Parameters<DesignSurfaceExpose['selectWorkspaceView']>[0]
type SidePanel = Exclude<WorkspaceView, 'canvas'>

interface PanelPreferences {
  palette: boolean
  properties: boolean
  focused: boolean
}

interface UseDesignSurfaceWorkspaceOptions {
  navigation: () => 'external' | 'internal'
  studio?: boolean
  overlay?: boolean
  panelsHidden?: () => boolean
  inspectorVisible?: () => boolean
}

const workspaceViews = [
  { id: 'palette' as const, label: 'Components' },
  { id: 'canvas' as const, label: 'Canvas' },
  { id: 'properties' as const, label: 'Inspector' },
]

function panelPreferences(key: string, defaults: PanelPreferences): PanelPreferences {
  const result = reactive({ ...defaults })
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}')
    for (const field of ['palette', 'properties', 'focused'] as const) {
      if (typeof saved?.[field] === 'boolean')
        result[field] = saved[field]
    }
  }
  catch {
    // The current window remains usable with storage blocked.
  }
  watch(result, (value) => {
    try {
      localStorage.setItem(key, JSON.stringify(value))
    }
    catch {
      // Keep the layout in memory for this session.
    }
  })
  return result
}

function recommendedBreakpoint(navigation: 'external' | 'internal'): ConfigFormBreakpoint {
  if (typeof window === 'undefined')
    return 'desktop'
  if (navigation === 'external') {
    const onPhone = window.innerWidth <= 480 || (window.innerWidth <= 720 && window.matchMedia?.('(pointer: coarse)').matches)
    return onPhone ? 'mobile' : 'desktop'
  }
  if (window.innerWidth <= 720)
    return 'mobile'
  if (window.innerWidth <= 1024)
    return 'tablet'
  return 'desktop'
}

export function useDesignSurfaceWorkspace(options: UseDesignSurfaceWorkspaceOptions) {
  const rootRef = ref<HTMLElement>()
  const activeBreakpoint = ref<ConfigFormBreakpoint>(options.studio
    ? (typeof window !== 'undefined' && window.innerWidth < 768 ? 'mobile' : 'desktop')
    : recommendedBreakpoint(options.navigation()))
  const activeWorkspaceView = ref<WorkspaceView>('canvas')
  const workspaceWidth = ref<number>()
  const defaults = { palette: true, properties: Boolean(options.studio), focused: false }
  const drawer = reactive({ palette: false, properties: false, focused: false })
  const desktop = options.overlay ? drawer : panelPreferences(options.studio ? 'config-form.workbench.panels.v1' : 'config-form.designer.panel-layout', defaults)
  const compact = options.studio && !options.overlay ? panelPreferences('config-form.workbench.panels.compact.v1', defaults) : desktop
  const dock = options.studio && !options.overlay
    ? panelPreferences('config-form.workbench.panels.dock.v1', { ...defaults, palette: false })
    : desktop
  const mediumPanel = ref<SidePanel>()
  const workspaceId = useId()
  let breakpointManuallySelected = false
  let resizeObserver: ResizeObserver | undefined
  let focusedWorkspaceControl: { kind: 'drawer' | 'panel' | 'tab' | 'trigger', view: WorkspaceView } | undefined

  const workspaceMode = computed<DesignerWorkspaceMode>(() => {
    const width = workspaceWidth.value
    if (!width)
      return 'desktop' as const
    if (options.studio) {
      if (width < 768)
        return 'narrow'
      if (width < 900)
        return 'medium'
      if (width < 1200)
        return 'dock'
      return 'desktop'
    }
    if (width <= 720)
      return 'narrow'
    return width <= 1100 ? 'medium' : 'desktop'
  })
  const preference = computed(() => {
    if (workspaceMode.value === 'dock')
      return dock
    if (options.studio && workspaceMode.value !== 'desktop')
      return drawer
    return (workspaceWidth.value ?? 1440) < 1440 ? compact : desktop
  })
  const canvasFocused = computed({
    get: () => preference.value.focused,
    set: value => preference.value.focused = value,
  })
  const paletteOpen = computed({
    get: () => preference.value.palette,
    set: value => preference.value.palette = value,
  })
  const propertiesOpen = computed({
    get: () => preference.value.properties,
    set: value => preference.value.properties = value,
  })

  function syncBreakpointToViewport(): void {
    if (!options.studio && !breakpointManuallySelected)
      activeBreakpoint.value = recommendedBreakpoint(options.navigation())
  }

  function selectBreakpoint(breakpoint: ConfigFormBreakpoint): void {
    breakpointManuallySelected = true
    activeBreakpoint.value = breakpoint
  }

  function selectWorkspaceView(view: WorkspaceView): void {
    activeWorkspaceView.value = view
    if (options.overlay) {
      canvasFocused.value = false
      return
    }
    if (view === 'canvas') {
      if (workspaceMode.value === 'medium')
        mediumPanel.value = undefined
      if (workspaceMode.value === 'dock')
        paletteOpen.value = false
      return
    }
    canvasFocused.value = false
    if (workspaceMode.value === 'medium')
      mediumPanel.value = view
    else if (view === 'palette')
      paletteOpen.value = true
    else
      propertiesOpen.value = true
  }

  function measureWorkspace(): void {
    const width = rootRef.value?.getBoundingClientRect().width
    if (width && width > 0)
      workspaceWidth.value = width
  }

  function isSidePanelOpen(view: SidePanel): boolean {
    if (options.panelsHidden?.())
      return false
    if (options.overlay)
      return !canvasFocused.value && activeWorkspaceView.value === view
    if (canvasFocused.value && workspaceMode.value !== 'narrow')
      return false
    if (workspaceMode.value === 'narrow' && options.studio)
      return activeWorkspaceView.value === view
    if (workspaceMode.value === 'medium')
      return mediumPanel.value === view
    return view === 'palette' ? paletteOpen.value : propertiesOpen.value
  }

  function isWorkspacePanelHidden(view: WorkspaceView): boolean {
    if (options.panelsHidden?.())
      return view !== 'canvas'
    if (options.overlay)
      return view !== 'canvas' && !isSidePanelOpen(view)
    if (workspaceMode.value === 'narrow')
      return options.studio ? view !== 'canvas' && activeWorkspaceView.value !== view : activeWorkspaceView.value !== view
    if (canvasFocused.value)
      return view !== 'canvas'
    if (workspaceMode.value === 'medium')
      return view === 'canvas' ? false : mediumPanel.value !== view
    if (view === 'palette')
      return !paletteOpen.value
    if (view === 'properties')
      return !propertiesOpen.value
    return false
  }

  function toggleWorkspacePanel(view: SidePanel): void {
    if (options.overlay) {
      selectWorkspaceView(isSidePanelOpen(view) ? 'canvas' : view)
      return
    }
    if (workspaceMode.value === 'narrow' && options.studio) {
      selectWorkspaceView(activeWorkspaceView.value === view ? 'canvas' : view)
      return
    }
    if (canvasFocused.value) {
      canvasFocused.value = false
      if (workspaceMode.value === 'medium')
        mediumPanel.value = view
      else if (view === 'palette')
        paletteOpen.value = true
      else
        propertiesOpen.value = true
      return
    }
    if (workspaceMode.value === 'medium') {
      mediumPanel.value = mediumPanel.value === view ? undefined : view
      return
    }
    if (view === 'palette')
      paletteOpen.value = !paletteOpen.value
    else
      propertiesOpen.value = !propertiesOpen.value
  }

  function closeMediumPanel(view: SidePanel): void {
    if (!isSidePanelOpen(view))
      return
    const activeElement = document.activeElement
    const panel = rootRef.value?.querySelector<HTMLElement>(`[data-workspace-panel="${view}"]`)
    const restoreFocus = activeElement === document.body
      || (activeElement instanceof HTMLElement && panel?.contains(activeElement))
    const selector = `[data-sidebar-trigger="${view}"][aria-controls="${workspaceId}-${view}-panel"]`
    const trigger = document.querySelector<HTMLButtonElement>(`${selector}[aria-expanded="true"]`)
      ?? rootRef.value?.querySelector<HTMLButtonElement>(selector)
      ?? document.querySelector<HTMLButtonElement>(selector)
    if (options.overlay || workspaceMode.value === 'narrow')
      activeWorkspaceView.value = 'canvas'
    else
      toggleWorkspacePanel(view)
    if (restoreFocus) {
      void nextTick(() => {
        if (trigger?.getClientRects().length)
          trigger.focus()
      })
    }
  }

  const openDrawer = computed<SidePanel | undefined>(() => {
    if (options.panelsHidden?.() || canvasFocused.value)
      return
    if (options.overlay)
      return activeWorkspaceView.value === 'canvas' ? undefined : activeWorkspaceView.value
    if (workspaceMode.value === 'medium')
      return mediumPanel.value
    if (workspaceMode.value === 'dock' && paletteOpen.value)
      return 'palette'
    if (options.studio && workspaceMode.value === 'narrow' && activeWorkspaceView.value !== 'canvas')
      return activeWorkspaceView.value
  })

  function handleWorkspaceTabKeydown(event: KeyboardEvent, view: WorkspaceView): void {
    const index = workspaceViews.findIndex(item => item.id === view)
    let nextIndex = index
    if (event.key === 'ArrowRight')
      nextIndex = (index + 1) % workspaceViews.length
    else if (event.key === 'ArrowLeft')
      nextIndex = (index - 1 + workspaceViews.length) % workspaceViews.length
    else if (event.key === 'Home')
      nextIndex = 0
    else if (event.key === 'End')
      nextIndex = workspaceViews.length - 1
    else
      return
    event.preventDefault()
    activeWorkspaceView.value = workspaceViews[nextIndex]!.id
    void nextTick(() => rootRef.value
      ?.querySelector<HTMLButtonElement>(`[data-workspace-tab="${activeWorkspaceView.value}"]`)
      ?.focus())
  }

  function workspaceViewForElement(element: HTMLElement | null): WorkspaceView | undefined {
    const view = element?.dataset.workspaceTab
      ?? element?.dataset.sidebarTrigger
      ?? element?.closest<HTMLElement>('[data-workspace-panel]')?.dataset.workspacePanel
    return workspaceViews.some(item => item.id === view) ? view as WorkspaceView : undefined
  }

  function handleRootFocusin(event: FocusEvent): void {
    const element = event.target instanceof HTMLElement ? event.target : null
    const view = workspaceViewForElement(element)
    if (!view) {
      focusedWorkspaceControl = undefined
      return
    }
    focusedWorkspaceControl = {
      kind: element?.dataset.drawerControl
        ? 'drawer'
        : element?.dataset.workspaceTab
          ? 'tab'
          : element?.dataset.sidebarTrigger
            ? 'trigger'
            : 'panel',
      view,
    }
  }

  watch(workspaceMode, (mode, previousMode) => {
    if (mode === previousMode || options.overlay)
      return
    if (options.studio) {
      const previousDrawer = previousMode === 'medium'
        ? mediumPanel.value
        : previousMode === 'narrow' && activeWorkspaceView.value !== 'canvas' ? activeWorkspaceView.value : undefined
      activeWorkspaceView.value = mode === 'narrow' && previousDrawer
        && (previousDrawer === 'palette' || options.inspectorVisible?.())
        ? previousDrawer
        : 'canvas'
      mediumPanel.value = mode === 'medium' ? previousDrawer : undefined
      return
    }
    const activeElement = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const focusedView = workspaceViewForElement(activeElement) ?? focusedWorkspaceControl?.view
    if (mode === 'narrow') {
      if (options.navigation() === 'external') {
        if (focusedView && focusedView !== activeWorkspaceView.value) {
          void nextTick(() => rootRef.value
            ?.querySelector<HTMLElement>(`[data-workspace-panel="${activeWorkspaceView.value}"]`)
            ?.focus())
        }
        return
      }
      activeWorkspaceView.value = focusedView
        ?? (previousMode === 'medium' ? mediumPanel.value : undefined)
        ?? activeWorkspaceView.value
      return
    }
    if (previousMode !== 'narrow')
      return
    const view = activeWorkspaceView.value
    if (mode === 'medium')
      mediumPanel.value = view === 'canvas' ? undefined : view
    else if (view === 'palette')
      paletteOpen.value = true
    else if (view === 'properties')
      propertiesOpen.value = true
  }, { flush: 'sync' })

  onMounted(() => {
    syncBreakpointToViewport()
    if (!options.studio)
      window.addEventListener('resize', syncBreakpointToViewport)
    measureWorkspace()
    if (typeof ResizeObserver !== 'undefined' && rootRef.value) {
      resizeObserver = new ResizeObserver(measureWorkspace)
      resizeObserver.observe(rootRef.value)
    }
  })

  onBeforeUnmount(() => {
    window.removeEventListener('resize', syncBreakpointToViewport)
    resizeObserver?.disconnect()
  })

  return {
    canvasFocused,
    activeBreakpoint,
    activeWorkspaceView,
    closeMediumPanel,
    handleRootFocusin,
    handleWorkspaceTabKeydown,
    isSidePanelOpen,
    isWorkspacePanelHidden,
    mediumPanel,
    openDrawer,
    paletteOpen,
    propertiesOpen,
    rootRef,
    selectBreakpoint,
    selectWorkspaceView,
    toggleWorkspacePanel,
    workspaceId,
    workspaceMode,
    workspaceViews,
    workspaceWidth,
  }
}
