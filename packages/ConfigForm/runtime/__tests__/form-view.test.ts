import type { ConfigFormFieldSlotContext } from '@moluoxixi/config-form-headless'
import type { Component } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, shallowRef } from 'vue'
import { ConfigForm, ConfigFormRenderer, useForm } from '../index'

const field = {
  field: 'name',
  id: 'name',
  component: 'input',
  valueProp: 'value',
  trigger: 'input',
  getValueFromEvent: (event: unknown) => (event as { target: HTMLInputElement }).target.value,
}
const section = (child: typeof field) => ({ id: 'box', component: 'section', slots: { default: [child] } })

it('never transfers field definitions, values or server errors when switching or detaching', async () => {
  const other = { ...field, field: 'other', id: 'other' }
  const first = useForm<Record<string, string>>({ initialValues: { name: 'A' }, fields: [field] })
  const second = useForm<Record<string, string>>({ initialValues: { other: 'B' }, fields: [other] })
  const active = shallowRef(first)
  const wrapper = mount(defineComponent({
    setup: () => () => h(ConfigFormRenderer as Component, { form: active.value }),
  }))
  first.setErrors({ name: ['server'] })
  active.value = second
  await nextTick()
  expect(wrapper.get('[data-field]').attributes('data-field')).toBe('other')
  expect(wrapper.get<HTMLInputElement>('input').element.value).toBe('B')
  second.setErrors({ other: ['server B'] })
  wrapper.unmount()
  expect(first.getValues()).toEqual({ name: 'A' })
  expect(first.errors.value.name).toEqual(['server'])
  expect(second.getValues()).toEqual({ other: 'B' })
  expect(second.errors.value.other).toEqual(['server B'])
  first.dispose()
  second.dispose()
})

it.each(['hidden', 'required'])('keeps nested %s policy when mounted', async (rule) => {
  const node = { ...field, [rule]: true }
  const form = useForm({ initialValues: { name: rule === 'required' ? '' : 'private' }, fields: [section(node)] })
  const wrapper = mount(ConfigForm as Component, { props: { form } })
  try {
    await flushPromises()
    const save = vi.fn()
    expect(await form.handleSubmit(save)()).toBe(rule !== 'required')
    if (rule === 'hidden') {
      expect(wrapper.find('input').exists()).toBe(false)
      expect(save).toHaveBeenCalledWith({})
    }
    else {
      expect(save).not.toHaveBeenCalled()
      expect(form.errors.value.name).toBeDefined()
    }
  }
  finally {
    wrapper.unmount()
    form.dispose()
  }
})

const views = { ConfigForm, ConfigFormRenderer }

it.each(Object.entries(views))('%s subscribes only to current listeners when handlers change without a rerender', async (_, view) => {
  const form = useForm({ initialValues: { name: 'A' }, fields: [field] })
  const connect = vi.spyOn(form, 'connectRenderer')
  const first = vi.fn()
  const next = vi.fn()
  const current = shallowRef<typeof first>()
  const wrapper = mount(defineComponent({
    setup: () => () => h(view as Component, { form, onFieldChange: current.value }),
  }))
  try {
    const [hooks] = connect.mock.calls[0]!
    expect(hooks.onFieldChange).toBeUndefined()
    current.value = first
    await nextTick()
    form.setValue('name', 'B')
    current.value = next
    await nextTick()
    form.setValue('name', 'C')
    current.value = undefined
    await nextTick()
    expect(hooks.onFieldChange).toBeUndefined()
    form.setValue('name', 'D')
    expect(first).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ value: 'B', values: { name: 'B' } }))
    expect(next).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ value: 'C', values: { name: 'C' } }))
    expect(connect).toHaveBeenCalledOnce()
  }
  finally {
    wrapper.unmount()
    form.dispose()
  }
})

it('keeps a renderer in a slot independent of the outer form and honors once listeners', () => {
  const outer = useForm({ initialValues: { name: 'A' }, fields: [field] })
  const inner = useForm({ initialValues: { name: 'B' }, fields: [field] })
  const onChange = vi.fn()
  const onChangeOnce = vi.fn()
  const wrapper = mount(ConfigForm as Component, {
    props: { form: outer, onChange },
    slots: { default: () => h(ConfigFormRenderer as Component, { form: inner, onChangeOnce }) },
  })
  try {
    inner.setValue('name', 'C')
    inner.setValue('name', 'D')
    outer.setValue('name', 'E')
    expect(onChangeOnce).toHaveBeenCalledExactlyOnceWith({ name: 'C' })
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ name: 'E' })
    expect(wrapper.emitted('change')).toEqual([[{ name: 'E' }]])
  }
  finally {
    wrapper.unmount()
    inner.dispose()
    outer.dispose()
  }
})

