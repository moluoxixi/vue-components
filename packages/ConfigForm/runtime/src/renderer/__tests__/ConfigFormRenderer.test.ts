import type { ConfigFormComponentSlotContext, ConfigFormField } from '@moluoxixi/config-form-headless'
import type { Component } from 'vue'
import type {
  ConfigFormRendererExpose,
  ConfigFormRendererField,
  ConfigFormRuntimeEditorBridge,
} from '../types'
import { defineField, defineFields, useForm } from '@moluoxixi/config-form-headless'
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref, shallowRef } from 'vue'
import ConfigFormRendererSource from '../index.vue'

const ConfigFormRenderer = ConfigFormRendererSource as Component

interface TestValues {
  enabled: boolean
  name: string
  notes?: string
  status: string
  summary?: string
}

const InputStub = defineComponent({
  name: 'RendererInputStub',
  inheritAttrs: false,
  props: {
    modelValue: { type: String, default: '' },
  },
  emits: ['blur', 'update:modelValue'],
  setup(props, { attrs, emit }) {
    return () => h('input', {
      ...attrs,
      'data-testid': 'renderer-input',
      'onBlur': () => emit('blur'),
      'onInput': (event: Event) => emit('update:modelValue', (event.target as HTMLInputElement).value),
      'value': props.modelValue,
    })
  },
})

const CheckedStub = defineComponent({
  name: 'RendererCheckedStub',
  props: {
    checked: Boolean,
  },
  emits: ['change'],
  setup(props, { emit }) {
    return () => h('button', {
      'data-testid': 'renderer-checked',
      'onClick': () => emit('change', !props.checked),
      'type': 'button',
    }, String(props.checked))
  },
})

const IdentityStub = defineComponent({
  name: 'RendererIdentityStub',
  props: {
    modelValue: { type: String, default: '' },
  },
  setup(props) {
    const createdFor = props.modelValue
    return () => h('span', {
      'data-created-for': createdFor,
      'data-current-value': props.modelValue,
      'data-testid': 'identity-control',
    })
  },
})

const SlotHost = defineComponent({
  name: 'RendererSlotHost',
  setup: (_props, { slots }) => () => h('section', { 'data-testid': 'slot-host' }, slots.default?.({ source: 'host' })),
})

const SlotLeaf = defineComponent({
  name: 'RendererSlotLeaf',
  props: { text: { type: String, default: '' } },
  setup: props => () => h('span', { 'data-testid': 'slot-leaf' }, props.text),
})

