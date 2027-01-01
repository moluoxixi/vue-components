import type { Component } from 'vue'
import { ConfigForm, ConfigFormError, useForm } from '@moluoxixi/config-form'
import { createFormRuntime } from '@moluoxixi/config-form/plugins'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import {
  createRekaUiPlugin,
  REKA_UI_FIELD_BINDINGS,
  REKA_UI_READONLY_ADAPTERS,
  RekaCheckbox,
  RekaCombobox,
  RekaNumberField,
  RekaPinInput,
  RekaRadioGroup,
  RekaSelect,
  RekaSlider,
  RekaSwitch,
  RekaTagsInput,
} from '../index'
import { options } from './fixture'

enableAutoUnmount(afterEach)

const components = { RekaCheckbox, RekaCombobox, RekaNumberField, RekaPinInput, RekaRadioGroup, RekaSelect, RekaSlider, RekaSwitch, RekaTagsInput }
const runtime = { plugins: [createRekaUiPlugin()] }

describe('runtime registration', () => {
  it('resolves the same named controls and binding on both registration paths', () => {
    const registry = createFormRuntime(runtime)
    expect(Object.keys(REKA_UI_FIELD_BINDINGS).sort()).toEqual(Object.keys(components))
    expect(Object.keys(REKA_UI_READONLY_ADAPTERS).sort()).toEqual(Object.keys(components))
    for (const [key, component] of Object.entries(components)) {
      const expected = { valueProp: 'modelValue', trigger: 'update:modelValue', blurTrigger: 'blur' }
      expect(registry.getFieldDefaults({ component, field: 'x' })).toMatchObject(expected)
      const field = registry.transformField({ component: key, field: 'x' })
      expect(field.component).toBe(component)
      expect(field).toMatchObject(expected)
      expect(REKA_UI_FIELD_BINDINGS[key]).toEqual(expected)
    }
    expect(runtime.plugins[0]!.name).toBe('reka-ui')
    expect(Object.isFrozen(REKA_UI_READONLY_ADAPTERS)).toBe(true)
  })

  it('limits strict binding diagnostics to Reka fields and leaves component resolution to Runtime', () => {
    const strict = createFormRuntime(runtime)
    const unknown = { name: 'RekaCustom' }
    const loose = createFormRuntime({ plugins: [createRekaUiPlugin({ strict: false })] })
    expect(() => strict.transformField({ component: unknown, field: 'x' })).toThrow(ConfigFormError)
    expect(() => strict.getFieldDefaults({ component: 'RekaCustom', field: 'x' })).toThrow(/Unknown Reka UI/)
    expect(() => loose.transformField({ component: 'RekaCustom', field: 'x' })).toThrow(/Unknown component key/)
    expect(loose.transformField({ component: unknown, field: 'x' }).component).toBe(unknown)
    expect(strict.transformField({ component: unknown }).component).toBe(unknown)
    expect(strict.transformField({ component: 'input', field: 'x' }).component).toBe('input')
    expect(strict.transformField({ component: {}, field: 'x' }).component).toEqual({})
    expect(() => createFormRuntime({ ...runtime, components: { RekaCheckbox } })).toThrow(/conflict/)
  })

  it('merges custom defaults without changing built-ins and preserves explicit field configuration', () => {
    const plugin = createRekaUiPlugin({
      name: 'custom',
      bindings: {
        RekaCustom: {
          valueProp: 'value',
          trigger: 'change',
          blurTrigger: 'leave',
          props: { style: { color: 'red', width: 90 } },
        },
      },
      readonlyAdapters: { RekaSelect: ({ value }) => `custom-${String(value)}` },
    })
    const registry = createFormRuntime({ components: { RekaCustom: RekaCheckbox }, plugins: [plugin] })
    expect(plugin.name).toBe('custom')
    expect(registry.transformField({
      component: 'RekaCustom',
      field: 'x',
      trigger: 'pick',
      props: { style: { width: 50 } },
    })).toMatchObject({
      valueProp: 'value',
      trigger: 'pick',
      blurTrigger: 'leave',
      props: { style: { color: 'red', width: 50 } },
    })
    const form = useForm({
      fields: [{ id: 'name', field: 'name', component: RekaSelect, readonly: true }],
      initialValues: { name: 'A' },
    })
    const wrapper = mount(ConfigForm as Component, { props: { form, runtime: { plugins: [plugin] } } })
    expect(wrapper.text()).toBe('custom-A')
    expect(REKA_UI_FIELD_BINDINGS).not.toHaveProperty('RekaCustom')
    expect(plugin.readonlyAdapters?.RekaSelect).not.toBe(REKA_UI_READONLY_ADAPTERS.RekaSelect)
    form.dispose()
  })
})

