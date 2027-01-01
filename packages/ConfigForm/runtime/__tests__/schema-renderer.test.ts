import type { ConfigFormReactionProjection } from '@moluoxixi/config-form-headless'
import type { ConfigFormRendererExpose } from '../index'
import { useForm } from '@moluoxixi/config-form-headless'
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, shallowRef } from 'vue'
import { ConfigForm, ConfigFormRenderer } from '../index'
import { createFormRuntime, projectRuntimeFields } from '../src/plugins'

const Input = defineComponent({
  props: { value: String },
  emits: ['change'],
  setup: (props, { emit }) => () => h('input', {
    value: props.value,
    onInput: (event: Event) => emit('change', (event.target as HTMLInputElement).value),
  }),
})

describe('schema preprocessing through the shared renderer', () => {
  it('runs plugin binding, defaults, nested fields and readonly adapters through one controller', async () => {
    const values = shallowRef<Record<string, unknown>>({})
    const readonly = shallowRef(false)
    const onSubmit = vi.fn()
    const wrapper = mount(ConfigForm, { props: { onSubmit, form: useForm({
      values,
      fields: [{ id: 'section', component: 'section', slots: { default: [
        { id: 'name', field: 'name', component: 'BusinessInput', defaultValue: 'Ada', readonly: () => readonly.value },
      ] } }],
    }), runtime: { plugins: [{
      name: 'business',
      components: { BusinessInput: { component: Input, valueProp: 'value', trigger: 'change' } },
      readonlyAdapters: { BusinessInput: ({ value }) => h('strong', String(value)) },
    }] } } })
    const renderer = wrapper.vm as unknown as ConfigFormRendererExpose
    expect(values.value.name).toBe('Ada')
    await wrapper.get('input').setValue('Grace')
    expect(values.value.name).toBe('Grace')
    readonly.value = true
    await wrapper.vm.$nextTick()
    expect(wrapper.find('input').exists()).toBe(false)
    expect(wrapper.get('strong').text()).toBe('Grace')
    expect(await renderer.submit()).toBe(true)
    expect(onSubmit.mock.calls.at(-1)).toEqual([{ name: 'Grace' }])
  })

  it('preserves option slots for readonly adapters and preprocesses plugin-created slots once', () => {
    const transform = vi.fn((node) => {
      if (node.id !== 'section')
        return node
      expect(node.slots.default).toHaveLength(1)
      return { ...node, slots: { ...node.slots, footer: { id: 'footer', component: 'small', props: { innerHTML: 'Footer' } } } }
    })
    const Section = defineComponent({
      setup: (_, { slots }) => () => h('section', [slots.default?.(), slots.footer?.()]),
    })
    const wrapper = mount(ConfigForm, { props: {
      form: useForm({
        values: shallowRef<Record<string, unknown>>({ role: 'admin' }),
        fields: [{ id: 'section', component: Section, slots: { default: [
          { id: 'role', field: 'role', component: 'Select', readonly: true, slots: { default: [
            { id: 'admin', component: 'option', props: { label: 'Administrator', value: 'admin' } },
          ] } },
        ] } }],
      }),
      runtime: { plugins: [{
        name: 'options',
        components: { Select: Input },
        transformField: transform,
        readonlyAdapters: { Select: ({ node, value }) => {
          const options = node.slots?.default
          const option = Array.isArray(options) && options.find(item => typeof item !== 'function' && item.props?.value === value)
          return h('strong', option && typeof option !== 'function' ? String(option.props?.label) : String(value))
        } },
      }] },
    } })
    expect(wrapper.get('strong').text()).toBe('Administrator')
    expect(wrapper.get('small').text()).toBe('Footer')
    expect(transform.mock.calls.map(([node]) => node.id)).toEqual(['section', 'role', 'admin', 'footer'])
    wrapper.unmount()
  })

  it.each(['disabled', 'readonly', 'visible'] as const)('uses host %s state for validation and submission', async (state) => {
    const values = shallowRef<Record<string, unknown>>({ name: '' })
    const projection = shallowRef<ConfigFormReactionProjection>()
    const onSubmit = vi.fn()
    const wrapper = mount(ConfigFormRenderer, { props: { onSubmit, form: useForm({ reactionProjection: () => projection.value, values, fields: [{ id: 'name', field: 'name', component: Input, required: true }] }) } })
    const renderer = wrapper.vm as unknown as ConfigFormRendererExpose
    expect(await renderer.form.validate()).toBe(false)
    projection.value = {
      values: values.value,
      props: {},
      validate: [],
      states: { name: { [state]: state !== 'visible' } },
    }
    await nextTick()
    expect(renderer.form.errors.value).toEqual({})
    expect(await renderer.submit()).toBe(true)
    expect(onSubmit.mock.calls.at(-1)).toEqual([state === 'readonly' ? { name: '' } : {}])
    wrapper.unmount()
  })

  it('invalidates pending validation on host state changes and owner disposal', async () => {
    const pending: Array<(value: string) => void> = []
    const readonly = shallowRef(false)
    const wrapper = mount(ConfigFormRenderer, { props: {
      form: useForm({ readonly: () => readonly.value, values: shallowRef<Record<string, unknown>>({ name: 'Ada' }), fields: [{ id: 'name', field: 'name', component: Input, validator: () => new Promise<string>(resolve => pending.push(resolve)) }] }),
    } })
    const renderer = wrapper.vm as unknown as ConfigFormRendererExpose
    const first = renderer.form.validate()
    await flushPromises()
    readonly.value = true
    pending[0]!('Old state')
    expect(await first).toBe(false)
    expect(renderer.form.errors.value).toEqual({})
    readonly.value = false
    const second = renderer.form.validate()
    await flushPromises()
    wrapper.unmount()
    renderer.form.dispose()
    pending[1]!('Old lifetime')
    expect(await second).toBe(false)
    expect(renderer.form.errors.value).toEqual({})
  })
})

it('applies plugin business rules once at the field source, independent of the view lifetime', async () => {
  const defaults = vi.fn(() => ({ defaultValue: 'Ada', required: true }))
  const runtime = createFormRuntime({ plugins: [{ name: 'profile', getDefaultField: defaults }] })
  const fields = projectRuntimeFields<Record<string, unknown>>([{ id: 'name', field: 'name', component: 'input', valueProp: 'value' }], runtime)
  const form = useForm<Record<string, unknown>>({ initialValues: {}, fields })
  expect(form.values.value.name).toBe('Ada')
  const wrapper = mount(ConfigFormRenderer, { props: { form } })
  expect(wrapper.get('input').attributes('aria-required')).toBe('true')
  wrapper.unmount()
  form.setValue('name', '')
  expect(await form.validate()).toBe(false)
  expect(defaults).toHaveBeenCalledOnce()
  form.dispose()
})
