// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createWorkbenchUiStore } from '..'
import { createWorkspaceAccess } from '../../storage'
import { AGENT_APPROVAL_PREFERENCE } from '../services/agent-approval'
import 'fake-indexeddb/auto'

function installColorScheme(initiallyDark = false) {
  const listeners = new Set<(event: MediaQueryListEvent) => void>()
  let matches = initiallyDark
  const query = {
    get matches() { return matches },
    media: '(prefers-color-scheme: dark)',
    addEventListener: vi.fn((_type: string, listener: (event: MediaQueryListEvent) => void) => listeners.add(listener)),
    removeEventListener: vi.fn((_type: string, listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener)),
    dispatch(nextMatches: boolean) {
      matches = nextMatches
      listeners.forEach(listener => listener({ matches } as MediaQueryListEvent))
    },
  }
  vi.stubGlobal('matchMedia', vi.fn(() => query))
  return query
}

describe('workbench UI store', () => {
  beforeEach(() => {
    localStorage.clear()
    document.body.innerHTML = '<div id="workbench-overlays" data-theme="dark"></div>'
    installColorScheme(false)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('owns routed-workspace, preview, resources, theme, locale, and message state', async () => {
    const ui = createWorkbenchUiStore({ locale: { locale: 'en-US' } })

    ui.openExportPreview('source')
    ui.setCreationOrigin({ focusKey: 'topbar-new-surface', path: '/projects/project-a/design/home' })
    ui.notify('Saved')
    ui.togglePreview()
    ui.closeExportPreview()
    ui.togglePreview()
    ui.setThemePreference('dark')
    ui.setPaletteFamily('morandi')
    ui.toggleLocale()
    ui.studioLeftView.value = 'theme'
    await nextTick()

    expect(ui.exportPreviewMode.value).toBeUndefined()
    expect(ui.creationOrigin.value).toEqual({
      focusKey: 'topbar-new-surface',
      path: '/projects/project-a/design/home',
    })
    expect(ui.message.value).toBe('Saved')
    expect(ui.previewOpen.value).toBe(false)
    expect(ui.studioLeftView.value).toBe('theme')
    expect(ui.themePreference.value).toBe('dark')
    expect(ui.resolvedTheme.value).toBe('dark')
    expect(ui.paletteFamily.value).toBe('morandi')
    expect(document.getElementById('workbench-overlays')?.dataset.theme).toBe('dark')
    expect(document.getElementById('workbench-overlays')?.dataset.palette).toBe('morandi')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.documentElement.dataset.palette).toBe('morandi')
    expect(ui.localeId.value).toBe('zh-CN')
    expect(document.documentElement.lang).toBe('zh-CN')
  })

  it('tracks the system scheme only while system mode is selected', async () => {
    const query = installColorScheme(false)
    const ui = createWorkbenchUiStore({})
    expect(ui.resolvedTheme.value).toBe('light')
    expect(query.addEventListener).toHaveBeenCalledOnce()

    query.dispatch(true)
    await nextTick()
    expect(ui.resolvedTheme.value).toBe('dark')

    ui.setThemePreference('light')
    await nextTick()
    expect(query.removeEventListener).toHaveBeenCalledOnce()
    query.dispatch(true)
    expect(ui.resolvedTheme.value).toBe('light')
  })

  it('restores and persists application appearance outside project state', async () => {
    localStorage.setItem('moluoxixi.config-form.workbench.appearance', JSON.stringify({
      version: 1,
      themePreference: 'dark',
      paletteFamily: 'glass',
    }))
    const workspace = createWorkspaceAccess()
    const adapter = await workspace.ensureStorage()
    try {
      const ui = createWorkbenchUiStore({}, workspace)
      expect(ui.themePreference.value).toBe('dark')
      expect(ui.paletteFamily.value).toBe('glass')

      ui.setThemePreference('system')
      ui.setPaletteFamily('cyber')
      await nextTick()
      await workspace.flush()
      const saved = await adapter.records.get<string>('preferences', 'moluoxixi.config-form.workbench.appearance')
      expect(JSON.parse(saved!)).toEqual({
        version: 1,
        themePreference: 'system',
        paletteFamily: 'cyber',
      })
      expect(localStorage.getItem('moluoxixi.config-form.workbench.appearance')).toContain('glass')
    }
    finally {
      adapter.close()
    }
  })

  it('stores the approval level in workspace preferences and restores it', async () => {
    const workspace = createWorkspaceAccess()
    const adapter = await workspace.ensureStorage()
    try {
      await workspace.setPreference(AGENT_APPROVAL_PREFERENCE, 'invalid')
      const ui = createWorkbenchUiStore({}, workspace)
      expect(ui.agentApprovalMode.value).toBe('review')
      ui.setAgentApprovalMode('automatic')
      await workspace.flush()
      expect(await adapter.records.get('preferences', AGENT_APPROVAL_PREFERENCE)).toBe('automatic')
      const reopened = createWorkspaceAccess()
      const reopenedAdapter = await reopened.ensureStorage()
      try {
        expect(createWorkbenchUiStore({}, reopened).agentApprovalMode.value).toBe('automatic')
      }
      finally {
        reopenedAdapter.close()
      }
    }
    finally {
      adapter.close()
    }
  })

  it('retains the selected resource panel across handoff', () => {
    const ui = createWorkbenchUiStore({})
    ui.studioLeftView.value = 'layers'
    ui.openExportPreview('source')
    expect(ui.exportPreviewMode.value).toBe('source')
    ui.closeExportPreview()
    expect(ui.exportPreviewMode.value).toBeUndefined()
    expect(ui.studioLeftView.value).toBe('layers')
  })

  it('closes preview and clears the creation origin through explicit UI operations', () => {
    const ui = createWorkbenchUiStore({})
    ui.togglePreview()
    ui.togglePreview()
    ui.setCreationOrigin({ path: '/projects' })
    ui.clearCreationOrigin()

    expect(ui.previewOpen.value).toBe(false)
    expect(ui.creationOrigin.value).toBeUndefined()
  })

  it('fits the preview on resize until a device has been chosen explicitly', () => {
    const ui = createWorkbenchUiStore({})
    ui.togglePreview()
    ui.fitPreviewViewport(390)
    expect(ui.previewViewport.value).toBe('mobile')
    ui.togglePreview()
    ui.togglePreview()
    expect(ui.previewViewport.value).toBe('mobile')
    ui.fitPreviewViewport(806)
    expect(ui.previewViewport.value).toBe('tablet')
    ui.fitPreviewViewport(1360)
    expect(ui.previewViewport.value).toBe('desktop')
    ui.setPreviewViewport('tablet')
    ui.fitPreviewViewport(390)
    ui.togglePreview()
    ui.togglePreview('desktop')
    expect(ui.previewViewport.value).toBe('tablet')
  })

  it('preserves preview while switching resource tabs', () => {
    const ui = createWorkbenchUiStore({})
    ui.togglePreview()
    ui.studioLeftView.value = 'pages'
    expect(ui.previewOpen.value).toBe(true)
    expect(ui.studioLeftView.value).toBe('pages')
  })

  it('switches between experience and both handoff formats without retaining a second active view', () => {
    const ui = createWorkbenchUiStore({})
    ui.openExportPreview('source')
    ui.togglePreview('tablet')
    expect(ui.exportPreviewMode.value).toBeUndefined()
    expect(ui.previewOpen.value).toBe(true)
    expect(ui.previewViewport.value).toBe('tablet')

    ui.openExportPreview('config')
    expect(ui.previewOpen.value).toBe(false)
    expect(ui.exportPreviewMode.value).toBe('config')
  })

  it('publishes a one-shot actionable notice without turning it into document state', () => {
    const ui = createWorkbenchUiStore({})
    const firstAction = vi.fn()
    ui.showNotice({
      action: { label: 'Undo', run: firstAction },
      durationMs: 0,
      message: 'Deleted',
      tone: 'success',
    })
    const first = ui.notice.value!
    first.action?.run()
    first.action?.run()

    expect(firstAction).toHaveBeenCalledOnce()
    expect(ui.notice.value).toBeUndefined()

    ui.showNotice({ action: { label: 'Undo', run: firstAction }, durationMs: 0, message: 'First' })
    const staleAction = ui.notice.value?.action
    ui.showNotice({ durationMs: 0, message: 'Second' })
    staleAction?.run()
    expect(firstAction).toHaveBeenCalledOnce()
    expect(ui.notice.value?.message).toBe('Second')
  })

  it('expires only the currently scheduled notice', () => {
    vi.useFakeTimers()
    const ui = createWorkbenchUiStore({})

    ui.showNotice({ durationMs: 100, message: 'First' })
    vi.advanceTimersByTime(50)
    ui.showNotice({ durationMs: 100, message: 'Second' })
    vi.advanceTimersByTime(50)
    expect(ui.notice.value?.message).toBe('Second')

    vi.advanceTimersByTime(50)
    expect(ui.notice.value).toBeUndefined()
  })
})