it.each(Object.entries(views))('%s isolates form callbacks from view notifications for both success and failure', async (_, view) => {
  const saved = vi.fn()
  const error = vi.fn()
  const changed = vi.fn()
  const fields = [{ ...field, required: true }]
  const form = useForm({ initialValues: { name: 'A' }, fields, onSubmit: saved, onError: error, onChange: changed })
  const mutate = (value: Record<string, unknown>) => {
    value.name = 'modified'
  }
  const wrapper = mount(view as Component, { props: { form, onSubmit: mutate, onError: mutate, onChange: mutate } })
  try {
    await flushPromises()
    form.setValue('name', 'B')
    expect(await form.handleSubmit()()).toBe(true)
    expect(saved).toHaveBeenCalledExactlyOnceWith({ name: 'B' })
    expect(changed).toHaveBeenCalledExactlyOnceWith({ name: 'B' })
    form.setValue('name', '')
    expect(await form.handleSubmit()()).toBe(false)
    expect(error).toHaveBeenCalledWith({ name: ['必填'] })
    expect(form.errors.value.name).toEqual(['必填'])
    expect(form.getValue('name')).toBe('')
  }
  finally {
    wrapper.unmount()
    form.dispose()
  }
})

it('does not recreate computed bindings when a rendered control changes or blurs', async () => {
  const fields = [field, { ...field, id: 'other', field: 'other' }]
  const form = useForm({ initialValues: { name: 'A', other: 'B' }, fields })
  const bind = vi.spyOn(form, 'bindField')
  const wrapper = mount(ConfigFormRenderer as Component, { props: { form } })
  try {
    await flushPromises()
    bind.mockClear()
    await wrapper.get('input').setValue('Updated')
    await wrapper.get('input').trigger('blur')
    expect(form.values.value.name).toBe('Updated')
    expect(form.meta.value.fields.name?.touched).toBe(true)
    expect(bind).not.toHaveBeenCalled()
  }
  finally {
    wrapper.unmount()
    form.dispose()
  }
})

it('refreshes the binding when a new node takes over the same root key', async () => {
  const fields = shallowRef([field])
  const form = useForm({ fields: () => fields.value, initialValues: { name: 'A' } })
  const wrapper = mount(ConfigFormRenderer as Component, { props: { form } })
  try {
    fields.value = [{ ...field, id: 'new' }]
    await nextTick()
    await wrapper.get('input').setValue('B')
    expect(form.values.value.name).toBe('B')
  }
  finally {
    wrapper.unmount()
    form.dispose()
  }
})

it('delivers a late submit to the owner without sending it to a replacement view', async () => {
  const gate = Promise.withResolvers<void>()
  const onSubmit = vi.fn()
  const owner = vi.fn()
  const first = useForm({ fields: [{ ...field, validator: () => gate.promise }], initialValues: { name: 'A' }, onSubmit: owner })
  const second = useForm({ fields: [field], initialValues: { name: 'B' } })
  const current = shallowRef(first)
  const wrapper = mount(defineComponent({
    setup: () => () => h(ConfigFormRenderer as Component, { form: current.value, onSubmit }),
  }))
  try {
    const pending = first.handleSubmit()()
    current.value = second
    await nextTick()
    gate.resolve()
    expect(await pending).toBe(true)
    expect(owner).toHaveBeenCalledExactlyOnceWith({ name: 'A' })
    expect(onSubmit).not.toHaveBeenCalled()
    expect(await second.handleSubmit()()).toBe(true)
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ name: 'B' })
  }
  finally {
    gate.resolve()
    wrapper.unmount()
    first.dispose()
    second.dispose()
  }
})

const ProtocolControl = defineComponent({
  inheritAttrs: false,
  setup(_, { slots }) {
    return () => h('span', slots.default?.())
  },
})
const protocolField = {
  id: 'name',
  field: 'name',
  component: ProtocolControl,
  valueProp: 'current',
  trigger: 'commit',
  blurTrigger: 'leave',
}

