import type { Component } from 'vue'
import type { AntdConfigFormExpose } from '../src/types'
import { defineField, defineFields, useForm } from '@moluoxixi/config-form-headless'
import { flushPromises, mount } from '@vue/test-utils'
import { Input, InputNumber, Segmented, Select, Switch, Table } from 'ant-design-vue'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, reactive, toRaw } from 'vue'
import { z } from 'zod'
import {
  ANTD_CONFIG_FORM_COMPONENTS,
  ANTD_CONFIG_FORM_MATERIAL_REGISTRY,
} from '../src/registries'
import { AntdConfigFormSource } from '../src/services/components'

const AntdConfigForm = AntdConfigFormSource as Component

interface UserForm {
  name: string
  status: string
}

interface SwitchForm {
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
  name: 'AntdInputStub',
  props: {
    disabled: Boolean,
    value: { type: String, default: '' },
  },
  emits: ['blur', 'update:value'],
  setup(props, { emit }) {
    return () => h('input', {
      'data-testid': 'antd-input-stub',
      'disabled': props.disabled,
      'onBlur': () => emit('blur'),
      'onInput': (event: Event) => emit('update:value', (event.target as HTMLInputElement).value),
      'value': props.value,
    })
  },
})

const SwitchStub = defineComponent({
  name: 'ASwitch',
  props: { checked: Boolean },
  emits: ['update:checked'],
  setup: (props, { emit }) => () => h('button', {
    'aria-checked': String(props.checked),
    'data-testid': 'antd-switch-stub',
    'onClick': () => emit('update:checked', !props.checked),
    'type': 'button',
  }, String(props.checked)),
})

const OptionStub = defineComponent({
  name: 'AntdOptionStub',
  props: { label: { type: String, default: '' } },
  setup: props => () => h('span', { 'data-testid': 'antd-option-stub' }, props.label),
})

const ContainerStub = defineComponent({
  name: 'AntdContainerStub',
  setup: (_props, { slots }) => () => h('article', { 'data-testid': 'antd-container-stub' }, slots.default?.()),
})

