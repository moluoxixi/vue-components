import type { ConfigFormReactionProjection } from '@moluoxixi/config-form-headless'
import type { Component } from 'vue'
import type { ConfigFormRuntimeNodeMetadata } from '../types'
import { defineField, useForm } from '@moluoxixi/config-form-headless'
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, shallowRef } from 'vue'
import { ConfigFormRenderer } from '../index'

interface SurfaceValues {
  name: string
}

const Input = defineComponent({
  name: 'ConfigFormRendererInput',
  inheritAttrs: false,
  props: {
    modelValue: { type: String, default: '' },
  },
  emits: ['blur', 'update:modelValue'],
  setup(props, { attrs, emit }) {
    return () => h('input', {
      ...attrs,
      'data-testid': 'surface-input',
      'onInput': (event: Event) => emit('update:modelValue', (event.target as HTMLInputElement).value),
      'value': props.modelValue,
    })
  },
})

const Host = defineComponent({
  name: 'ConfigFormRendererHost',
  setup: (_props, { slots }) => () => h('section', { 'data-testid': 'surface-host' }, slots.default?.()),
})

describe('configFormRenderer design and preview modes', () => {
  it('exposes stable node id, path, and slot metadata for nested real components', () => {
    const fields = [{
      id: 'section',
      component: Host,
      slots: {
        default: defineField<SurfaceValues>({ component: Input, field: 'name', id: 'name-node' }),
      },
    }]
    const wrapper = mount(ConfigFormRenderer as Component, {
      props: {
        form: useForm({ initialValues: { name: 'Ada' }, fields }),
      },
    })

    const sectionCell = wrapper.get('.mx-config-form__cell')
    expect(sectionCell.attributes()).toMatchObject({
      'data-config-node-id': 'section',
      'data-config-node-kind': 'component',
      'data-config-path': 'fields.0',
    })
    const nestedField = wrapper.get('[data-field="name"]')
    expect(nestedField.attributes()).toMatchObject({
      'data-config-node-id': 'name-node',
      'data-config-node-kind': 'field',
      'data-config-path': 'fields.0.slots.default',
      'data-config-slot': 'default',
    })
  })

  it('registers real node cells and cleans registrations when unmounted', () => {
    const cleanups = [vi.fn(), vi.fn()]
    const registerNode = vi.fn<(
      metadata: ConfigFormRuntimeNodeMetadata<SurfaceValues>,
      element: HTMLElement,
    ) => (() => void) | void>()
    registerNode.mockImplementation((metadata) => {
      expect(metadata.nodeId).toBeTruthy()
      return cleanups[registerNode.mock.calls.length - 1]
    })
    const wrapper = mount(ConfigFormRenderer as Component, {
      props: {
        editor: { registerNode },
        form: useForm({
          initialValues: { name: 'Ada' },
          fields: [
            defineField<SurfaceValues>({ component: Input, field: 'name', id: 'name-node' }),
          ],
        }),
      },
    })

    expect(registerNode).toHaveBeenCalledTimes(1)
    expect(registerNode.mock.calls[0]![0]).toMatchObject({
      nodeId: 'name-node',
      path: 'fields.0',
    })
    expect(registerNode.mock.calls[0]![1]).toBeInstanceOf(HTMLElement)

    wrapper.unmount()
    expect(cleanups[0]).toHaveBeenCalledTimes(1)
  })

  it.each(['field', 'component'])('keeps only current registrations when a %s reorder is undone', async (kind) => {
    const node = (id: string) => kind === 'field' ? { id, field: id, component: Input } : { id, component: Host }
    const first = node('first')
    const second = node('second')
    const fields = shallowRef([first, second])
    const active = new Map<ConfigFormRuntimeNodeMetadata, HTMLElement>()
    const wrapper = mount(ConfigFormRenderer as Component, {
      props: {
        form: useForm({ initialValues: {}, fields: () => fields.value }),
        mode: 'design',
        editor: {
          registerNode(metadata: ConfigFormRuntimeNodeMetadata, element: HTMLElement) {
            active.set(metadata, element)
            return () => active.delete(metadata)
          },
        },
      },
    })

    for (const order of [[second, first], [first, second], [second], [first]]) {
      fields.value = order
      await nextTick()
      expect(active.size).toBe(order.length)
      for (const [metadata, element] of active) {
        expect(element.dataset.configNodeId).toBe(metadata.nodeId)
        expect(element.dataset.configPath).toBe(metadata.path)
        expect(element).toBe(wrapper.get(`[data-config-node-id="${metadata.nodeId}"]`).element)
      }
    }
    wrapper.unmount()
    expect(active.size).toBe(0)
  })

  it('keeps a transparent component and its child registered on their shared root element', () => {
    const Transparent = defineComponent({
      inheritAttrs: false,
      setup: (_, { slots }) => () => slots.default?.()[0],
    })
    const active = new Map<string, HTMLElement>()
    const wrapper = mount(ConfigFormRenderer as Component, {
      props: {
        inline: true,
        mode: 'design',
        form: useForm({ initialValues: {}, fields: [{
          id: 'wrapper',
          component: Transparent,
          slots: { default: { id: 'content', component: 'button' } },
        }] }),
        editor: {
          registerNode(metadata: ConfigFormRuntimeNodeMetadata, element: HTMLElement) {
            active.set(metadata.nodeId, element)
            return () => active.delete(metadata.nodeId)
          },
        },
      },
    })
    const button = wrapper.get('button').element
    expect(active.get('wrapper')).toBe(button)
    expect(active.get('content')).toBe(button)
    wrapper.unmount()
    expect(active.size).toBe(0)
  })

  it('retires the previous owner of a reused cell without dropping other row instances', async () => {
    const template = (id: string) => ({
      id: 'rows',
      component: 'section',
      valueScope: { kind: 'array' as const, field: 'rows' },
      slots: { default: [{ id, component: 'button', props: { key: 'action' } }] },
    })
    const fields = shallowRef([template('old')])
    const active = new Set<ConfigFormRuntimeNodeMetadata>()
    const wrapper = mount(ConfigFormRenderer as Component, {
      props: {
        form: useForm({ initialValues: { rows: [{}, {}] }, fields: () => fields.value }),
        editor: {
          registerNode(metadata: ConfigFormRuntimeNodeMetadata) { active.add(metadata) },
          unregisterNode(metadata: ConfigFormRuntimeNodeMetadata) { active.delete(metadata) },
        },
      },
    })
    const actions = () => [...active].filter(node => node.scope?.length)
    const rows = actions().map(node => node.scope![0]!.rowId)
    expect(new Set(rows).size).toBe(2)
    fields.value = [template('next')]
    await nextTick()
    expect(actions().map(node => node.nodeId)).toEqual(['next', 'next'])
    expect(actions().map(node => node.scope![0]!.rowId)).toEqual(rows)
    wrapper.unmount()
    expect(active.size).toBe(0)
  })

  it('cleans old registrations before registering nodes with a replacement editor bridge', async () => {
    const firstCleanup = vi.fn()
    const secondCleanup = vi.fn()
    const firstRegister = vi.fn(() => firstCleanup)
    const secondRegister = vi.fn(() => secondCleanup)
    const wrapper = mount(ConfigFormRenderer as Component, {
      props: {
        editor: { registerNode: firstRegister },
        mode: 'design',
        form: useForm({ initialValues: { name: 'Ada' }, fields: [defineField<SurfaceValues>({ component: Input, field: 'name', id: 'name-node' })] }),
      },
    })

    expect(firstRegister).toHaveBeenCalledOnce()
    await wrapper.setProps({ editor: { registerNode: secondRegister } })
    expect(firstCleanup).toHaveBeenCalledOnce()
    expect(secondRegister).toHaveBeenCalledOnce()

    wrapper.unmount()
    expect(secondCleanup).toHaveBeenCalledOnce()
  })

  it('restores configured tabindex after mounted design mode transitions', async () => {
    const wrapper = mount(ConfigFormRenderer as Component, {
      props: {
        mode: 'preview',
        form: useForm({
          initialValues: { name: 'Ada' },
          fields: [defineField<SurfaceValues>({
            component: Input,
            field: 'name',
            id: 'name-node',
            props: { tabindex: 3 },
          })],
        }),
      },
    })
    const input = wrapper.get('[data-testid="surface-input"]')
    expect(input.attributes('tabindex')).toBe('3')

    await wrapper.setProps({ mode: 'design' })
    expect(input.attributes('tabindex')).toBe('-1')

    await wrapper.setProps({ mode: 'preview' })
    expect(input.attributes('tabindex')).toBe('3')
  })

  it('merges design attributes onto the real node cell without replacing runtime layout classes', () => {
    const wrapper = mount(ConfigFormRenderer as Component, {
      props: {
        editor: {
          getNodeAttrs: () => ({
            'aria-label': 'Select name',
            'class': 'editor-node',
            'data-config-node-id': 'spoofed-id',
          }),
        },
        mode: 'design',
        form: useForm({ initialValues: { name: 'Ada' }, fields: [defineField<SurfaceValues>({ component: Input, field: 'name', id: 'name-node' })] }),
      },
    })

    const cell = wrapper.get('[data-config-node-id="name-node"]')
    expect(cell.classes()).toEqual(expect.arrayContaining(['mx-config-form__cell', 'editor-node']))
    expect(cell.attributes('aria-label')).toBe('Select name')
    expect(cell.attributes('data-config-node-id')).toBe('name-node')
  })

  it('blocks control side effects directly in design mode', async () => {
    const wrapper = mount(ConfigFormRenderer as Component, {
      props: {
        mode: 'design',
        form: useForm({ initialValues: { name: 'Ada' }, fields: [defineField<SurfaceValues>({ component: Input, field: 'name', id: 'name-node' })] }),
      },
    })

    await wrapper.get('[data-testid="surface-input"]').setValue('Grace')
    expect(wrapper.emitted('change')).toBeUndefined()
  })

  it('merges an external reaction projection into real field props and states', async () => {
    const projection = shallowRef<ConfigFormReactionProjection>({
      values: { name: 'Ada' },
      props: { name: { placeholder: 'Generated by reaction' } },
      states: { name: { disabled: true, required: true } },
      validate: [],
    })
    const wrapper = mount(ConfigFormRenderer as Component, {
      props: {
        form: useForm({
          initialValues: { name: 'Ada' },
          fields: [defineField<SurfaceValues>({ component: Input, field: 'name', id: 'name-node' })],
          reactionProjection: () => projection.value,
        }),
      },
    })

    const input = wrapper.get('[data-testid="surface-input"]')
    expect(input.attributes()).toMatchObject({
      'aria-required': 'true',
      'disabled': '',
      'placeholder': 'Generated by reaction',
    })

    projection.value = {
      values: { name: 'Ada' },
      props: { name: { placeholder: 'Updated' } },
      states: { name: { disabled: false, required: false } },
      validate: [],
    }
    await nextTick()
    expect(input.attributes('placeholder')).toBe('Updated')
    expect(input.attributes('disabled')).toBeUndefined()
    expect(input.attributes('aria-required')).toBeUndefined()
  })

  it('applies projected visibility and properties to fields, elements and their parent layouts', async () => {
    const Action = defineComponent({
      props: { text: String },
      setup: props => () => h('button', { 'data-testid': 'projected-action' }, props.text),
    })
    const projection = shallowRef<ConfigFormReactionProjection>({ values: { name: 'Ada' }, props: {}, states: { section: { visible: false }, action: { visible: false } }, validate: [] })
    const wrapper = mount(ConfigFormRenderer as Component, { props: {
      form: useForm({
        initialValues: { name: 'Ada' },
        fields: [
          { id: 'section', component: Host, slots: { default: { id: 'name-node', field: 'name', component: Input } } },
          { id: 'action', component: Action, props: { text: 'Original' } },
        ],
        reactionProjection: () => projection.value,
      }),
    } })
    expect(wrapper.find('[data-testid="surface-host"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="projected-action"]').exists()).toBe(false)
    projection.value = {
      values: { name: 'Ada' },
      props: { action: { text: 'Projected' } },
      states: { 'section': { visible: true }, 'name-node': { visible: false }, 'action': { visible: true, disabled: true } },
      validate: [],
    }
    await nextTick()
    expect(wrapper.find('[data-testid="surface-host"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="surface-input"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="projected-action"]').text()).toBe('Projected')
    expect(wrapper.get('[data-testid="projected-action"]').attributes('disabled')).toBe('')
    projection.value = { values: { name: 'Ada' }, props: {}, states: {}, validate: [] }
    await nextTick()
    expect(wrapper.get<HTMLInputElement>('[data-testid="surface-input"]').element.value).toBe('Ada')
    expect(wrapper.get('[data-testid="projected-action"]').text()).toBe('Original')
    expect(wrapper.get('[data-testid="projected-action"]').attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })
})