it('keeps a binding on its own row and drops removed listeners even when the index is reused', async () => {
  const form = useForm({
    initialValues: { rows: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] },
    fields: [{
      id: 'rows',
      component: 'section',
      valueScope: { kind: 'array', field: 'rows', itemKey: 'id' },
      slots: { default: [protocolField] },
    }],
  })
  const bind = vi.spyOn(form, 'bindField')
  const wrapper = mount(ConfigFormRenderer as Component, { props: { form } })
  try {
    const controls = () => wrapper.findAllComponents(ProtocolControl)
    const first = form.listRows('rows')[0]!
    const update = controls()[0]!.vm.$attrs.onCommit as (value: string) => void
    const blur = controls()[0]!.vm.$attrs.onLeave as () => void
    form.moveRow('rows', first.rowId, 1)
    await nextTick()
    expect(controls()[1]!.vm.$attrs.onCommit).toBe(update)
    expect(bind).toHaveBeenCalledTimes(2)
    update('Edited')
    expect(form.getValues().rows.map(row => row.name)).toEqual(['B', 'Edited'])
    form.removeRow('rows', first.rowId)
    const added = form.appendRow('rows', { id: 'a', name: 'New' })
    await nextTick()
    expect(added.row.rowId).not.toBe(first.rowId)
    expect(bind).toHaveBeenCalledTimes(3)
    update('late')
    blur()
    expect(form.getValues().rows.map(row => row.name)).toEqual(['B', 'New'])
    expect(form.meta.value.touched).toBe(false)
  }
  finally {
    wrapper.unmount()
    form.dispose()
  }
})

it('retires cached events on protocol changes, form swaps and unmount', async () => {
  const fields = shallowRef<Array<typeof protocolField & { getValueFromEvent?: (value: unknown) => string }>>([protocolField])
  const makeForm = () => useForm({ initialValues: { name: 'Original' }, fields: () => fields.value })
  const first = makeForm()
  const second = makeForm()
  const current = shallowRef(first)
  const wrapper = mount(defineComponent({
    setup: () => () => h(ConfigFormRenderer as Component, { form: current.value }),
  }))
  try {
    const attrs = () => wrapper.getComponent(ProtocolControl).vm.$attrs
    const commit = attrs().onCommit as (value: string) => void
    const leave = attrs().onLeave as () => void
    fields.value = [{ ...protocolField, valueProp: 'chosen', trigger: 'pick', blurTrigger: 'close' }]
    await nextTick()
    expect(attrs().chosen).toBe('Original')
    expect(attrs().onCommit).toBeUndefined()
    commit('late')
    leave()
    expect(first.values.value.name).toBe('Original')
    expect(first.meta.value.touched).toBe(false)
    const outdated = attrs().onPick as (value: string) => void
    fields.value = [{ ...fields.value[0]!, getValueFromEvent: (value: unknown) => String(value).trim() }]
    await nextTick()
    outdated('wrong extractor')
    expect(first.values.value.name).toBe('Original')
    const pick = attrs().onPick as (value: string) => void
    pick('  Edited  ')
    current.value = second
    await nextTick()
    pick('late')
    expect(first.values.value.name).toBe('Edited')
    expect(second.values.value.name).toBe('Original')
    const nextPick = attrs().onPick as (value: string) => void
    nextPick('Next')
    wrapper.unmount()
    nextPick('after unmount')
    expect(second.values.value.name).toBe('Next')
  }
  finally {
    if (wrapper.exists())
      wrapper.unmount()
    first.dispose()
    second.dispose()
  }
})

it('never sends a saved control emit or slot write into the replacement form', async () => {
  let write!: (value: string) => void
  const fields = [{
    ...protocolField,
    slots: { default: ({ setValue }: ConfigFormFieldSlotContext) => {
      write = setValue
      return null
    } },
  }]
  const first = useForm({ initialValues: { name: 'A' }, fields })
  const second = useForm({ initialValues: { name: 'B' }, fields })
  const current = shallowRef(first)
  const wrapper = mount(defineComponent({
    setup: () => () => h(ConfigFormRenderer as Component, { form: current.value }),
  }))
  try {
    const emit = wrapper.getComponent(ProtocolControl).vm.$emit
    const set = write
    current.value = second
    await nextTick()
    emit('commit', 'late control')
    expect(second.values.value.name).toBe('B')
    set('late slot')
    expect(second.values.value.name).toBe('B')
    expect(first.values.value.name).toBe('A')
  }
  finally {
    wrapper.unmount()
    first.dispose()
    second.dispose()
  }
})

