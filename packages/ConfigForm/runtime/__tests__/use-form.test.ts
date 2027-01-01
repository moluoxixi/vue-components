import type { Component } from 'vue'
import { useForm as headlessForm } from '@moluoxixi/config-form-headless'
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, h, nextTick, ref, shallowRef } from 'vue'
import { ConfigFormRenderer, useForm } from '../index'
import FormBindingFixture from './FormBindingFixture.vue'

describe('public composable in a Vue template', () => {
  it('uses the same Headless export and binds both inputs without duplicate listeners', async () => {
    expect(useForm).toBe(headlessForm)
    const initial = { name: 'Ada', active: false }
    const changed = vi.fn()
    const checkName = vi.fn((value: string) => value.length < 2 ? 'Too short' : undefined)
    const gate = Promise.withResolvers<void>()
    const save = vi.fn(() => gate.promise)
    const wrapper = mount(FormBindingFixture, { props: { initial, changed, checkName, save } })
    try {
      const name = wrapper.get('input[aria-label="Name"]')
      expect((name.element as HTMLInputElement).value).toBe('Ada')
      await name.setValue('A')
      await flushPromises()
      expect(changed).toHaveBeenCalledExactlyOnceWith({ name: 'A', active: false })
      expect(checkName).toHaveBeenCalledExactlyOnceWith('A')
      expect(name.attributes('aria-invalid')).toBe('true')
      expect(wrapper.get('output').text()).toBe('Too short')
      await name.trigger('blur')
      expect(wrapper.get('output').attributes('data-touched')).toBe('true')
      await name.setValue('Grace')
      await flushPromises()
      expect(checkName).toHaveBeenCalledTimes(2)
      expect(wrapper.get('output').text()).toBe('')
      await wrapper.get('input[type="checkbox"]').setValue(true)
      expect(changed).toHaveBeenCalledTimes(3)
      await wrapper.get('form').trigger('submit')
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(save).toHaveBeenCalledExactlyOnceWith({ name: 'Grace', active: true })
      expect(wrapper.get('form').attributes('aria-busy')).toBe('true')
      gate.resolve()
      await flushPromises()
      expect(wrapper.get('form').attributes('aria-busy')).toBe('false')
      expect(initial).toEqual({ name: 'Ada', active: false })
    }
    finally {
      gate.resolve()
      wrapper.unmount()
    }
  })
})

const name = { id: 'name', field: 'name', component: 'input' }

it('switches the rendered form without leaving listeners on the old instance', async () => {
  const first = useForm({ initialValues: { name: 'Ada' }, fields: [name] })
  const values = ref({ name: 'New' })
  const second = useForm({ values, fields: [name] })
  const active = shallowRef(first)
  const changed = vi.fn()
  const wrapper = mount(defineComponent({
    setup: () => () => h(ConfigFormRenderer<{ name: string }>, { form: active.value, onChange: changed }),
  }))
  try {
    active.value = second
    await nextTick()
    first.setValue('name', 'Detached')
    expect(changed).not.toHaveBeenCalled()
    second.setErrors({ name: ['old error'] })
    values.value.name = 'Ada'
    expect(second.errors.value).toEqual({})
    expect(second.meta.value.dirty).toBe(true)
    second.setValue('name', 'Updated')
    expect(changed).toHaveBeenCalledExactlyOnceWith({ name: 'Updated' })
  }
  finally {
    wrapper.unmount()
    first.dispose()
    second.dispose()
  }
})

it('publishes actual retired row scopes even without a field instance to observe', () => {
  const host = shallowRef({ rows: [{}, {}] })
  const retired = vi.fn()
  const form = useForm({ values: host, onScopeInvalidated: retired, fields: [{ id: 'rows', component: 'section', valueScope: { field: 'rows', kind: 'array' } }] })
  const wrapper = mount(ConfigFormRenderer as Component, { props: {
    form,

  } })
  try {
    const [first, second] = form.listRows('rows')
    form.moveRow('rows', first!.rowId, 1)
    expect(retired).not.toHaveBeenCalled()
    form.removeRow('rows', first!.rowId)
    expect(retired).toHaveBeenCalledExactlyOnceWith(first!.scope)
    host.value = { rows: [{}] }
    expect(retired).toHaveBeenCalledTimes(2)
    expect(retired).toHaveBeenLastCalledWith(second!.scope)
  }
  finally {
    wrapper.unmount()
    expect(host.value).toEqual({ rows: [{}] })
    form.dispose()
  }
})