describe('read-only projections', () => {
  it('resolves choice labels, false, mixed, numeric zero and arrays without exposing a masked PIN', () => {
    const entries: [string, unknown, string, Record<string, unknown>?][] = [
      ['RekaCheckbox', 'indeterminate', '部分选中'],
      ['RekaCheckbox', 'indeterminate', 'Some', { indeterminateLabel: 'Some' }],
      ['RekaCheckbox', false, '否'],
      ['RekaSwitch', true, '是'],
      ['RekaSwitch', true, 'On', { trueLabel: 'On' }],
      ['RekaSwitch', false, 'Off', { falseLabel: 'Off' }],
      ['RekaSwitch', null, ''],
      ['RekaRadioGroup', 0, 'Zero', { options }],
      ['RekaSelect', ['alpha', 'unknown', 0], 'Alpha、unknown、Zero', { options }],
      ['RekaCombobox', 'beta', 'Beta', { options }],
      ['RekaSlider', [0, 50], '0 – 50'],
      ['RekaNumberField', 0, '0'],
      ['RekaTagsInput', ['red', 'blue'], 'red、blue'],
      ['RekaPinInput', ['0', '3'], '03'],
      ['RekaPinInput', ['7', '8'], '••', { mask: true }],
    ]
    const wrapper = mount(defineComponent({
      setup() {
        const form = useForm({
          initialValues: Object.fromEntries(entries.map(([, value], index) => [String(index), value])),
          readonly: () => true,
          fields: entries.map(([component, , , props], index) => ({ component, id: String(index), field: String(index), props })),
        })
        return () => h(ConfigForm as Component, { form, runtime })
      },
    }))
    expect(wrapper.findAll('[data-config-form-readonly]').map(node => node.text())).toEqual(entries.map(entry => entry[2]))
    expect(wrapper.findAll('button,input')).toHaveLength(0)
  })

  it('shares inherited state between row controls, ARIA, validation and submitted values', async () => {
    const locked = ref(true)
    const view = ref(false)
    const hidden = ref(false)
    const validate = vi.fn()
    const save = vi.fn()
    const form = useForm({
      fields: [{
        id: 'items',
        component: 'section',
        valueScope: { kind: 'array', field: 'items', itemKey: 'id' },
        slots: { default: [{
          id: 'check',
          field: 'check',
          component: 'RekaCheckbox',
          required: true,
          help: 'A clue',
          validator: validate,
          props: { disabledReason: 'Unlock the group to continue' },
        }] },
      }],
      initialValues: { items: [{ id: 'row', check: false }] },
      reactionProjection: () => ({
        states: { items: { disabled: locked.value, readonly: view.value, visible: !hidden.value } },
      }),
    })
    const wrapper = mount(ConfigForm as Component, { props: { form, runtime } })
    const checkbox = () => wrapper.get('[role="checkbox"]')
    expect(checkbox().attributes('disabled')).toBeDefined()
    expect(checkbox().element.closest('[title]')?.getAttribute('title')).toBe('Unlock the group to continue')
    expect(checkbox().attributes('aria-required')).toBe('true')
    expect(checkbox().attributes('aria-describedby')).toContain('help')
    await checkbox().trigger('click')
    expect(form.getValues().items[0]?.check).toBe(false)
    await form.handleSubmit(save)()
    expect(save).toHaveBeenLastCalledWith({ items: [{ id: 'row' }] })
    expect(validate).not.toHaveBeenCalled()
    locked.value = false
    await nextTick()
    await checkbox().trigger('click')
    expect(form.getValues().items[0]?.check).toBe(true)
    const key = form.listFieldInstances('check')[0]!.instanceKey
    form.setErrors({ [key]: ['Invalid choice'] })
    await nextTick()
    expect(checkbox().attributes('aria-invalid')).toBe('true')
    expect(checkbox().attributes('aria-describedby')).toContain('error')
    view.value = true
    await nextTick()
    expect(wrapper.get('[aria-readonly]').text()).toBe('是')
    expect(wrapper.find('[role="checkbox"]').exists()).toBe(false)
    await form.handleSubmit(save)()
    expect(save).toHaveBeenLastCalledWith({ items: [{ id: 'row', check: true }] })
    expect(validate).not.toHaveBeenCalled()
    hidden.value = true
    await nextTick()
    expect(wrapper.find('[data-config-form-item]').exists()).toBe(false)
    await form.handleSubmit(save)()
    expect(save).toHaveBeenLastCalledWith({ items: [{ id: 'row' }] })
    form.dispose()
  })
})

