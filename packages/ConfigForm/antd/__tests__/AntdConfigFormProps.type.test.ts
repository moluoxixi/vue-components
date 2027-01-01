import type { ConfigFormRendererProps } from '@moluoxixi/config-form'
import type { AntdConfigFormDefaultSlotContext, AntdConfigFormNode, AntdConfigFormProps } from '../index'
import { useForm } from '@moluoxixi/config-form-headless'
import { describe, expect, it } from 'vitest'

interface UserForm {
  status: string
}

const antdMeta: AntdConfigFormDefaultSlotContext<UserForm>['meta'] = {
  dirty: false,
  fields: {},
  touched: false,
}

const antdFields = [
  {
    cellAttrs: { class: 'status-cell' },
    component: 'input',
    field: 'status',
    fieldAttrs: { class: 'status-field' },
    id: 'status',
    label: '状态',
    span: 8,
  },
] satisfies AntdConfigFormNode<UserForm>[]

const antdProps = {
  form: useForm<UserForm>({ initialValues: { status: '' }, fields: antdFields }),
  cellAttrs: { class: 'default-cell' },
  formAttrs: { autocomplete: 'off' },
  inline: true,
  layoutAttrs: { class: 'status-grid' },
} satisfies AntdConfigFormProps<UserForm>

const rendererAttrs: Pick<
  ConfigFormRendererProps<UserForm>,
  'cellAttrs' | 'formAttrs' | 'layoutAttrs'
> = {} as Pick<
  AntdConfigFormProps<UserForm>,
  'cellAttrs' | 'formAttrs' | 'layoutAttrs'
>

const antdInvalidFields = [
  {
    cellAttrs: {
      // @ts-expect-error Native grid cell props do not accept UI Row gutter.
      gutter: 16,
    },
    component: 'input',
    field: 'status',
    fieldAttrs: {
      // @ts-expect-error Native field shell attrs do not accept UI FormItem layout props.
      labelCol: { span: 6 },
    },
    id: 'status',
    label: '状态',
  },
] satisfies AntdConfigFormNode<UserForm>[]

const antdInvalidProps = {
  form: antdProps.form,
  formAttrs: {
    // @ts-expect-error Native form attrs do not accept UI Form props.
    labelCol: { span: 6 },
  },
  layoutAttrs: {
    // @ts-expect-error Native layout attrs do not accept UI Row gutter.
    gutter: 16,
  },
} satisfies AntdConfigFormProps<UserForm>

void antdInvalidFields
void antdInvalidProps
void antdMeta
void rendererAttrs

describe('config form ui prop types', () => {
  it('使用原生 Grid/Flex 布局与字段壳类型', () => {
    expect(antdFields).toHaveLength(1)
    expect(antdProps.formAttrs.autocomplete).toBe('off')
    expect(antdProps.inline).toBe(true)
  })
})
