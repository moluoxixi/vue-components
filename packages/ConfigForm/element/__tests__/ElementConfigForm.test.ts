import type { Component } from 'vue'
import type { ElementConfigFormExpose } from '../src/types'
import { defineField, defineFields, useForm } from '@moluoxixi/config-form-headless'
import { flushPromises, mount } from '@vue/test-utils'
import { ElCheckbox, ElInput, ElInputNumber, ElSelectV2, ElSwitch, ElTable } from 'element-plus'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, reactive, ref, toRaw } from 'vue'
import { z } from 'zod'
import {
  ELEMENT_CONFIG_FORM_COMPONENTS,
  ELEMENT_CONFIG_FORM_MATERIAL_REGISTRY,
} from '../src/registries'
import { ElementConfigFormSource } from '../src/services/components'

const ElementConfigForm = ElementConfigFormSource as Component

interface UserForm {
  name: string
  status: string
}

interface CheckboxForm {
  enabled: boolean
}

interface SemanticForm {
  enabled: boolean
  name: string
}

function registeredComponent(input: unknown): Component {
  if (typeof input === 'object' && input !== null && 'component' in input)
    return (input as { component: Component }).component
  return input as Component
}

const InputStub = defineComponent({
  name: 'InputStub',
  props: {
    disabled: Boolean,
    modelValue: { type: String, default: '' },
    placeholder: { type: String, default: '' },
  },
  emits: ['blur', 'update:modelValue'],
  setup(props, { emit }) {
    return () => h('input', {
      'data-testid': 'input-stub',
      'disabled': props.disabled,
      'onBlur': () => emit('blur'),
      'onInput': (event: Event) => emit('update:modelValue', (event.target as HTMLInputElement).value),
      'placeholder': props.placeholder,
      'value': props.modelValue,
    })
  },
})

const OptionStub = defineComponent({
  name: 'OptionStub',
  props: { label: { type: String, default: '' } },
  setup: props => () => h('span', { 'data-testid': 'option-stub' }, props.label),
})

const ContainerStub = defineComponent({
  name: 'ContainerStub',
  setup: (_props, { slots }) => () => h('article', { 'data-testid': 'container-stub' }, slots.default?.()),
})