describe.each(['RekaCheckbox', 'RekaSwitch'])('%s presence validation', (component) => {
  it.each([true, false])('preserves boolean values on native submit (named %s)', async (named) => {
    const save = vi.fn()
    const form = useForm<{ accepted: boolean | null }>({
      initialValues: { accepted: false },
      fields: [{ id: 'accepted', field: 'accepted', component, required: true, props: { name: named ? 'accepted' : undefined } }],
      onSubmit: save,
    })
    const wrapper = mount(ConfigForm as Component, {
      attachTo: document.body,
      props: { form, runtime },
      slots: { default: () => h('button', { type: 'submit' }, 'Save') },
    })
    const native = wrapper.get('form').element
    const button = wrapper.get<HTMLButtonElement>('button[type=submit]').element
    try {
      await nextTick()
      expect(native.noValidate).toBe(false)
      expect(wrapper.get('[aria-checked]').attributes('aria-required')).toBe('true')
      expect(await form.validate()).toBe(true)
      expect(await form.handleSubmit()()).toBe(true)
      expect(save).toHaveBeenCalledExactlyOnceWith({ accepted: false })
      save.mockClear()
      button.click()
      await flushPromises()
      expect(native.checkValidity()).toBe(true)
      expect(save).toHaveBeenCalledExactlyOnceWith({ accepted: false })
      form.setValue('accepted', null)
      await nextTick()
      button.click()
      await flushPromises()
      expect(form.errors.value.accepted).toEqual(['必填'])
      expect(save).toHaveBeenCalledOnce()
      form.setValue('accepted', true)
      await nextTick()
      button.click()
      await flushPromises()
      expect(save).toHaveBeenCalledTimes(2)
      expect(save).toHaveBeenLastCalledWith({ accepted: true })
    }
    finally {
      wrapper.unmount()
      form.dispose()
    }
  })
})

it('honors explicit consent validation without disabling unrelated native constraints', async () => {
  const save = vi.fn()
  const form = useForm({
    initialValues: { consent: false },
    fields: [{
      id: 'consent',
      field: 'consent',
      component: 'RekaCheckbox',
      props: { name: 'consent' },
      required: true,
      validator: value => value === true ? undefined : '请同意条款',
    }],
    onSubmit: save,
  })
  const wrapper = mount(ConfigForm as Component, {
    attachTo: document.body,
    props: { form, runtime },
    slots: { default: () => [h('input', { required: true }), h('button', { type: 'submit' }, 'Save')] },
  })
  try {
    const native = wrapper.get('form').element
    const button = wrapper.get<HTMLButtonElement>('button[type=submit]').element
    await nextTick()
    expect(native.checkValidity()).toBe(false)
    await wrapper.get('input[required]').setValue('ok')
    expect(native.checkValidity()).toBe(true)
    button.click()
    await flushPromises()
    expect(form.errors.value.consent).toEqual(['请同意条款'])
    expect(save).not.toHaveBeenCalled()
    await wrapper.get('[role=checkbox]').trigger('click')
    button.click()
    await flushPromises()
    expect(save).toHaveBeenCalledExactlyOnceWith({ consent: true })
  }
  finally {
    wrapper.unmount()
    form.dispose()
  }
})

it.each([RekaCheckbox, RekaSwitch, RekaRadioGroup, RekaSelect, RekaCombobox, RekaNumberField, RekaPinInput, RekaTagsInput])(
  'keeps explicit native constraints separate from Headless required for $name',
  async (control) => {
    const native = ref(false)
    const wrapper = mount(defineComponent({
      setup: () => () => h('form', h(control as Component, {
        'aria-required': true,
        'name': 'entry',
        'required': native.value,
      })),
    }), { attachTo: document.body })
    await flushPromises()
    // Reka omits an empty tags array from FormData until a native constraint is requested.
    expect(wrapper.find('[name="entry"][required]').exists()).toBe(false)
    native.value = true
    await flushPromises()
    expect(wrapper.find('[name="entry"][required]').exists()).toBe(true)
  },
)