it('keeps server errors and in-flight submit when the same host is rebound', async () => {
  const host = ref({ name: 'Ada' })
  const gate = Promise.withResolvers<void>()
  const binding = shallowRef({ host })
  const form = useForm({ values: computed({ get: () => binding.value.host.value, set: value => binding.value.host.value = value }), fields: [{ ...name, validator: () => gate.promise }] })
  const wrapper = mount(ConfigFormRenderer as Component, { props: {
    form,
    onSubmit: vi.fn(),

  } })
  try {
    form.setErrors({ name: ['server'] })
    binding.value = { host }
    await nextTick()
    expect(form.errors.value).toEqual({ name: ['server'] })
    const pending = form.handleSubmit()()
    binding.value = { host }
    await nextTick()
    gate.resolve()
    expect(await pending).toBe(true)
    expect(wrapper.emitted('submit')).toEqual([[{ name: 'Ada' }]])
  }
  finally {
    gate.resolve()
    wrapper.unmount()
    form.dispose()
  }
})

it('uses one field, validation policy and submit lock for a hand-written input and a mounted control', async () => {
  const gate = Promise.withResolvers<void>()
  const save = vi.fn(() => gate.promise)
  const check = vi.fn()
  const form = useForm({ initialValues: { name: 'Ada' }, onSubmit: save, fields: [{
    ...name,
    id: 'rendered',
    valueProp: 'value',
    trigger: 'input',
    getValueFromEvent: (event: unknown) => ((event as Event).target as HTMLInputElement).value,
  }] })
  const [value] = form.defineField('name', { required: true, validateOn: 'change', validator: check })
  value.value = 'Edited'
  form.setTouched('name')
  const wrapper = mount(ConfigFormRenderer as Component, { props: {
    form,

  } })
  try {
    const input = wrapper.get('input')
    expect(input.element.value).toBe('Edited')
    expect(input.attributes('aria-required')).toBe('true')
    expect(form.getFieldMeta('name')).toEqual({ dirty: true, touched: true })
    check.mockClear()
    await input.setValue('Updated')
    expect(value.value).toBe('Updated')
    expect(check).toHaveBeenCalledOnce()
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(form.isSubmitting.value).toBe(true)
    expect(await form.handleSubmit()()).toBe(false)
    expect(save).toHaveBeenCalledExactlyOnceWith({ name: 'Updated' })
    gate.resolve()
    await flushPromises()
    expect(form.isSubmitting.value).toBe(false)
    form.defineField('name', { disabled: true })
    await nextTick()
    expect(input.element.disabled).toBe(true)
    expect(input.element.parentElement?.title).toMatch(/enable/i)
    await form.resetForm()
    expect(input.element.value).toBe('Ada')
  }
  finally {
    gate.resolve()
    wrapper.unmount()
    form.dispose()
  }
})

it('keeps validation and form-owned data on detach until the owner cancels', async () => {
  const host = ref({ name: 'Ada' })
  let signal!: AbortSignal
  const fields = [{
    ...name,
    validator: (_value: unknown, _values: unknown, context: { signal: AbortSignal }) => {
      signal = context.signal
      return new Promise<void>(() => {})
    },
  }]
  const form = useForm({ values: host, fields })
  const wrapper = mount(ConfigFormRenderer as Component, { props: { form } })
  form.setTouched()
  form.setErrors({ name: ['server'] })
  const pending = form.validate()
  wrapper.unmount()
  expect(signal.aborted).toBe(false)
  form.setErrors({ name: ['server'] })
  expect(signal.aborted).toBe(true)
  expect(await pending).toBe(false)
  expect(form.errors.value.name).toEqual(['server'])
  expect(form.getFieldMeta('name').touched).toBe(true)
  expect(host.value.name).toBe('Ada')
  const again = mount(ConfigFormRenderer as Component, { props: { form } })
  expect(again.text()).toContain('server')
  again.unmount()
  form.dispose()
})

it('keeps headless values, policies and constraints when the view mounts on an existing root', async () => {
  const locked = ref(true)
  const form = useForm({
    initialValues: { name: 'Ada' },
    fields: [{ ...name, id: 'headless', required: true, valueProp: 'value' }],
    readonly: () => locked.value,
  })
  form.setValue('name', 'Grace')
  const wrapper = mount(ConfigFormRenderer as Component, { props: {
    form,
  } })
  try {
    expect(form.getValue('name')).toBe('Grace')
    expect(wrapper.find('input').exists()).toBe(false)
    expect(wrapper.text()).toContain('Grace')
    locked.value = false
    await nextTick()
    expect(wrapper.get('input').attributes('aria-required')).toBe('true')
    form.setValue('name', '')
    expect(await form.validate()).toBe(false)
    expect(form.errors.value.name).toEqual(['必填'])
    await form.resetForm()
    expect(form.getValue('name')).toBe('Ada')
  }
  finally {
    wrapper.unmount()
    form.dispose()
  }
})
