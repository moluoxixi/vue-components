import type { WorkbenchLocaleId } from '../../locale'
import type { WorkspaceAccess } from '../../storage'
import type { PreviewViewport, StudioLeftView } from '../../studio'
import type { AgentApprovalMode, ShowWorkbenchNoticeOptions, WorkbenchCreationOrigin, WorkbenchExportMode, WorkbenchNotice, WorkbenchPaletteFamily, WorkbenchThemePreference, WorkbenchUiStoreOptions } from '../types'
import { computed, ref, shallowRef, watch } from 'vue'
import { readWorkbenchLocalePreference, resolveWorkbenchLocale, writeWorkbenchLocalePreference } from '../../locale'
import { WORKBENCH_APPEARANCE_VERSION } from '../constants'
import {
  readWorkbenchAppearancePreference,
  resolveWorkbenchTheme,
  writeWorkbenchAppearancePreference,
} from '../services'
import { AGENT_APPROVAL_PREFERENCE, resolveAgentApprovalMode } from '../services/agent-approval'
import { createEditorSession } from './editor-session'

function initialLocale(options: Readonly<WorkbenchUiStoreOptions>, preferences: Pick<Storage, 'getItem'> | undefined): WorkbenchLocaleId {
  if (options.locale?.locale)
    return resolveWorkbenchLocale(options.locale.locale)
  const persisted = readWorkbenchLocalePreference(preferences)
  if (persisted)
    return persisted
  return resolveWorkbenchLocale(typeof navigator === 'undefined' ? undefined : navigator.language)
}