describe('element config form', () => {
  it('registers default component materials from their named files', () => {
    expect(ELEMENT_CONFIG_FORM_MATERIAL_REGISTRY.list().map(({ name, source }) => ({ name, source }))).toEqual([
      { name: 'text', source: '../materials/text.ts' },
      { name: 'textarea', source: '../materials/textarea.ts' },
      { name: 'number', source: '../materials/number.ts' },
      { name: 'boolean', source: '../materials/boolean.ts' },
      { name: 'select', source: '../materials/select.ts' },
      { name: 'title', source: '../materials/title.ts' },
      { name: 'icon', source: '../materials/icon.ts' },
      { name: 'image', source: '../materials/image.ts' },
      { name: 'divider', source: '../materials/divider.ts' },
      { name: 'button', source: '../materials/button.ts' },
      { name: 'link', source: '../materials/link.ts' },
      { name: 'tag', source: '../materials/tag.ts' },
      { name: 'alert', source: '../materials/alert.ts' },
      { name: 'table', source: '../materials/table.ts' },
      { name: 'list', source: '../materials/list.ts' },
      { name: 'empty', source: '../materials/empty.ts' },
      { name: 'pagination', source: '../materials/pagination.ts' },
    ])
  })

  it('renders Dataset Table/List totals, owns selection, and emits detached items', async () => {
    const rows = reactive([
      { rowKey: 'ada', name: 'Ada', meta: { rank: 2 } },
      { rowKey: 'grace', name: 'Grace', meta: { rank: 1 } },
    ])
    const table = mount(registeredComponent(ELEMENT_CONFIG_FORM_COMPONENTS.table), {
      props: { rows, rowsTotal: 7 },
    })
    const elTable = table.getComponent(ElTable)
    const rowClassName = elTable.props('rowClassName') as (input: {
      row: Record<string, unknown>
      rowIndex: number
    }) => string

    expect(table.get('.mx-element-dataset-table__summary').text()).toBe('2 / 7')
    expect(rowClassName({ row: rows[1]!, rowIndex: 1 })).toBe('')
    elTable.vm.$emit('row-click', rows[1])
    await flushPromises()
    expect(rowClassName({ row: rows[1]!, rowIndex: 1 })).toBe('is-selected')

    const activatedRow = table.emitted('row-click')?.[0]?.[0] as typeof rows[number]
    expect(activatedRow).toEqual(toRaw(rows[1]))
    expect(activatedRow).not.toBe(toRaw(rows[1]))
    expect(activatedRow.meta).not.toBe(toRaw(rows[1]!).meta)

    const items = reactive([
      { itemKey: 'one', title: 'One', description: 'First' },
      { itemKey: 'two', title: 'Two', description: 'Second' },
    ])
    const list = mount(registeredComponent(ELEMENT_CONFIG_FORM_COMPONENTS.list), { props: { items } })
    const buttons = list.findAll('.mx-element-dataset-list__item')
    expect(list.get('.mx-element-dataset-list__summary').text()).toBe('2 / 2')
    expect(buttons[1]!.attributes('aria-pressed')).toBe('false')
    await buttons[1]!.trigger('click')
    expect(buttons[1]!.attributes('aria-pressed')).toBe('true')
    expect(buttons[1]!.classes()).toContain('is-selected')

    const activatedItem = list.emitted('item-click')?.[0]?.[0] as typeof items[number]
    expect(activatedItem).toEqual(toRaw(items[1]))
    expect(activatedItem).not.toBe(toRaw(items[1]))
  })

  it('透传原生 attrs，并保持 formAttrs 与 adapter namespace 优先级', () => {
    const wrapper = mount(ElementConfigForm, {
      attrs: {
        'class': 'consumer-form',
        'data-consumer': 'true',
        'id': 'consumer-id',
        'namespace': 'consumer-namespace',
      },
      props: {
        formAttrs: { 'data-form-attrs': 'true', 'id': 'form-attrs-id' },
        form: useForm({ initialValues: { name: '', status: 'draft' }, fields: [] }),
      },
    })

    const form = wrapper.get('form')
    expect(form.attributes()).toMatchObject({
      'data-consumer': 'true',
      'data-form-attrs': 'true',
      'id': 'form-attrs-id',
    })
    expect(form.classes()).toEqual(expect.arrayContaining(['consumer-form', 'mx-element-config-form']))
    expect(form.classes()).not.toContain('consumer-namespace')
  })

  it('使用自有表单壳渲染字段、写回模型并执行 Zod 校验', async () => {
    const fields = [
      defineField<UserForm>({
        component: InputStub,
        field: 'name',
        id: 'name',
        label: '姓名',
        props: { placeholder: '请输入姓名' },
        required: true,
        requiredMessage: '请输入姓名',
        schema: z.string().min(2, '至少两个字符'),
        span: 12,
        validateOn: 'blur',
      }),
      defineField<UserForm>({
        component: InputStub,
        field: 'status',
        id: 'status',
        hidden: true,
        label: '隐藏状态',
      }),
    ]
    const onError = vi.fn()
    const onFieldChange = vi.fn()
    const onMetaChange = vi.fn()
    const wrapper = mount(ElementConfigForm, {
      props: { onError, onFieldChange, onMetaChange, form: useForm({ initialValues: { name: '', status: 'draft' }, fields }) },
    })

    expect(wrapper.find('form.mx-element-config-form').exists()).toBe(true)
    expect(wrapper.get('[data-field="name"]').text()).toContain('姓名')
    expect(wrapper.get('.mx-element-config-form__row').classes()).toContain('mx-element-config-form__row--grid')
    expect(wrapper.get('.mx-element-config-form__cell').attributes('style')).toEqual(expect.stringContaining('--mx-config-form-span-desktop: 12'))
    expect(wrapper.get('.mx-element-config-form__cell').attributes('style')).toEqual(expect.stringContaining('grid-column: span var(--mx-config-form-active-span) / span var(--mx-config-form-active-span)'))
    expect(wrapper.find('[data-field="status"]').exists()).toBe(false)

    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('.mx-element-config-form__error').text()).toBe('请输入姓名')
    expect(onError.mock.calls[0]).toEqual([{ name: ['请输入姓名'] }])

    await wrapper.get<HTMLInputElement>('[data-testid="input-stub"]').setValue('Ada')
    expect(onFieldChange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ field: 'name', value: 'Ada' }))
    expect(wrapper.emitted('fieldChange')).toEqual(onFieldChange.mock.calls)
    expect(onMetaChange.mock.calls.at(-1)![0]).toMatchObject({ dirty: true, touched: true })
    expect(wrapper.find('.mx-element-config-form__error').exists()).toBe(false)
  })

  it('resolves semantic component keys and lets consumers override adapter defaults', async () => {
    const onFieldChange = vi.fn()
    const onChange = vi.fn()
    const wrapper = mount(ElementConfigForm, {
      props: { onFieldChange, onChange, components: { text: InputStub }, form: useForm({ initialValues: { name: '', status: 'draft' }, fields: [defineField<UserForm>({ component: 'text', field: 'name', id: 'name', label: '姓名' })] }) },
    })

    await wrapper.get<HTMLInputElement>('[data-testid="input-stub"]').setValue('Ada')
    expect(onFieldChange.mock.calls[0][0]).toMatchObject({ field: 'name', value: 'Ada' })
    expect(onChange.mock.calls[0]).toEqual([{ name: 'Ada', status: 'draft' }])
  })

  it('renders adapter defaults for every semantic key and applies native bindings', async () => {
    expect(ELEMENT_CONFIG_FORM_COMPONENTS).toMatchObject({
      text: { component: ElInput },
      textarea: { component: ElInput, props: { type: 'textarea' } },
      number: { component: ElInputNumber },
      boolean: { component: ElSwitch },
      select: { component: ElSelectV2 },
    })

    const onFieldChange = vi.fn()
    const onChange = vi.fn()
    const wrapper = mount(ElementConfigForm, {
      props: { onFieldChange, onChange, form: useForm({
        initialValues: { enabled: false, name: '' },
        fields: [
          defineField<SemanticForm>({ component: 'text', field: 'name', id: 'name' }),
          defineField<SemanticForm>({ component: 'boolean', field: 'enabled', id: 'enabled' }),
        ],
      }) },
    })

    wrapper.getComponent(ElInput).vm.$emit('update:modelValue', 'Ada')
    await wrapper.vm.$nextTick()
    wrapper.getComponent(ElSwitch).vm.$emit('update:modelValue', true)
    await wrapper.vm.$nextTick()

    expect(onFieldChange.mock.calls).toEqual([
      [expect.objectContaining({ field: 'name', value: 'Ada' })],
      [expect.objectContaining({ field: 'enabled', value: true })],
    ])
    expect(onChange.mock.calls.at(-1)).toEqual([{ enabled: true, name: 'Ada' }])
  })

  it('applies reactions through real Element Plus bindings', async () => {
    const fields = [
      defineField<SemanticForm>({
        component: 'boolean',
        field: 'enabled',
        id: 'enabled',
        reactions: [{
          id: 'enable-name',
          when: {
            kind: 'compare',
            operator: 'eq',
            left: { kind: 'field', field: 'enabled' },
            right: { kind: 'literal', value: true },
          },
          then: [
            { kind: 'setValue', target: 'name', value: { kind: 'literal', value: 'linked' } },
            { kind: 'setState', target: 'name', state: { disabled: true, required: true } },
            { kind: 'setProps', target: 'name', props: { placeholder: { kind: 'literal', value: 'Reaction placeholder' } } },
          ],
        }],
      }),
      defineField<SemanticForm>({ component: 'text', field: 'name', id: 'name', props: { placeholder: 'Static placeholder' } }),
    ]
    const onChange = vi.fn()
    const wrapper = mount(ElementConfigForm, {
      props: { onChange, form: useForm({ initialValues: { enabled: false, name: 'initial' }, fields }) },
    })

    wrapper.getComponent(ElSwitch).vm.$emit('update:modelValue', true)
    await flushPromises()

    expect(onChange.mock.calls[0]).toEqual([{ enabled: true, name: 'linked' }])
    expect(wrapper.getComponent(ElInput).props()).toMatchObject({
      disabled: true,
      modelValue: 'linked',
      placeholder: 'Reaction placeholder',
    })
    expect(wrapper.get('[data-field="name"]').attributes('data-required')).toBe('true')
    expect(wrapper.find('[reactions]').exists()).toBe(false)
  })

  it('同页同名字段生成唯一 control/error id 并关联本字段错误', async () => {
    const fields = [defineField<UserForm>({
      component: InputStub,
      field: 'name',
      id: 'name',
      label: '姓名',
      required: true,
      requiredMessage: '请输入姓名',
    })]
    const Host = defineComponent({
      setup() {
        const forms = [useForm({ fields, initialValues: { name: '', status: 'draft' } }), useForm({ fields, initialValues: { name: '', status: 'draft' } })]
        return () => h('div', forms.map(form => h(ElementConfigForm, { form })))
      },
    })
    const wrapper = mount(Host)
    const forms = wrapper.findAll('form')

    expect(forms).toHaveLength(2)
    for (const form of forms)
      await form.trigger('submit')
    await flushPromises()

    const controlIds: string[] = []
    const errorIds: string[] = []
    for (const form of forms) {
      const control = form.get('[data-testid="input-stub"]')
      const error = form.get('.mx-element-config-form__error')
      const label = form.get('.mx-element-config-form__label')

      controlIds.push(control.attributes('id') ?? '')
      errorIds.push(error.attributes('id') ?? '')
      expect(label.attributes('for')).toBe(control.attributes('id'))
      expect(control.attributes('aria-describedby')).toBe(error.attributes('id'))
    }

    expect(controlIds.every(Boolean)).toBe(true)
    expect(errorIds.every(Boolean)).toBe(true)
    expect(new Set(controlIds).size).toBe(2)
    expect(new Set(errorIds).size).toBe(2)
  })

  it('element Checkbox 与字段标签使用唯一 id 并独立写回', async () => {
    const fields = [defineField<CheckboxForm>({
      component: ElCheckbox,
      field: 'enabled',
      id: 'enabled',
      label: '启用',
    })]
    const Host = defineComponent({
      setup() {
        const first = ref<CheckboxForm>({ enabled: false })
        const second = ref<CheckboxForm>({ enabled: false })
        const firstForm = useForm({ fields, values: first })
        const secondForm = useForm({ fields, values: second })
        return () => h('div', [
          h(ElementConfigForm, {
            form: firstForm,
          }),
          h(ElementConfigForm, {
            form: secondForm,
          }),
        ])
      },
    })
    const wrapper = mount(Host)
    await flushPromises()
    const formFields = wrapper.findAll('.mx-element-config-form__field')
    const firstInput = formFields[0].get<HTMLInputElement>('input[type="checkbox"]')
    const secondInput = formFields[1].get<HTMLInputElement>('input[type="checkbox"]')
    const secondLabel = formFields[1].get('.mx-element-config-form__label')

    expect(firstInput.attributes('id')).not.toBe(secondInput.attributes('id'))
    expect(secondLabel.attributes('for')).toBe(secondInput.attributes('id'))

    await secondInput.trigger('click')
    await flushPromises()

    expect(firstInput.element.checked).toBe(false)
    expect(secondInput.element.checked).toBe(true)
  })

  it('inline 布局使用原生 Flex，不依赖 Form/FormItem/Row/Col', () => {
    const fields = [
      defineField<UserForm>({ component: InputStub, field: 'name', id: 'name', label: '姓名' }),
      defineField<UserForm>({ component: InputStub, field: 'status', id: 'status', label: '状态' }),
    ]
    const wrapper = mount(ElementConfigForm, {
      props: { inline: true, form: useForm({ initialValues: { name: 'Ada', status: 'draft' }, fields }) },
    })

    expect(wrapper.get('.mx-element-config-form__row').classes()).toContain('mx-element-config-form__row--inline')
    expect(wrapper.get('.mx-element-config-form__row').attributes('style')).toContain('display: flex')
    expect(wrapper.find('.mx-element-config-form__cell').exists()).toBe(false)
    expect(wrapper.findAll('.mx-element-config-form__field')).toHaveLength(2)
    expect(wrapper.find('.el-form').exists()).toBe(false)
  })

  it('递归收集 slot 字段，并通过字段 readonlyRender 展示', async () => {
    const { defineField: defineUserField } = defineFields<UserForm>()
    const fields = [
      defineUserField({
        component: ContainerStub,
        id: 'container',
        slots: {
          default: [
            defineUserField({ component: OptionStub, id: 'description', props: { label: '说明' } }),
            defineUserField({
              component: InputStub,
              field: 'name',
              id: 'name',
              label: '姓名',
              readonly: true,
              readonlyRender: ({ value }) => h('strong', { 'data-testid': 'name-readonly' }, `只读:${value}`),
            }),
          ],
        },
      }),
    ]
    const onSubmit = vi.fn()
    const wrapper = mount(ElementConfigForm, {
      props: { onSubmit, form: useForm({ initialValues: { name: 'Ada', status: 'draft' }, fields }) },
    })

    expect(wrapper.find('[data-testid="container-stub"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="name-readonly"]').text()).toBe('只读:Ada')
    expect(wrapper.find('[data-testid="input-stub"]').exists()).toBe(false)

    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(onSubmit.mock.calls[0]).toEqual([{ name: 'Ada' }])
  })

  it('通过统一 expose 重置和读取错误', async () => {
    const initial: UserForm = { name: 'Ada', status: 'draft' }
    const fields = [defineField<UserForm>({
      component: InputStub,
      field: 'name',
      id: 'name',
      required: true,
      requiredMessage: '请输入姓名',
    })]
    const wrapper = mount(ElementConfigForm, {
      props: { form: useForm({ initialValues: initial, fields }) },
    })
    const renderer = wrapper.vm as unknown as ElementConfigFormExpose<UserForm>

    renderer.form.setValue('name', '')
    expect(renderer.form.getValue('name')).toBe('')
    expect(await renderer.form.validate()).toBe(false)
    expect(renderer.form.errors.value).toEqual({ name: ['请输入姓名'] })
    renderer.form.resetForm()
    expect(renderer.form.getValues()).toEqual(initial)
    expect(renderer.form.errors.value).toEqual({})
  })
})