describe('antd config form', () => {
  it('registers default component materials from their named files', () => {
    expect(ANTD_CONFIG_FORM_MATERIAL_REGISTRY.list().map(({ name, source }) => ({ name, source }))).toEqual([
      { name: 'text', source: '../materials/text.ts' },
      { name: 'textarea', source: '../materials/textarea.ts' },
      { name: 'number', source: '../materials/number.ts' },
      { name: 'boolean', source: '../materials/boolean.ts' },
      { name: 'select', source: '../materials/select.ts' },
      { name: 'segmented', source: '../materials/segmented.ts' },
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
    const table = mount(registeredComponent(ANTD_CONFIG_FORM_COMPONENTS.table), {
      props: { rows, rowsTotal: 7 },
    })
    const antTable = table.getComponent(Table)
    const customRow = antTable.props('customRow') as (
      row: Record<string, unknown>,
      index: number,
    ) => { 'aria-selected': boolean, 'class': string, 'onClick': () => void }

    expect(table.get('.mx-antd-dataset-table__summary').text()).toBe('2 / 7')
    expect(customRow(rows[1]!, 1)).toMatchObject({ 'aria-selected': false, 'class': '' })
    customRow(rows[1]!, 1).onClick()
    await flushPromises()
    expect(customRow(rows[1]!, 1)).toMatchObject({ 'aria-selected': true, 'class': 'is-selected' })

    const activatedRow = table.emitted('row-click')?.[0]?.[0] as typeof rows[number]
    expect(activatedRow).toEqual(toRaw(rows[1]))
    expect(activatedRow).not.toBe(toRaw(rows[1]))
    expect(activatedRow.meta).not.toBe(toRaw(rows[1]!).meta)

    const items = reactive([
      { itemKey: 'one', title: 'One', description: 'First' },
      { itemKey: 'two', title: 'Two', description: 'Second' },
    ])
    const list = mount(registeredComponent(ANTD_CONFIG_FORM_COMPONENTS.list), { props: { items } })
    const buttons = list.findAll('.mx-antd-dataset-list__item')
    expect(list.get('.mx-antd-dataset-list__summary').text()).toBe('2 / 2')
    expect(buttons[1]!.attributes('aria-pressed')).toBe('false')
    await buttons[1]!.trigger('click')
    expect(buttons[1]!.attributes('aria-pressed')).toBe('true')
    expect(buttons[1]!.classes()).toContain('is-selected')

    const activatedItem = list.emitted('item-click')?.[0]?.[0] as typeof items[number]
    expect(activatedItem).toEqual(toRaw(items[1]))
    expect(activatedItem).not.toBe(toRaw(items[1]))
  })

  it('透传原生 attrs，并保持 formAttrs 与 adapter namespace 优先级', () => {
    const wrapper = mount(AntdConfigForm, {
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
    expect(form.classes()).toEqual(expect.arrayContaining(['consumer-form', 'mx-antd-config-form']))
    expect(form.classes()).not.toContain('consumer-namespace')
  })

  it('使用自有表单壳写回模型并执行 Zod 校验', async () => {
    const fields = [
      defineField<UserForm>({
        component: InputStub,
        field: 'name',
        id: 'name',
        label: '姓名',
        required: true,
        requiredMessage: '请输入姓名',
        schema: z.string().min(2, '至少两个字符'),
        span: 12,
      }),
      defineField<UserForm>({
        component: InputStub,
        disabled: values => values.status === 'locked',
        field: 'status',
        id: 'status',
        label: '状态',
      }),
    ]
    const onError = vi.fn()
    const onFieldChange = vi.fn()
    const onMetaChange = vi.fn()
    const wrapper = mount(AntdConfigForm, {
      props: { onError, onFieldChange, onMetaChange, form: useForm({ initialValues: { name: '', status: 'locked' }, fields }) },
    })

    expect(wrapper.find('form.mx-antd-config-form').exists()).toBe(true)
    expect(wrapper.get('.mx-antd-config-form__row').classes()).toContain('mx-antd-config-form__row--grid')
    expect(wrapper.get('.mx-antd-config-form__cell').attributes('style')).toEqual(expect.stringContaining('--mx-config-form-span-desktop: 12'))
    expect(wrapper.get('.mx-antd-config-form__cell').attributes('style')).toEqual(expect.stringContaining('grid-column: span var(--mx-config-form-active-span) / span var(--mx-config-form-active-span)'))
    expect(wrapper.findAll('[data-testid="antd-input-stub"]')[1].attributes('disabled')).toBeDefined()

    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('.mx-antd-config-form__error').text()).toBe('请输入姓名')
    expect(onError.mock.calls[0]).toEqual([{ name: ['请输入姓名'] }])

    await wrapper.get<HTMLInputElement>('[data-testid="antd-input-stub"]').setValue('Ada')
    expect(onFieldChange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ field: 'name', value: 'Ada' }))
    expect(wrapper.emitted('fieldChange')).toEqual(onFieldChange.mock.calls)
    expect(onMetaChange.mock.calls.at(-1)![0]).toMatchObject({ dirty: true, touched: true })
  })

  it('resolves semantic text keys and lets consumers override adapter defaults', async () => {
    const onFieldChange = vi.fn()
    const onChange = vi.fn()
    const wrapper = mount(AntdConfigForm, {
      props: { onFieldChange, onChange, components: { text: InputStub }, form: useForm({ initialValues: { name: '', status: 'draft' }, fields: [defineField<UserForm>({ component: 'text', field: 'name', id: 'name', label: '姓名' })] }) },
    })

    await wrapper.get<HTMLInputElement>('[data-testid="antd-input-stub"]').setValue('Ada')
    expect(onFieldChange.mock.calls[0][0]).toMatchObject({ field: 'name', value: 'Ada' })
    expect(onChange.mock.calls[0]).toEqual([{ name: 'Ada', status: 'draft' }])
  })

  it('renders adapter defaults for every semantic key and applies native bindings', async () => {
    expect(ANTD_CONFIG_FORM_COMPONENTS).toMatchObject({
      text: { component: Input, valueProp: 'value', trigger: 'update:value' },
      textarea: { component: Input.TextArea, valueProp: 'value', trigger: 'update:value' },
      number: { component: InputNumber, valueProp: 'value', trigger: 'change' },
      boolean: { component: Switch, valueProp: 'checked', trigger: 'change' },
      select: { component: Select, valueProp: 'value', trigger: 'change' },
      segmented: { component: Segmented, valueProp: 'value', trigger: 'change' },
    })

    const onFieldChange = vi.fn()
    const onChange = vi.fn()
    const wrapper = mount(AntdConfigForm, {
      props: { onFieldChange, onChange, form: useForm({
        initialValues: { enabled: false, name: '' },
        fields: [
          defineField<SemanticForm>({ component: 'text', field: 'name', id: 'name' }),
          defineField<SemanticForm>({ component: 'boolean', field: 'enabled', id: 'enabled' }),
        ],
      }) },
    })

    wrapper.getComponent(Input).vm.$emit('update:value', 'Ada')
    await wrapper.vm.$nextTick()
    wrapper.getComponent(Switch).vm.$emit('change', true)
    await wrapper.vm.$nextTick()

    expect(onFieldChange.mock.calls).toEqual([
      [expect.objectContaining({ field: 'name', value: 'Ada' })],
      [expect.objectContaining({ field: 'enabled', value: true })],
    ])
    expect(onChange.mock.calls.at(-1)).toEqual([{ enabled: true, name: 'Ada' }])
  })

  it('applies reactions through real Ant Design Vue bindings', async () => {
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
    const wrapper = mount(AntdConfigForm, {
      props: { onChange, form: useForm({ initialValues: { enabled: false, name: 'initial' }, fields }) },
    })

    wrapper.getComponent(Switch).vm.$emit('change', true)
    await flushPromises()

    expect(onChange.mock.calls[0]).toEqual([{ enabled: true, name: 'linked' }])
    expect(wrapper.getComponent(Input).props()).toMatchObject({
      disabled: true,
      placeholder: 'Reaction placeholder',
      value: 'linked',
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
        return () => h('div', forms.map(form => h(AntdConfigForm, { form })))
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
      const control = form.get('[data-testid="antd-input-stub"]')
      const error = form.get('.mx-antd-config-form__error')
      const label = form.get('.mx-antd-config-form__label')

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

  it('保留 Ant Design Vue checked 绑定并使用原生 Grid', async () => {
    const fields = [defineField<SwitchForm>({
      component: SwitchStub,
      field: 'enabled',
      id: 'enabled',
      label: '启用',
    })]
    const onChange = vi.fn()
    const onFieldChange = vi.fn()
    const wrapper = mount(AntdConfigForm, {
      props: { onChange, onFieldChange, form: useForm({ initialValues: { enabled: false }, fields }) },
    })

    expect(wrapper.get('.mx-antd-config-form__row').classes()).toContain('mx-antd-config-form__row--grid')
    expect(wrapper.find('.mx-antd-config-form__cell').exists()).toBe(true)
    expect(wrapper.find('.ant-form').exists()).toBe(false)
    await wrapper.get('[data-testid="antd-switch-stub"]').trigger('click')
    expect(onChange.mock.calls[0]).toEqual([{ enabled: true }])
    expect(onFieldChange.mock.calls[0][0]).toMatchObject({ field: 'enabled', value: true })
    expect(wrapper.find('.ant-form').exists()).toBe(false)
  })

  it('uses registered boolean binding defaults for string keys', async () => {
    const onFieldChange = vi.fn()
    const onChange = vi.fn()
    const wrapper = mount(AntdConfigForm, {
      props: { onFieldChange, onChange, components: {
        boolean: {
          component: SwitchStub,
          valueProp: 'checked',
          trigger: 'update:checked',
        },
      }, form: useForm({ initialValues: { enabled: false }, fields: [defineField<SwitchForm>({ component: 'boolean', field: 'enabled', id: 'enabled' })] }) },
    })

    await wrapper.get('[data-testid="antd-switch-stub"]').trigger('click')
    expect(onFieldChange.mock.calls[0][0]).toMatchObject({ field: 'enabled', value: true })
    expect(onChange.mock.calls[0]).toEqual([{ enabled: true }])
  })

  it('递归渲染 slot，并在字段无只读适配器时使用表单级 readonlyRender', async () => {
    const { defineField: defineUserField } = defineFields<UserForm>()
    const fields = [
      defineUserField({
        component: ContainerStub,
        id: 'container',
        slots: {
          default: defineUserField({ component: OptionStub, id: 'description', props: { label: '说明' } }),
        },
      }),
      defineUserField({ component: InputStub, field: 'status', id: 'status', label: '状态' }),
    ]
    const onSubmit = vi.fn()
    const wrapper = mount(AntdConfigForm, {
      props: { onSubmit, form: useForm({ initialValues: { name: 'Ada', status: 'enabled' }, fields, readonly: () => (true) }), readonlyRender: ({ value }: { value: unknown }) => h('em', { 'data-testid': 'antd-readonly' }, `状态:${value}`) },
    })

    expect(wrapper.find('[data-testid="antd-container-stub"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="antd-readonly"]').text()).toBe('状态:enabled')
    expect(wrapper.find('[data-testid="antd-input-stub"]').exists()).toBe(false)

    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(onSubmit.mock.calls[0]).toEqual([{ status: 'enabled' }])
  })

  it('通过统一 expose 清理错误和重置', async () => {
    const initial: UserForm = { name: 'Ada', status: 'draft' }
    const fields = [defineField<UserForm>({
      component: InputStub,
      field: 'name',
      id: 'name',
      required: true,
      requiredMessage: '请输入姓名',
    })]
    const wrapper = mount(AntdConfigForm, {
      props: { form: useForm({ initialValues: initial, fields }) },
    })
    const renderer = wrapper.vm as unknown as AntdConfigFormExpose<UserForm>

    renderer.form.setValue('name', '')
    expect(renderer.form.getValue('name')).toBe('')
    expect(await renderer.form.validate()).toBe(false)
    expect(renderer.form.errors.value).toEqual({ name: ['请输入姓名'] })
    renderer.form.clearValidate('name')
    expect(renderer.form.errors.value).toEqual({})
    renderer.form.resetForm()
    expect(renderer.form.getValues()).toEqual(initial)
  })
})