it('retires the last row slot and its extractor when the list becomes empty', async () => {
  let set!: (value: string) => void
  const extract = vi.fn((value: unknown) => String(value))
  const form = useForm({
    initialValues: { rows: [{ name: 'A' }] },
    fields: [{
      component: 'div',
      id: 'rows',
      valueScope: { kind: 'array', field: 'rows' },
      slots: { default: [{
        ...protocolField,
        getValueFromEvent: extract,
        slots: { default: ({ setValue }: ConfigFormFieldSlotContext) => {
          set = setValue
          return null
        } },
      }] },
    }],
  })
  const wrapper = mount(ConfigFormRenderer as Component, { props: { form } })
  try {
    const commit = wrapper.getComponent(ProtocolControl).vm.$attrs.onCommit as (value: string) => void
    form.removeRow('rows', form.listRows('rows')[0]!.rowId)
    await nextTick()
    commit('late')
    expect(extract).not.toHaveBeenCalled()
    expect(() => set('stale')).not.toThrow()
    expect(form.getValues().rows).toHaveLength(0)
  }
  finally {
    wrapper.unmount()
    form.dispose()
  }
})

it('respects live field locks when an editor keeps a slot setter', async () => {
  let set!: (value: string) => void
  const disabled = shallowRef(false)
  const form = useForm({
    initialValues: { name: 'A' },
    fields: [{
      ...protocolField,
      disabled: () => disabled.value,
      slots: { default: ({ setValue }: ConfigFormFieldSlotContext) => {
        set = setValue
        return null
      } },
    }],
  })
  const wrapper = mount(ConfigFormRenderer as Component, { props: { form } })
  try {
    const saved = set
    disabled.value = true
    await nextTick()
    saved('blocked')
    expect(form.getValue('name')).toBe('A')
    disabled.value = false
    await nextTick()
    saved('current')
    expect(form.getValue('name')).toBe('current')
    await wrapper.setProps({ mode: 'design' })
    saved('design')
    expect(form.getValue('name')).toBe('current')
  }
  finally {
    wrapper.unmount()
    form.dispose()
  }
})

it.each(Object.entries(views))('%s lets Vue deliver once, supports replacement, and stops requesting payloads on removal', async (_, view) => {
  const form = useForm({ initialValues: { name: 'A' }, fields: [field] })
  const connect = vi.spyOn(form, 'connectRenderer')
  const once = vi.fn()
  const regular = vi.fn()
  const enabled = shallowRef(false)
  const single = shallowRef(true)
  const wrapper = mount(defineComponent({
    setup: () => () => h(view as Component, {
      form,
      onChangeOnce: single.value ? once : undefined,
      onChange: enabled.value ? regular : undefined,
    }),
  }))
  try {
    const [notifications] = connect.mock.calls[0]!
    expect(notifications.onChange).toBeTypeOf('function')
    form.setValue('name', 'B')
    expect(once).toHaveBeenCalledExactlyOnceWith({ name: 'B' })
    form.setValue('name', 'again')
    expect(once).toHaveBeenCalledOnce()
    enabled.value = true
    await nextTick()
    form.setValue('name', 'C')
    expect(regular).toHaveBeenCalledExactlyOnceWith({ name: 'C' })
    enabled.value = false
    single.value = false
    await nextTick()
    expect(notifications.onChange).toBeUndefined()
    form.setValue('name', 'unobserved')
    expect(regular).toHaveBeenCalledOnce()
    expect(once).toHaveBeenCalledOnce()
    expect(connect).toHaveBeenCalledOnce()
  }
  finally {
    wrapper.unmount()
    form.dispose()
  }
})

it('refreshes the rendered tree when submission observes a removed plain field', async () => {
  const fields = [field, { ...field, field: 'private', id: 'secret' }]
  const saved = vi.fn()
  const form = useForm({ fields, initialValues: { name: 'Ada', private: 'omit' }, onSubmit: saved })
  const wrapper = mount(ConfigForm as Component, { props: { form } })
  try {
    expect(wrapper.findAll('input')).toHaveLength(2)
    fields.pop()
    form.setValue('name', 'Grace')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(saved).toHaveBeenCalledExactlyOnceWith({ name: 'Grace' })
    expect(wrapper.findAll('input')).toHaveLength(1)
  }
  finally {
    wrapper.unmount()
    form.dispose()
  }
})
