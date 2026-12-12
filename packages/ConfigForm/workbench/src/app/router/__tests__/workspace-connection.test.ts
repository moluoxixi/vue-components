// @vitest-environment happy-dom

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorkspaceConnection } from '../components/AssistantView/components'

vi.mock('../../composables', () => ({
  useWorkbenchController: () => ({
    workbenchLocale: { t: (_key: string, fallback: string) => fallback },
  }),
}))

describe('local AI workspace connection', () => {
  afterEach(() => vi.restoreAllMocks())

  it('only opens the local workspace and removes the link for invalid input', async () => {
    const view = mount(WorkspaceConnection)
    const field = view.get('input')
    const open = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    expect(view.get('a').attributes('href')).toBe('http://127.0.0.1:4332/#/assistant/new')
    for (const value of ['', 'http://example.org', 'http://user@localhost:4332']) {
      await field.setValue(value)
      expect(view.find('a').exists()).toBe(false)
      expect(view.get('[role="alert"]').text()).toContain('localhost')
      await field.trigger('keydown', { key: 'Enter' })
    }
    expect(open).not.toHaveBeenCalled()
    await field.setValue('http://localhost:4311/')
    expect(view.get('a').attributes('href')).toBe('http://localhost:4311/#/assistant/new')
    await field.trigger('keydown', { key: 'Enter' })
    expect(open).toHaveBeenCalledTimes(1)
    view.unmount()
  })

  it('keeps the command available when copying fails and supports another attempt', async () => {
    const view = mount(WorkspaceConnection)
    const help = view.get('details')
    expect(help.element.open).toBe(false)
    const copy = vi.spyOn(navigator.clipboard, 'writeText')
      .mockRejectedValueOnce(new Error('Unavailable'))
      .mockResolvedValueOnce(undefined)
    await help.get('button').trigger('click')
    await flushPromises()
    expect(help.get('[role="alert"]').text()).toContain('manually')
    expect(copy).toHaveBeenCalledWith(help.get('code').text())
    await help.get('button').trigger('click')
    await flushPromises()
    expect(help.find('[role="alert"]').exists()).toBe(false)
    expect(help.get('button').text()).toBe('Copied')
    view.unmount()
  })
})
