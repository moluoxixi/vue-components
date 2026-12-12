// @vitest-environment happy-dom

import type { WorkbenchTopbarProps } from '../types'
import { DOMWrapper, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createProjectDocumentFixture } from '../../project/__tests__/fixtures'
import { WorkbenchCommandHint, WorkbenchTopbar } from '../components'

const project = createProjectDocumentFixture({ id: 'app', name: 'Account app' })
const currentSurface = project.surfacesById[project.homeSurfaceId]!

function mountTopbar(props: Partial<WorkbenchTopbarProps> = {}) {
  return mount(WorkbenchTopbar, {
    attachTo: document.body,
    // Element Plus emits visible-change from the real transition hooks.
    global: { stubs: { transition: false } },
    props: { project, currentSurface, localeId: 'en-US', statusLabel: 'Saved locally', ...props },
  })
}

function overlayRoot(): DOMWrapper<Element> {
  return new DOMWrapper(document.getElementById('workbench-overlays')!)
}

function menuItem(name: string) {
  return overlayRoot().findAll('[data-mobile-action-menu] [role="menuitem"]').find(item => item.text() === name)!
}

describe('workbench topbar', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="workbench-overlays" class="workbench-overlays" data-theme="dark"></div>'
  })

  afterEach(() => document.body.replaceChildren())

  it('places handoff on the right and labels design and preview alongside their icons', async () => {
    const wrapper = mountTopbar()
    const modes = wrapper.get('.workbench-view-switch')
    expect(modes.findAll('button').map(button => button.text())).toEqual(['Design', 'Preview'])
    expect(modes.findAll('button svg')).toHaveLength(2)
    expect(modes.get('button[aria-label="Design"]').attributes('aria-pressed')).toBe('true')
    await modes.get('button[aria-label="Show preview"]').trigger('click')
    expect(wrapper.emitted('togglePreview')).toHaveLength(1)
    const handoff = wrapper.get('.topbar-actions button[aria-label="Handoff"]')
    await handoff.trigger('click')
    expect(wrapper.emitted('export')).toEqual([['source']])
    await wrapper.setProps({ sourceOpen: true })
    expect(handoff.attributes('aria-pressed')).toBe('true')
    expect(modes.get('button[aria-label="Design"]').attributes('aria-pressed')).toBe('false')
    await modes.get('button[aria-label="Design"]').trigger('click')
    expect(wrapper.emitted('showDesign')).toHaveLength(1)
    wrapper.unmount()
  })

  it('connects the right-side toolbar to canvas actions and explains unavailable history', async () => {
    const undo = vi.fn()
    const redo = vi.fn()
    const wrapper = mountTopbar({
      controls: {
        breakpoint: 'desktop',
        canEditSelection: false,
        canRedo: false,
        canUndo: true,
        copySelection: vi.fn(),
        readonly: false,
        redo,
        removeSelection: vi.fn(),
        selectBreakpoint: vi.fn(),
        undo,
      },
      viewport: 'desktop',
      zoom: 0.5,
    })
    const actions = wrapper.get('.topbar-actions')
    expect(actions.get('button[aria-label="Device size"]').text()).toBe('1440')
    expect(actions.get('button[aria-label="Zoom"]').text()).toBe('50%')
    await actions.get('button[aria-label="Undo"]').trigger('click')
    expect(undo).toHaveBeenCalledOnce()
    const redoButton = actions.get('button[aria-label="Redo"]')
    expect(redoButton.attributes('aria-disabled')).toBe('true')
    await redoButton.trigger('click')
    expect(redo).not.toHaveBeenCalled()
    expect(wrapper.findAllComponents(WorkbenchCommandHint).find(hint => hint.props('label') === 'Redo')?.props('disabledReason')).toBe('No operation to redo')
    for (const [label, event] of [
      ['Properties inspector', 'toggleInspector'],
      ['Full-screen design', 'toggleFullscreen'],
    ]) {
      const button = actions.get(`button[aria-label="${label}"]`)
      expect(button.text()).toBe('')
      await button.trigger('click')
      expect(wrapper.emitted(event!)).toHaveLength(1)
    }
    const fullscreen = actions.get('button[aria-label="Full-screen design"]')
    expect(fullscreen.find('.lucide-scan').exists()).toBe(true)
    await wrapper.setProps({ previewOpen: true })
    expect(actions.get('button[aria-label="Full-screen preview"]').element).toBe(fullscreen.element)
    await wrapper.setProps({ fullscreen: true })
    expect(actions.get('button[aria-label="Exit full screen"]').attributes('aria-pressed')).toBe('true')
    wrapper.unmount()
  })

  it('keeps autosave status and opens version commands after the menu restores focus', async () => {
    const wrapper = mountTopbar({ dirty: true, statusLabel: 'Unsaved' })
    expect(wrapper.get('.revision-state').text()).toBe('Unsaved')
    expect(wrapper.get('.revision-state').attributes('aria-live')).toBe('polite')
    expect(wrapper.find('button[aria-label="Save options"]').exists()).toBe(false)
    const more = wrapper.get('button[aria-label="More actions"]')
    for (const [label, event] of [['Create named checkpoint', 'createCheckpoint'], ['Version history', 'openVersions']]) {
      await more.trigger('click')
      await vi.waitFor(() => expect(more.attributes('aria-expanded')).toBe('true'))
      expect(menuItem('Save now')).toBeUndefined()
      await menuItem(label!).trigger('click')
      expect(wrapper.emitted(event!)).toBeUndefined()
      await vi.waitFor(() => expect(wrapper.emitted(event!)).toHaveLength(1))
      expect(more.attributes('aria-expanded')).toBe('false')
      expect(document.activeElement).toBe(more.element)
    }
    wrapper.unmount()
  })

  it('explains unavailable version commands while leaving the settings menu operable', async () => {
    const wrapper = mountTopbar({ busy: true, repositoryRevision: 7, statusLabel: 'Saving' })
    await wrapper.get('button[aria-label="More actions"]').trigger('click')
    expect(overlayRoot().get('[data-mobile-action-status]').text()).toBe('v7 · Saving')
    expect(menuItem('Version history').attributes('aria-disabled')).toBe('true')
    const commandHints = wrapper.findAllComponents(WorkbenchCommandHint)
    expect(commandHints.find(hint => hint.props('label') === 'Version history')?.props('disabledReason')).toBe('Wait for the current operation to finish')
    expect(menuItem('Workbench settings').attributes('aria-disabled')).not.toBe('true')
    wrapper.unmount()
  })

  it('shows the icon command tooltip on keyboard focus', async () => {
    vi.useFakeTimers()
    const wrapper = mountTopbar()
    try {
      const button = wrapper.get('button[aria-label="Handoff"]')
      ;(button.element as HTMLButtonElement).focus()
      await vi.advanceTimersByTimeAsync(400)
      await nextTick()
      const tooltip = overlayRoot().get('.workbench-command-tooltip')
      expect(tooltip.text()).toContain('download source code')
      expect(tooltip.attributes('role')).toBe('tooltip')
      expect(button.attributes('aria-describedby')).toContain(tooltip.attributes('id'))
    }
    finally {
      wrapper.unmount()
      vi.runOnlyPendingTimers()
      vi.useRealTimers()
    }
  })

  it('routes settings through More after restoring focus', async () => {
    const wrapper = mountTopbar()
    const trigger = wrapper.get('button[aria-label="More actions"]')
    await trigger.trigger('click')
    await vi.waitFor(() => expect(trigger.attributes('aria-expanded')).toBe('true'))
    await menuItem('Workbench settings').trigger('click')
    await vi.waitFor(() => expect(wrapper.emitted('openAppearance')).toHaveLength(1))
    expect(document.activeElement).toBe(trigger.element)
    wrapper.unmount()
  })
})
