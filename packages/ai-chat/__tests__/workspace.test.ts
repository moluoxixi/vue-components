// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ChatWorkspace from '../src/components/ChatWorkspace.vue'

const slots = { default: '<div data-thread>History</div>', footer: '<textarea />' }

describe('chat workspace history', () => {
  it('preserves eager mounting by default', () => {
    const wrapper = mount(ChatWorkspace, { slots })
    expect(wrapper.find('[data-thread]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('keeps the composer ready and mounts lazy history only once', async () => {
    const wrapper = mount(ChatWorkspace, { props: { lazyHistory: true }, slots })
    expect(wrapper.find('textarea').exists()).toBe(true)
    expect(wrapper.find('[data-thread]').exists()).toBe(false)
    await wrapper.get('[aria-label="Show chat history"]').trigger('click')
    const thread = wrapper.get('[data-thread]').element
    await wrapper.get('[aria-label="Hide chat history"]').trigger('click')
    await wrapper.setProps({ collapsed: true })
    await wrapper.setProps({ collapsed: false, busy: true })
    expect(wrapper.get('[data-thread]').element).toBe(thread)
    wrapper.unmount()
  })

  it('shows a first reply without a separate history action', async () => {
    const wrapper = mount(ChatWorkspace, { props: { lazyHistory: true, hasHistory: false }, slots })
    await wrapper.setProps({ busy: true, hasHistory: true })
    expect(wrapper.find('[data-thread]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('waits for a collapsed full-page chat to be opened', async () => {
    const wrapper = mount(ChatWorkspace, { props: { layout: 'page', collapsed: true, lazyHistory: true }, slots })
    expect(wrapper.find('[data-thread]').exists()).toBe(false)
    await wrapper.setProps({ collapsed: false })
    expect(wrapper.find('[data-thread]').exists()).toBe(true)
    wrapper.unmount()
  })
})