export function createWorkbenchUiStore(options: Readonly<WorkbenchUiStoreOptions>, workspace?: WorkspaceAccess) {
  const preferenceStorage = workspace
    ? {
        getItem: workspace.getItem,
        setItem(key: string, value: string) {
          if (workspace.adapter.value)
            void workspace.setPreference(key, value).catch(workspace.reportPreferenceError)
        },
      }
    : undefined
  const appearance = readWorkbenchAppearancePreference(preferenceStorage)
  const editorSession = createEditorSession()
  const studioLeftView = ref<StudioLeftView>('components')
  const workspaceView = ref<'design' | 'experience' | WorkbenchExportMode>('design')
  const previewOpen = computed(() => workspaceView.value === 'experience')
  const exportPreviewMode = computed(() => {
    const view = workspaceView.value
    return view === 'source' || view === 'config' ? view : undefined
  })
  const previewViewport = ref<PreviewViewport>('desktop')
  const previewViewportPinned = ref(false)
  const creationOrigin = shallowRef<WorkbenchCreationOrigin>()
  const appearanceDrawerOpen = ref(false)
  const themePreference = ref<WorkbenchThemePreference>(appearance.themePreference)
  const paletteFamily = ref<WorkbenchPaletteFamily>(appearance.paletteFamily)
  const systemPrefersDark = ref(false)
  const resolvedTheme = computed(() => resolveWorkbenchTheme(themePreference.value, systemPrefersDark.value))
  const localeId = ref<WorkbenchLocaleId>(initialLocale(options, preferenceStorage))
  const agentApprovalMode = computed(() => resolveAgentApprovalMode(workspace?.getItem(AGENT_APPROVAL_PREFERENCE)))
  const message = ref('')
  const notice = shallowRef<WorkbenchNotice>()
  let noticeSequence = 0
  let noticeTimer: ReturnType<typeof setTimeout> | undefined

  function notify(value: unknown): void {
    message.value = value instanceof Error ? value.message : String(value)
  }

  function clearMessage(): void {
    message.value = ''
  }

  function clearNotice(id?: number): void {
    if (id !== undefined && notice.value?.id !== id)
      return
    if (noticeTimer !== undefined)
      clearTimeout(noticeTimer)
    noticeTimer = undefined
    notice.value = undefined
  }

  function showNotice(options: ShowWorkbenchNoticeOptions): void {
    clearNotice()
    const id = ++noticeSequence
    let actionUsed = false
    notice.value = {
      id,
      message: options.message,
      tone: options.tone ?? 'info',
      ...(options.action
        ? {
            action: {
              label: options.action.label,
              run: () => {
                if (actionUsed || notice.value?.id !== id)
                  return
                actionUsed = true
                options.action?.run()
                clearNotice(id)
              },
            },
          }
        : {}),
    }
    const duration = options.durationMs ?? (options.action ? 8000 : 5000)
    if (duration > 0)
      noticeTimer = setTimeout(clearNotice, duration, id)
  }

  function closeExportPreview(): void {
    if (exportPreviewMode.value)
      workspaceView.value = 'design'
  }

  function openExportPreview(mode: WorkbenchExportMode): void {
    workspaceView.value = mode
  }

  /**
   * Records where the routed creation workspace was opened from. Cancel and
   * success both navigate back here, and the destination restores focus to the
   * recorded trigger.
   */
  function setCreationOrigin(origin: WorkbenchCreationOrigin): void {
    creationOrigin.value = origin
  }

  function clearCreationOrigin(): void {
    creationOrigin.value = undefined
  }

  function fitPreviewViewport(width: number): void {
    if (previewViewportPinned.value)
      return
    previewViewport.value = width < 768 ? 'mobile' : width <= 1000 ? 'tablet' : 'desktop'
  }

  function togglePreview(preferred?: PreviewViewport): void {
    if (!previewOpen.value && !previewViewportPinned.value && preferred)
      previewViewport.value = preferred
    workspaceView.value = previewOpen.value ? 'design' : 'experience'
  }

  function setPreviewViewport(value: PreviewViewport): void {
    previewViewport.value = value
    previewViewportPinned.value = true
  }

  function closeAppearanceDrawer(): void {
    appearanceDrawerOpen.value = false
  }

  function openAppearanceDrawer(): void {
    appearanceDrawerOpen.value = true
  }

  function setPaletteFamily(value: WorkbenchPaletteFamily): void {
    paletteFamily.value = value
  }

  function setThemePreference(value: WorkbenchThemePreference): void {
    themePreference.value = value
  }

  function setAgentApprovalMode(value: AgentApprovalMode): void {
    if (workspace)
      void workspace.setPreference(AGENT_APPROVAL_PREFERENCE, value).catch(workspace.reportPreferenceError)
  }

  function toggleLocale(): void {
    localeId.value = localeId.value === 'zh-CN' ? 'en-US' : 'zh-CN'
  }

  if (workspace) {
    watch(workspace.adapter, (storage) => {
      if (!storage)
        return
      const appearance = readWorkbenchAppearancePreference(preferenceStorage)
      themePreference.value = appearance.themePreference
      paletteFamily.value = appearance.paletteFamily
      localeId.value = initialLocale(options, preferenceStorage)
    })
    watch(workspace.preferenceError, (error) => {
      if (error)
        notify(error)
    })
  }

  watch(
    localeId,
    (value) => {
      writeWorkbenchLocalePreference(value, preferenceStorage)
      if (typeof document !== 'undefined')
        document.documentElement.lang = value
    },
    { immediate: true },
  )

  watch(
    themePreference,
    (value, _previous, onCleanup) => {
      if (value !== 'system' || typeof window === 'undefined' || typeof window.matchMedia !== 'function')
        return
      const query = window.matchMedia('(prefers-color-scheme: dark)')
      const syncSystemTheme = (event: Pick<MediaQueryListEvent, 'matches'> | MediaQueryList): void => {
        systemPrefersDark.value = event.matches
      }
      syncSystemTheme(query)
      query.addEventListener('change', syncSystemTheme)
      onCleanup(() => query.removeEventListener('change', syncSystemTheme))
    },
    { immediate: true },
  )

  watch(
    [themePreference, paletteFamily],
    ([nextThemePreference, nextPaletteFamily]) => {
      writeWorkbenchAppearancePreference(
        {
          version: WORKBENCH_APPEARANCE_VERSION,
          themePreference: nextThemePreference,
          paletteFamily: nextPaletteFamily,
        },
        preferenceStorage,
      )
    },
    { immediate: true },
  )

  watch(
    [resolvedTheme, paletteFamily],
    ([nextTheme, nextPaletteFamily]) => {
      if (typeof document === 'undefined')
        return
      document.documentElement.setAttribute('data-theme', nextTheme)
      document.documentElement.setAttribute('data-palette', nextPaletteFamily)
      const overlay = document.getElementById('workbench-overlays')
      overlay?.setAttribute('data-theme', nextTheme)
      overlay?.setAttribute('data-palette', nextPaletteFamily)
    },
    { immediate: true },
  )

  watch(
    () => options.locale?.locale,
    (value) => {
      if (value)
        localeId.value = resolveWorkbenchLocale(value)
    },
  )

  return {
    agentApprovalMode,
    appearanceDrawerOpen,
    clearCreationOrigin,
    clearMessage,
    closeAppearanceDrawer,
    clearNotice,
    closeExportPreview,
    creationOrigin,
    exportPreviewMode,
    editorSession,
    localeId,
    message,
    notice,
    notify,
    openAppearanceDrawer,
    openExportPreview,
    paletteFamily,
    previewOpen,
    previewViewport,
    fitPreviewViewport,
    resolvedTheme,
    setAgentApprovalMode,
    setCreationOrigin,
    setPaletteFamily,
    setPreviewViewport,
    setThemePreference,
    showNotice,
    studioLeftView,
    themePreference,
    toggleLocale,
    togglePreview,
  }
}