describe('config form renderer', () => {
  it('commits consecutive synchronous writes to the host model and observes external overrides', async () => {
    const values = shallowRef({ name: 'Ada', status: 'draft' })
    const wrapper = mount(ConfigFormRenderer, { props: {
      form: useForm({
        values,
        fields: [
          { id: 'name', field: 'name', component: InputStub },
          { id: 'status', field: 'status', component: InputStub },
        ],
      }),
    } })
    const renderer = wrapper.vm as unknown as ConfigFormRendererExpose<typeof values.value>
    renderer.form.setValue('name', 'Grace')
    renderer.form.setValue('status', 'ready')
    expect(values.value).toEqual({ name: 'Grace', status: 'ready' })
    expect(renderer.form.meta.value.dirty).toBe(true)
    renderer.form.setErrors({ name: ['old error'] })
    values.value = { name: 'External', status: 'override' }
    expect(renderer.form.errors.value).toEqual({})
    expect(renderer.form.getValues()).toEqual(values.value)
    await nextTick()
    expect(wrapper.get('input').element.value).toBe('External')
  })

  it('synchronizes controlled model replacements without recursive update feedback', async () => {
    const model = ref<TestValues>({ enabled: false, name: 'Ada', status: 'draft' })
    const handleUpdate = vi.fn((values: TestValues) => {
      model.value = values
    })
    const Host = defineComponent({
      setup() {
        const form = useForm({ values: model, fields: [defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-1', component: InputStub, field: 'name' })] })
        return () => h(ConfigFormRenderer, {
          form,
          onChange: handleUpdate,
        })
      },
    })
    const wrapper = mount(Host)

    model.value = { ...model.value, name: 'Updated preview' }
    await flushPromises()

    expect((wrapper.get('[data-testid="renderer-input"]').element as HTMLInputElement).value).toBe('Updated preview')
    expect(handleUpdate).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="renderer-input"]').setValue('User edit')
    await flushPromises()

    expect(model.value.name).toBe('User edit')
    expect(handleUpdate).toHaveBeenCalledTimes(1)
  })

  it('exposes stable node metadata and editor registration hooks', () => {
    const editor: ConfigFormRuntimeEditorBridge<TestValues> = {
      registerNode: vi.fn(),
    }
    const fields = [{
      id: 'section-node',
      component: SlotHost,
      slots: {
        default: {
          id: 'name-node',
          component: InputStub,
          field: 'name',
        },
      },
    }]
    const wrapper = mount(ConfigFormRenderer, {
      props: {
        editor,
        mode: 'design',
        form: useForm({ initialValues: { enabled: false, name: 'Ada', status: 'draft' }, fields }),
        namespace: 'surface-form',
      },
    })

    const section = wrapper.get('[data-config-node-id="section-node"]')
    const field = wrapper.get('[data-config-node-id="name-node"]')
    expect(section.attributes()).toMatchObject({
      'data-config-node-kind': 'component',
      'data-config-path': 'fields.0',
    })
    expect(field.attributes()).toMatchObject({
      'data-config-node-kind': 'field',
      'data-config-path': 'fields.0.slots.default',
      'data-config-slot': 'default',
    })
    expect(editor.registerNode).toHaveBeenCalledTimes(2)
    expect(editor.registerNode).toHaveBeenCalledWith(
      expect.objectContaining({ nodeId: 'name-node', path: 'fields.0.slots.default', slot: 'default' }),
      expect.any(HTMLElement),
    )
  })

  it('design mode blocks control events without delegating business events to the editor bridge', async () => {
    const editor: ConfigFormRuntimeEditorBridge<TestValues> = {}
    const onChange = vi.fn()
    const wrapper = mount(ConfigFormRenderer, {
      props: { onChange, editor, mode: 'design', form: useForm({ initialValues: { enabled: false, name: 'Ada', status: 'draft' }, fields: [defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-2', component: InputStub, field: 'name' })] }) },
    })

    await wrapper.get('[data-testid="renderer-input"]').setValue('Grace')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('同步写回受控模型，并统一处理 Grid、attrs、校验和 expose', async () => {
    const initial: TestValues = { enabled: false, name: 'Ada', status: 'draft' }
    const fields = [defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-3', cellAttrs: { 'data-node-cell': 'name' }, component: InputStub, field: 'name', fieldAttrs: { 'data-field-shell': 'name' }, label: 'Name', required: true, requiredMessage: 'Name is required', span: 6 })]
    const onChange = vi.fn()
    const wrapper = mount(ConfigFormRenderer, {
      attrs: {
        'class': 'consumer-form',
        'data-consumer': 'true',
        'id': 'profile-form',
      },
      props: { onChange, cellAttrs: { 'data-cell': 'default' }, columns: 12, formAttrs: { autocomplete: 'off', id: 'form-attrs-id' }, gap: '8px', form: useForm({ initialValues: initial, fields }), namespace: 'test-form', layoutAttrs: { 'data-layout': 'root' } },
    })
    const renderer = wrapper.vm as unknown as ConfigFormRendererExpose<TestValues>

    expect(wrapper.get('form').attributes()).toMatchObject({
      'autocomplete': 'off',
      'data-consumer': 'true',
      'id': 'form-attrs-id',
    })
    expect(wrapper.get('form').classes()).toEqual(expect.arrayContaining(['test-form', 'consumer-form']))
    expect(wrapper.get('.test-form__row').attributes('data-layout')).toBe('root')
    expect(wrapper.get('.test-form__row').attributes('style')).toContain('--mx-config-form-columns-desktop: 12')
    expect(wrapper.get('.test-form__row').attributes('style')).toContain('grid-template-columns: repeat(var(--mx-config-form-active-columns), minmax(0, 1fr))')
    expect(wrapper.get('.test-form__row').attributes('style')).toContain('gap: 8px')
    expect(wrapper.get('.test-form__cell').attributes()).toMatchObject({
      'data-cell': 'default',
      'data-node-cell': 'name',
    })
    expect(wrapper.get('.test-form__cell').attributes('style')).toContain('--mx-config-form-span-desktop: 6')
    expect(wrapper.get('.test-form__cell').attributes('style')).toContain('grid-column: span var(--mx-config-form-active-span) / span var(--mx-config-form-active-span)')
    expect(wrapper.get('[data-field="name"]').attributes('data-field-shell')).toBe('name')

    renderer.form.setValue('name', '')
    expect(renderer.form.getValue('name')).toBe('')
    expect(renderer.form.getValues()).toEqual({ ...initial, name: '' })
    expect(onChange.mock.calls.at(-1)).toEqual([{ ...initial, name: '' }])
    expect(await renderer.form.validate()).toBe(false)
    expect(renderer.form.errors.value).toEqual({ name: ['Name is required'] })

    renderer.form.setValue('name', 'Grace')
    renderer.form.setValue('status', 'published')
    expect(renderer.form.getValues()).toEqual({ enabled: false, name: 'Grace', status: 'published' })
    renderer.form.resetForm()
    expect(renderer.form.getValues()).toEqual(initial)
  })

  it('emits matching desktop, tablet, and mobile grid variables', () => {
    const wrapper = mount(ConfigFormRenderer, {
      props: {
        columns: 24,
        fieldSpan: 24,
        form: useForm({ initialValues: { enabled: false, name: 'Ada', status: 'draft' }, fields: [defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-4', component: InputStub, field: 'name', span: 20 })] }),
        namespace: 'responsive-form',
        responsive: {
          tablet: { columns: 12, fieldSpan: 6, labelWidth: 96 },
          mobile: { columns: 4, fieldSpan: 4, labelWidth: 72 },
        },
      },
    })

    const rowStyle = wrapper.get('.responsive-form__row').attributes('style')
    expect(rowStyle).toContain('--mx-config-form-columns-desktop: 24')
    expect(rowStyle).toContain('--mx-config-form-columns-tablet: 12')
    expect(rowStyle).toContain('--mx-config-form-columns-mobile: 4')
    expect(rowStyle).toContain('--mx-config-form-label-width-desktop: max-content')
    expect(rowStyle).toContain('--mx-config-form-label-width-tablet: 96px')
    expect(rowStyle).toContain('--mx-config-form-label-width-mobile: 72px')

    const cellStyle = wrapper.get('.responsive-form__cell').attributes('style')
    expect(cellStyle).toContain('--mx-config-form-span-desktop: 20')
    expect(cellStyle).toContain('--mx-config-form-span-tablet: 12')
    expect(cellStyle).toContain('--mx-config-form-span-mobile: 4')
  })

  it('applies a reactive label width only to left-positioned labels', async () => {
    const wrapper = mount(ConfigFormRenderer, {
      props: {
        labelPosition: 'left',
        labelWidth: 120,
        form: useForm({ initialValues: { enabled: false, name: 'Ada', status: 'draft' }, fields: [defineField<TestValues>({ id: 'label-width-field', component: InputStub, field: 'name', label: 'Name' })] }),
        namespace: 'label-width-form',
      },
    })
    const fieldStyle = () => wrapper.get('.label-width-form__field').attributes('style')
    const rowStyle = () => wrapper.get('.label-width-form__row').attributes('style')

    expect(fieldStyle()).toContain('grid-template-columns: var(--mx-config-form-active-label-width, max-content) minmax(0, 1fr)')
    expect(rowStyle()).toContain('--mx-config-form-label-width-desktop: 120px')
    await wrapper.setProps({ labelWidth: 0 })
    expect(rowStyle()).toContain('--mx-config-form-label-width-desktop: 0px')
    await wrapper.setProps({ labelWidth: 180 })
    expect(rowStyle()).toContain('--mx-config-form-label-width-desktop: 180px')
    await wrapper.setProps({ labelWidth: '8rem' })
    expect(rowStyle()).toContain('--mx-config-form-label-width-desktop: 8rem')
    expect(rowStyle()).toContain('--mx-config-form-label-width-tablet: 8rem')
    await wrapper.setProps({ labelPosition: 'top' })
    expect(fieldStyle()).not.toContain('grid-template-columns')
  })

  it('pins the active presentation breakpoint for fixed Design and Preview artboards', () => {
    const wrapper = mount(ConfigFormRenderer, {
      props: {
        breakpoint: 'mobile',
        columns: 24,
        fieldSpan: 12,
        labelWidth: 120,
        form: useForm({ initialValues: { enabled: false, name: 'Ada', status: 'draft' }, fields: [defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-5', component: InputStub, field: 'name', span: 12 })] }),
        namespace: 'pinned-breakpoint-form',
        responsive: {
          mobile: { columns: 1, fieldSpan: 1, labelWidth: 72 },
        },
      },
    })

    expect(wrapper.get('.pinned-breakpoint-form__row').attributes('style')).toContain('--mx-config-form-active-columns: 1')
    expect(wrapper.get('.pinned-breakpoint-form__row').attributes('style')).toContain('--mx-config-form-active-label-width: 72px')
    expect(wrapper.get('.pinned-breakpoint-form__cell').attributes('style')).toContain('--mx-config-form-active-span: 1')
  })

  it('lays out a full-width root field before three 8-column fields', () => {
    const wrapper = mount(ConfigFormRenderer, {
      props: {
        columns: 24,
        fieldSpan: 8,
        form: useForm({
          initialValues: { enabled: false, name: 'Ada', status: 'draft' },
          fields: [
            defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-6', component: InputStub, field: 'name', span: 24 }),
            defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-7', component: InputStub, field: 'status', span: 8 }),
            defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-8', component: InputStub, field: 'summary', span: 8 }),
            defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-9', component: InputStub, field: 'notes', span: 8 }),
          ],
        }),
        namespace: 'root-span-form',
      },
    })

    expect(wrapper.findAll('.root-span-form__cell').map(cell => cell.attributes('style'))).toEqual([
      expect.stringContaining('--mx-config-form-span-desktop: 24'),
      expect.stringContaining('--mx-config-form-span-desktop: 8'),
      expect.stringContaining('--mx-config-form-span-desktop: 8'),
      expect.stringContaining('--mx-config-form-span-desktop: 8'),
    ])
  })

  it('clamps external layout values to the 24-column contract', () => {
    const wrapper = mount(ConfigFormRenderer, {
      props: {
        columns: 30,
        fieldSpan: 28,
        form: useForm({ initialValues: { enabled: false, name: 'Ada', status: 'draft' }, fields: [defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-10', component: InputStub, field: 'name' })] }),
        namespace: 'bounded-form',
      },
    })

    expect(wrapper.get('.bounded-form__row').attributes('style')).toContain('--mx-config-form-columns-desktop: 24')
    expect(wrapper.get('.bounded-form__cell').attributes('style')).toContain('--mx-config-form-span-desktop: 24')
  })

  it('支持 label 左右和上下布局，并保持真实 label/control 结构', async () => {
    const wrapper = mount(ConfigFormRenderer, {
      props: {
        labelPosition: 'left',
        form: useForm({ initialValues: { enabled: false, name: 'Ada', status: 'draft' }, fields: [defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-11', component: InputStub, field: 'name', label: 'Name' })] }),
        namespace: 'layout-form',
      },
    })

    const field = wrapper.get('[data-field="name"]')
    expect(field.classes()).toContain('layout-form__field--label-left')
    expect(field.attributes('data-label-position')).toBe('left')
    expect(field.attributes('style')).toContain('grid-template-columns: var(--mx-config-form-active-label-width, max-content) minmax(0, 1fr)')
    expect(field.get('.layout-form__label').text()).toBe('Name')
    expect(wrapper.find('[data-config-form-item]').exists()).toBe(true)
    expect(field.get('.layout-form__label').attributes('for')).toBe(field.get('[data-testid="renderer-input"]').attributes('id'))
    expect(field.get('.layout-form__control').attributes('style')).toContain('grid-column: 2')

    await wrapper.setProps({ labelPosition: 'top' })
    expect(field.classes()).toContain('layout-form__field--label-top')
    expect(field.attributes('data-label-position')).toBe('top')
    expect(field.attributes('style')).not.toContain('grid-template-columns')
    expect(field.get('.layout-form__control').attributes('style')).not.toContain('grid-column')
  })

  it('同时提供 change/blur 校验触发与 dirty/touched 状态', async () => {
    const initial: TestValues = { enabled: false, name: 'Ada', status: 'draft' }
    const values = shallowRef(initial)
    const onMetaChange = vi.fn()
    const wrapper = mount(ConfigFormRenderer, {
      props: { onMetaChange, form: useForm({ values, fields: [defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-12', component: InputStub, field: 'name', validateOn: ['change', 'blur'] })] }) },
      slots: {
        default: ({ meta }: { meta: { dirty: boolean, touched: boolean } }) => h('output', {
          'data-dirty': String(meta.dirty),
          'data-testid': 'form-meta',
          'data-touched': String(meta.touched),
        }),
      },
    })
    const renderer = wrapper.vm as unknown as ConfigFormRendererExpose<TestValues>
    const input = wrapper.get('[data-testid="renderer-input"]')

    expect(renderer.form.meta.value).toMatchObject({ dirty: false, touched: false })
    expect(wrapper.get('form').attributes()).toMatchObject({
      'data-dirty': 'false',
      'data-touched': 'false',
    })

    await input.setValue('Grace')
    expect(renderer.form.getFieldMeta('name')).toEqual({ dirty: true, touched: false })
    expect(onMetaChange.mock.calls.at(-1)![0]).toMatchObject({ dirty: true, touched: false })
    expect(wrapper.get('[data-field="name"]').attributes()).toMatchObject({
      'data-dirty': 'true',
      'data-touched': 'false',
    })

    await input.trigger('blur')
    expect(renderer.form.getFieldMeta('name')).toEqual({ dirty: true, touched: true })
    expect(wrapper.get('[data-testid="form-meta"]').attributes()).toMatchObject({
      'data-dirty': 'true',
      'data-touched': 'true',
    })

    renderer.form.setValue('name', 'Ada')
    renderer.form.setTouched(false)
    await nextTick()
    expect(renderer.form.meta.value).toMatchObject({ dirty: false, touched: false })

    values.value = { ...initial, name: 'External' }
    await nextTick()
    expect(renderer.form.meta.value).toMatchObject({ dirty: true, touched: false })
    expect(onMetaChange.mock.calls.at(-1)![0]).toMatchObject({ dirty: true, touched: false })

    renderer.form.setValue('name', 'Ada')
    await nextTick()
    expect(renderer.form.meta.value).toMatchObject({ dirty: false, touched: false })
    expect(wrapper.get('[data-testid="form-meta"]').attributes('data-dirty')).toBe('false')
    expect(onMetaChange.mock.calls.at(-1)![0]).toMatchObject({ dirty: false, touched: false })
  })

  it('同页实例生成唯一 control/error id，并建立完整 ARIA 关联', async () => {
    const fields = [defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-13', component: InputStub, field: 'name', label: 'Name', props: { 'aria-describedby': 'name-hint' }, required: true, requiredMessage: 'Required' })]
    const Host = defineComponent({
      setup() {
        const forms = [useForm({ fields, initialValues: { enabled: false, name: '', status: '' } }), useForm({ fields, initialValues: { enabled: false, name: '', status: '' } })]
        return () => h('div', forms.map(form => h(ConfigFormRenderer, { form })))
      },
    })
    const wrapper = mount(Host)

    for (const form of wrapper.findAll('form'))
      await form.trigger('submit')
    await flushPromises()

    const controls = wrapper.findAll('[data-testid="renderer-input"]')
    const errors = wrapper.findAll('.mx-config-form__error')
    expect(controls).toHaveLength(2)
    expect(errors).toHaveLength(2)
    expect(new Set(controls.map(control => control.attributes('id'))).size).toBe(2)
    expect(new Set(errors.map(error => error.attributes('id'))).size).toBe(2)
    controls.forEach((control, index) => {
      expect(control.attributes('aria-required')).toBe('true')
      expect(control.attributes('aria-invalid')).toBe('true')
      expect(control.attributes('aria-describedby')?.split(' ')).toEqual(['name-hint', errors[index].attributes('id')])
    })
  })

  it('无 label 字段仍生成字段壳、错误 DOM 和 ARIA 关联', async () => {
    const wrapper = mount(ConfigFormRenderer, {
      props: {
        form: useForm({ initialValues: { enabled: false, name: '', status: '' }, fields: [defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-14', component: InputStub, field: 'name', required: true, requiredMessage: 'Required without label' })] }),
      },
    })
    const renderer = wrapper.vm as unknown as ConfigFormRendererExpose<TestValues>

    expect(await renderer.form.validate()).toBe(false)
    await nextTick()
    const field = wrapper.get('[data-field="name"]')
    const control = field.get('[data-testid="renderer-input"]')
    const error = field.get('.mx-config-form__error')
    expect(error.text()).toBe('Required without label')
    expect(control.attributes('aria-describedby')).toBe(error.attributes('id'))
  })

  it('宿主替换 values 时清理旧错误并拒绝提交旧校验对应的新模型', async () => {
    const values = shallowRef<TestValues>({ enabled: false, name: '', status: 'draft' })
    let releaseValidation!: () => void
    const fields = [defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-15', component: InputStub, field: 'name', label: 'Name', required: true, requiredMessage: 'Required', validator: async () => {
      await new Promise<void>((resolve) => {
        releaseValidation = resolve
      })
    } })]
    const onErrorsChange = vi.fn()
    const onSubmit = vi.fn()
    const wrapper = mount(ConfigFormRenderer, {
      props: { onErrorsChange, onSubmit, form: useForm({ values, fields }) },
    })
    const renderer = wrapper.vm as unknown as ConfigFormRendererExpose<TestValues>

    expect(await renderer.form.validate()).toBe(false)
    await nextTick()
    expect(renderer.form.errors.value).toEqual({ name: ['Required'] })
    renderer.form.setErrors({ name: ['Restored'] })
    await nextTick()
    expect(renderer.form.errors.value).toEqual({ name: ['Restored'] })
    expect(onErrorsChange.mock.calls.at(-1)).toEqual([{ name: ['Restored'] }])

    values.value = { enabled: false, name: 'Grace', status: 'published' }
    await nextTick()
    expect(renderer.form.errors.value).toEqual({})

    const pending = renderer.submit()
    values.value = { enabled: false, name: 'Lin', status: 'archived' }
    await nextTick()
    releaseValidation()

    await expect(pending).resolves.toBe(false)
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('inline 使用原生 Flex 且不消费 span/cellAttrs，并递归渲染配置化 slot', () => {
    const { defineField: field } = defineFields<TestValues>()
    const fields = [
      field({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-16', cellAttrs: { 'data-ignored-cell': 'true' }, component: InputStub, field: 'name', label: 'Name', span: 3 }),
      field({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-17', component: SlotHost, slots: {
        default: field({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-18', component: SlotLeaf, props: { text: 'Nested content' } }),
      } }),
    ]
    const wrapper = mount(ConfigFormRenderer, {
      props: {
        inline: true,
        form: useForm({ initialValues: { enabled: false, name: 'Ada', status: 'draft' }, fields }),
        namespace: 'inline-form',
        layoutAttrs: { 'data-layout': 'inline' },
      },
    })

    expect(wrapper.get('.inline-form__row').classes()).toContain('inline-form__row--inline')
    expect(wrapper.get('.inline-form__row').attributes('style')).toContain('display: flex')
    expect(wrapper.find('.inline-form__cell').exists()).toBe(false)
    expect(wrapper.find('[data-ignored-cell]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="slot-host"]').text()).toBe('Nested content')
  })

  it('字段重排时按字段 key 保留组件实例，不按数组位置串状态', async () => {
    const nameField = defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-19', component: IdentityStub, field: 'name' })
    const statusField = defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-20', component: IdentityStub, field: 'status' })
    const fields = shallowRef<ConfigFormField<TestValues>[]>([nameField, statusField])
    const wrapper = mount(ConfigFormRenderer, {
      props: {
        form: useForm({ initialValues: { enabled: false, name: 'Ada', status: 'draft' }, fields: () => fields.value }),
      },
    })

    fields.value = [statusField, nameField]
    await nextTick()
    const controls = wrapper.findAll('[data-testid="identity-control"]')
    expect(controls.map(control => control.attributes('data-created-for'))).toEqual(['draft', 'Ada'])
    expect(controls.map(control => control.attributes('data-current-value'))).toEqual(['draft', 'Ada'])
  })

  it('通过 binding resolver 适配组件事件，并优先使用字段 readonlyRender', async () => {
    const fields = [
      defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-21', component: CheckedStub, field: 'enabled', label: 'Enabled' }),
      defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-22', component: 'RegistryInput', extensions: { 'test.source': 'readonly' }, field: 'status', label: 'Status', readonly: true, readonlyRender: ({ componentProps, field, model, value }) => h('strong', {
        'data-extension': field.extensions?.['test.source'],
        'data-model-name': model.name,
        'data-placeholder': componentProps.placeholder,
        'data-testid': 'readonly-value',
      }, `Status: ${value}`), props: { placeholder: 'Status placeholder' } }),
    ]
    const onFieldChange = vi.fn()
    const onChange = vi.fn()
    const wrapper = mount(ConfigFormRenderer, {
      props: { onFieldChange, onChange, components: {
        RegistryInput: {
          component: InputStub,
          props: { placeholder: 'Registry placeholder' },
        },
      }, form: useForm({
        initialValues: { enabled: false, name: 'Ada', status: 'active' },
        fields,
        reactionProjection: () => ({
          props: { status: { placeholder: 'Reaction placeholder' } },
          states: {},
          validate: [],
          values: { enabled: false, name: 'Ada', status: 'active' },
        }),
      }), resolveBinding: (field: ConfigFormRendererField<TestValues>) => field.field === 'enabled'
        ? { trigger: 'change', valueProp: 'checked' }
        : undefined },
    })

    expect(wrapper.get('[data-testid="renderer-checked"]').text()).toBe('false')
    await wrapper.get('[data-testid="renderer-checked"]').trigger('click')
    expect(onFieldChange.mock.calls[0][0]).toMatchObject({ field: 'enabled', value: true })
    expect(onChange.mock.calls[0]).toEqual([{ enabled: true, name: 'Ada', status: 'active' }])
    expect(wrapper.findAll('[data-testid="renderer-input"]')).toHaveLength(0)
    expect(wrapper.get('[data-testid="readonly-value"]').attributes()).toMatchObject({
      'data-extension': 'readonly',
      'data-model-name': 'Ada',
      'data-placeholder': 'Reaction placeholder',
    })
    expect(wrapper.get('[data-testid="readonly-value"]').text()).toBe('Status: active')
  })

  it('resolves registered field and container keys with binding defaults and direct registrations', async () => {
    const registeredChange = vi.fn()
    const onFieldChange = vi.fn()
    const onChange = vi.fn()
    const wrapper = mount(ConfigFormRenderer, {
      props: { onFieldChange, onChange, components: {
        RegistryChecked: {
          component: CheckedStub,
          props: { onChange: [registeredChange] },
          trigger: 'change',
          valueProp: 'checked',
        },
        RegistryLeaf: {
          component: SlotLeaf,
          props: { text: 'Registry default' },
        },
        DirectLeaf: SlotLeaf,
      }, form: useForm({
        initialValues: { enabled: false, name: 'Ada', status: 'draft' },
        fields: [
          defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-23', component: 'RegistryChecked', extensions: { designer: { locked: true } }, field: 'enabled' }),
          { id: 'registry-leaf', component: 'RegistryLeaf', extensions: { designer: { source: 'palette' } }, props: { text: 'Field override' } },
          { id: 'direct-leaf', component: 'DirectLeaf', props: { text: 'Direct component' } },
        ],
      }) },
    })

    expect(wrapper.get('[data-testid="renderer-checked"]').text()).toBe('false')
    expect(wrapper.findAll('[data-testid="slot-leaf"]').map(node => node.text())).toEqual([
      'Field override',
      'Direct component',
    ])
    expect(wrapper.find('[extensions]').exists()).toBe(false)

    await wrapper.get('[data-testid="renderer-checked"]').trigger('click')
    expect(registeredChange).toHaveBeenCalledWith(true)
    expect(onFieldChange.mock.calls[0][0]).toMatchObject({ field: 'enabled', value: true })
    expect(onChange.mock.calls[0]).toEqual([{ enabled: true, name: 'Ada', status: 'draft' }])
  })

  it('exposes extensions to configured field and container slot contexts without forwarding them', () => {
    const wrapper = mount(ConfigFormRenderer, {
      props: {
        components: { RegistryHost: SlotHost },
        form: useForm({
          initialValues: { enabled: false, name: 'Ada', status: 'draft' },
          fields: [
            defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-24', component: 'RegistryHost', extensions: { source: 'field' }, field: 'status', slots: {
              default: ({ field }) => h('span', { 'data-testid': 'field-extension' }, String(field.extensions?.source)),
            } }),
            {
              id: 'registry-host',
              component: 'RegistryHost',
              extensions: { source: 'container' },
              slots: {
                default: ({ node }: ConfigFormComponentSlotContext<TestValues>) => h('span', { 'data-testid': 'container-extension' }, String(node.extensions?.source)),
              },
            },
          ],
        }),
      },
    })

    expect(wrapper.get('[data-testid="field-extension"]').text()).toBe('field')
    expect(wrapper.get('[data-testid="container-extension"]').text()).toBe('container')
    expect(wrapper.find('[extensions]').exists()).toBe(false)
  })

  it('applies chained reaction values, states and props without leaking declarations', async () => {
    const onChange = vi.fn()
    const wrapper = mount(ConfigFormRenderer, {
      props: { onChange, form: useForm({
        initialValues: { enabled: false, name: 'Ada', notes: 'Visible', status: 'draft' },
        fields: [
          defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-25', component: CheckedStub, field: 'enabled', reactions: [{
            id: 'enable-details',
            when: {
              kind: 'compare',
              operator: 'eq',
              left: { kind: 'field', field: 'enabled' },
              right: { kind: 'literal', value: true },
            },
            then: [
              { kind: 'setValue', target: 'summary', value: { kind: 'literal', value: 'derived' } },
              { kind: 'setState', target: 'name', state: { disabled: true, required: true } },
              { kind: 'setProps', target: 'name', props: { placeholder: { kind: 'literal', value: 'Reaction placeholder' } } },
              { kind: 'setState', target: 'notes', state: { visible: false } },
              { kind: 'setState', target: 'status', state: { readonly: true } },
            ],
            else: [
              { kind: 'clearValue', target: 'summary' },
              { kind: 'setState', target: 'name', state: { disabled: false, required: false } },
              { kind: 'setState', target: 'notes', state: { visible: true } },
              { kind: 'setState', target: 'status', state: { readonly: false } },
            ],
          }] }),
          defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-26', component: InputStub, field: 'name', props: { placeholder: 'Static placeholder' } }),
          defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-27', component: InputStub, field: 'notes' }),
          defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-28', component: InputStub, field: 'status' }),
        ],
      }), resolveBinding: (field: ConfigFormRendererField<TestValues>) => field.field === 'enabled'
        ? { trigger: 'change', valueProp: 'checked' }
        : undefined },
    })

    expect(wrapper.find('[reactions]').exists()).toBe(false)
    expect(wrapper.get('[data-field="name"] input').attributes('placeholder')).toBe('Static placeholder')
    expect(wrapper.get('[data-field="notes"]').isVisible()).toBe(true)

    await wrapper.get('[data-testid="renderer-checked"]').trigger('click')
    await nextTick()

    expect(onChange.mock.calls[0]).toEqual([{
      enabled: true,
      name: 'Ada',
      notes: 'Visible',
      status: 'draft',
      summary: 'derived',
    }])
    const name = wrapper.get('[data-field="name"]')
    expect(name.attributes('data-required')).toBe('true')
    expect(name.get('input').attributes()).toMatchObject({
      'aria-required': 'true',
      'disabled': '',
      'placeholder': 'Reaction placeholder',
    })
    expect(wrapper.find('[data-field="notes"]').exists()).toBe(false)
    expect(wrapper.find('[data-field="status"] input').exists()).toBe(false)
    expect(wrapper.get('[data-field="status"] .mx-config-form__readonly').text()).toBe('draft')
    expect(wrapper.find('[reactions]').exists()).toBe(false)
  })

  it('refreshes reactions when the configured field tree changes', async () => {
    const source = defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-29', component: CheckedStub, field: 'enabled' })
    const name = defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-30', component: InputStub, field: 'name' })
    const fields = shallowRef<ConfigFormField<TestValues>[]>([source, name])
    const onChange = vi.fn()
    const wrapper = mount(ConfigFormRenderer, {
      props: { onChange, form: useForm({ initialValues: { enabled: true, name: 'Ada', status: 'draft' }, fields: () => fields.value }), resolveBinding: (field: ConfigFormRendererField<TestValues>) => field.field === 'enabled'
        ? { trigger: 'change', valueProp: 'checked' }
        : undefined },
    })

    fields.value = [{
      ...source,
      reactions: [{
        id: 'dynamic-fields',
        when: { kind: 'literal', value: true },
        then: [
          { kind: 'setValue', target: 'summary', value: { kind: 'literal', value: 'dynamic' } },
          { kind: 'setProps', target: 'name', props: { placeholder: { kind: 'literal', value: 'Dynamic placeholder' } } },
        ],
      }],
    }, name]
    await nextTick()

    expect(onChange.mock.calls.at(-1)).toEqual([{
      enabled: true,
      name: 'Ada',
      status: 'draft',
      summary: 'dynamic',
    }])
    expect(wrapper.get('[data-field="name"] input').attributes('placeholder')).toBe('Dynamic placeholder')
  })

  it('动态进入 readonly 后不再展示编辑态旧错误', async () => {
    const wrapper = mount(ConfigFormRenderer, {
      props: {
        form: useForm({
          initialValues: { enabled: false, name: '', status: '' },
          fields: [
            defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-31', component: CheckedStub, field: 'enabled' }),
            defineField<TestValues>({ id: 'fixture-node-packages-ConfigForm-runtime-src-renderer-tests-ConfigFormRenderer-test-ts-32', component: InputStub, field: 'name', label: 'Name', readonly: values => values.enabled, required: true, requiredMessage: 'Required' }),
          ],
        }),
        resolveBinding: (field: ConfigFormRendererField<TestValues>) => field.field === 'enabled'
          ? { trigger: 'change', valueProp: 'checked' }
          : undefined,
      },
    })
    const renderer = wrapper.vm as unknown as ConfigFormRendererExpose<TestValues>

    expect(await renderer.form.validate()).toBe(false)
    await nextTick()
    expect(wrapper.text()).toContain('Required')

    await wrapper.get('[data-testid="renderer-checked"]').trigger('click')
    await nextTick()
    expect(wrapper.text()).not.toContain('Required')
    expect(wrapper.get('.mx-config-form__readonly').text()).toBe('')
  })
})
