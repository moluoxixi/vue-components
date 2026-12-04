import type {
  DesignerElementMaterialDefinition,
  DesignerFieldMaterialDefinition,
  DesignerLayoutMaterialDefinition,
  DesignerMaterialDefinition,
  DesignerMaterialLocale,
  DesignerPropertySetterDefinition,
} from '@moluoxixi/config-form-designer'
import type { ModelJsonObject, ModelJsonValue } from '@moluoxixi/config-form-model'
import type { Component, CSSProperties, FunctionalComponent } from 'vue'
import { AlignLeft, ChevronDown, FormInput, Grid2X2, Heading1, Image, PanelTop, Rows3, SquareCheck, TextCursorInput, ToggleLeft } from '@lucide/vue'
import { getConfigFormGridTracks } from '@moluoxixi/config-form-core'
import { createDesignerMaterialModuleRegistry } from '@moluoxixi/config-form-designer'
import { h } from 'vue'

function setter(key: string, label: string, control: DesignerPropertySetterDefinition['control'], limits?: { min: number, max: number }): DesignerPropertySetterDefinition {
  return { key, label, control, path: ['props', key], ...limits }
}

function intrinsic(name: string, tag: string, title: string, icon: Component, category: string) {
  return { key: `native.${name}`, title, icon, category, version: 1, source: { tag, configComponent: tag, render: 'component' as const } }
}

function content(tag: string): FunctionalComponent<{ text?: string }> {
  const component: FunctionalComponent<{ text?: string }> = (props, { attrs }) => h(tag, attrs, props.text)
  component.props = ['text']
  component.inheritAttrs = false
  return component
}

function textMaterial(name: string, tag: string, title: string, icon: Component, defaults: ModelJsonObject): DesignerElementMaterialDefinition {
  const material = intrinsic(name, tag, title, icon, tag === 'button' ? 'Actions' : 'Content')
  return {
    ...material,
    kind: 'element',
    runtime: { component: content(tag) },
    semanticTriggers: tag === 'button' ? ['activate'] : [],
    setters: [setter('text', 'Text', tag === 'p' ? 'textarea' : 'text')],
    createNode: ({ id }) => ({ id, component: material.key, kind: 'element', props: { text: title, ...defaults } }),
  }
}

const inputStyle = {
  boxSizing: 'border-box',
  width: '100%',
  minHeight: '36px',
  padding: '7px 10px',
  font: 'inherit',
  border: '1px solid #b8c1cf',
  borderRadius: '6px',
  backgroundColor: '#fff',
}

const selectView: FunctionalComponent<{ options?: { label: string, value: string, disabled?: boolean }[] }> = (props, { attrs }) =>
  h('select', attrs, props.options?.map(option => h('option', { value: option.value, disabled: option.disabled }, option.label)))
selectView.props = ['options']
selectView.inheritAttrs = false

const select: DesignerFieldMaterialDefinition = {
  ...intrinsic('select', 'select', 'Select', ChevronDown, 'Fields'),
  kind: 'field',
  source: { configComponent: 'select', tag: 'select', render: 'component', options: { mode: 'children', optionTag: 'option' } },
  semanticTriggers: [],
  runtime: { component: selectView, valueProp: 'value', trigger: 'change', blurTrigger: 'blur', getValueFromEvent: event => ((event as Event).target as HTMLSelectElement).value },
  setters: [
    { key: 'defaultValue', label: 'Initial value', control: 'defaultValue', valueKind: 'select', optionsPath: ['props', 'options'], path: ['defaultValue'] },
    { ...setter('options', 'Options', 'options'), optionValueTypes: ['string'] },
  ],
  createNode: ({ id, field }) => ({
    id,
    component: 'native.select',
    kind: 'field',
    field: field!,
    label: 'Select',
    defaultValue: 'option-1',
    props: { options: [{ label: 'Option 1', value: 'option-1' }, { label: 'Option 2', value: 'option-2' }], style: inputStyle },
  }),
}

function field(name: string, title: string, icon: Component, type: 'text' | 'number' | 'checkbox' | 'textarea'): DesignerFieldMaterialDefinition {
  const multiline = type === 'textarea'
  const checkbox = type === 'checkbox'
  const tag = multiline ? 'textarea' : 'input'
  const material = intrinsic(name, tag, title, icon, 'Fields')
  const defaults: ModelJsonObject = {
    ...(multiline ? { rows: 3 } : { type }),
    ...(!checkbox ? { style: inputStyle } : { style: { inlineSize: '18px', blockSize: '18px', accentColor: '#2c4766' } }),
  }
  const defaultValue: ModelJsonValue = checkbox ? false : type === 'number' ? 0 : ''
  return {
    ...material,
    kind: 'field',
    semanticTriggers: [],
    source: { ...material.source, staticProps: multiline ? undefined : { type } },
    runtime: {
      component: tag,
      valueProp: checkbox ? 'checked' : 'value',
      trigger: checkbox ? 'change' : 'input',
      blurTrigger: 'blur',
      getValueFromEvent: (event) => {
        const input = (event as Event).target as HTMLInputElement
        if (checkbox)
          return input.checked
        if (type === 'number')
          return input.value === '' ? null : input.valueAsNumber
        return input.value
      },
    },
    setters: [
      { key: 'defaultValue', label: 'Initial value', control: 'defaultValue', valueKind: checkbox ? 'boolean' : type === 'number' ? 'number' : 'text', path: ['defaultValue'] },
      ...(!checkbox ? [setter('placeholder', 'Placeholder', 'text')] : []),
      ...(multiline ? [setter('rows', 'Rows', 'number', { min: 1, max: 20 })] : []),
    ],
    createNode: ({ id, field }) => ({ id, component: material.key, kind: 'field', field: field!, label: title, defaultValue, props: defaults }),
  }
}

const gridView: FunctionalComponent<{ columns?: number, gap?: number, minColumnWidth?: number }> = (props, { attrs, slots }) => h('div', {
  ...attrs,
  style: [{ display: 'grid', gap: `${props.gap ?? 0}px`, gridTemplateColumns: getConfigFormGridTracks(props.columns, props.gap, props.minColumnWidth) }, attrs.style as CSSProperties],
}, slots.default?.())
gridView.props = ['columns', 'gap', 'minColumnWidth']
gridView.inheritAttrs = false

const flexView: FunctionalComponent<{ direction?: 'column' | 'row', gap?: number, wrap?: boolean, justify?: CSSProperties['justifyContent'], align?: CSSProperties['alignItems'] }> = (props, { attrs, slots }) => h('div', {
  ...attrs,
  style: [{ display: 'flex', flexDirection: props.direction ?? 'row', gap: `${props.gap ?? 0}px`, flexWrap: props.wrap === false ? 'nowrap' : 'wrap', justifyContent: props.justify ?? 'flex-start', alignItems: props.align ?? 'stretch' }, attrs.style as CSSProperties],
}, slots.default?.())
flexView.props = ['direction', 'gap', 'wrap', 'justify', 'align']
flexView.inheritAttrs = false

function selectSetter(key: string, label: string, values: Record<string, string>): DesignerPropertySetterDefinition {
  return {
    ...setter(key, label, 'select'),
    options: Object.entries(values).map(([value, label]) => ({ value, label })),
  }
}

function layout(name: string, title: string, icon: Component, tag: string, view: Component | string, render: 'component' | 'layout-grid' | 'layout-flex', defaults: ModelJsonObject, setters: DesignerPropertySetterDefinition[]): DesignerLayoutMaterialDefinition {
  const material = intrinsic(name, tag, title, icon, 'Layout')
  return {
    ...material,
    kind: 'layout',
    source: { ...material.source, render },
    runtime: { component: view },
    slots: [{ name: 'default', title: 'Content', accepts: ['layout', 'element', 'field'] }],
    setters,
    createNode: ({ id }) => ({ id, component: material.key, kind: 'layout', slots: { default: [] }, props: defaults }),
  }
}

const image: DesignerElementMaterialDefinition = {
  ...intrinsic('image', 'img', 'Image', Image, 'Content'),
  kind: 'element',
  runtime: { component: 'img' },
  resourceBindings: [{ key: 'src', mediaTypes: ['image/*'] }],
  setters: [setter('src', 'Source', 'text'), setter('alt', 'Alternative text', 'text')],
  createNode: ({ id }) => ({ id, component: 'native.image', kind: 'element', props: { alt: '', style: { display: 'block', maxWidth: '100%', minHeight: '72px', height: 'auto' } } }),
}

const button = textMaterial('button', 'button', 'Button', SquareCheck, {
  style: { minHeight: '36px', maxWidth: '100%', padding: '7px 16px', font: 'inherit', fontWeight: 600, backgroundColor: '#2c4766', border: '1px solid transparent', color: '#fff', borderRadius: '6px', cursor: 'pointer' },
})
button.source = { ...button.source!, staticProps: { type: 'button' } }

const definitions: [DesignerMaterialDefinition, DesignerMaterialLocale][] = [
  [layout('section', 'Container', PanelTop, 'section', 'section', 'component', { style: { padding: '16px' } }, []), { title: '容器', category: '布局', slots: { default: '内容' } }],
  [layout('grid', 'Grid', Grid2X2, 'div', gridView, 'layout-grid', { columns: 2, gap: 16, minColumnWidth: 240 }, [
    setter('columns', 'Max columns', 'number', { min: 1, max: 12 }),
    setter('minColumnWidth', 'Minimum column width', 'number', { min: 0, max: 960 }),
    setter('gap', 'Gap', 'number', { min: 0, max: 120 }),
  ]), { title: 'Grid 网格', category: '布局', setters: { columns: '最多列数', minColumnWidth: '最小列宽', gap: '间距' }, slots: { default: '内容' } }],
  [layout('flex', 'Flex', Rows3, 'div', flexView, 'layout-flex', { direction: 'row', wrap: true, gap: 12 }, [
    selectSetter('direction', 'Direction', { row: 'Row', column: 'Column' }),
    setter('wrap', 'Wrap', 'boolean'),
    setter('gap', 'Gap', 'number', { min: 0, max: 120 }),
    selectSetter('justify', 'Justify', { 'flex-start': 'Start', 'center': 'Center', 'flex-end': 'End', 'space-between': 'Between' }),
    selectSetter('align', 'Align', { 'flex-start': 'Start', 'center': 'Center', 'flex-end': 'End', 'stretch': 'Stretch' }),
  ]), { title: 'Flex 布局', category: '布局', setters: { direction: '方向', wrap: '自动换行', gap: '间距', justify: '主轴对齐', align: '交叉轴对齐' }, options: { direction: { row: '横向', column: '纵向' } }, slots: { default: '内容' } }],
  [textMaterial('title', 'h1', 'Heading', Heading1, { style: { margin: 0, fontSize: '32px', lineHeight: 1.2, letterSpacing: '-0.03em' } }), { title: '标题', category: '内容', setters: { text: '文本' } }],
  [textMaterial('text', 'p', 'Text', AlignLeft, { style: { margin: 0, lineHeight: 1.6 } }), { title: '正文', category: '内容', setters: { text: '文本' } }],
  [image, { title: '图片', category: '内容', setters: { src: '图片地址', alt: '替代文本' } }],
  [button, { title: '按钮', category: '操作', setters: { text: '文本' } }],
  [field('input', 'Text input', FormInput, 'text'), { title: '输入框', category: '表单', setters: { defaultValue: '初始值', placeholder: '占位文本' } }],
  [field('textarea', 'Text area', TextCursorInput, 'textarea'), { title: '多行输入', category: '表单', setters: { defaultValue: '初始值', placeholder: '占位文本', rows: '行数' } }],
  [field('input-number', 'Number input', FormInput, 'number'), { title: '数字输入', category: '表单', setters: { defaultValue: '初始值', placeholder: '占位文本' } }],
  [select, { title: '选择器', category: '表单', setters: { defaultValue: '初始值', options: '选项' } }],
  [field('switch', 'Checkbox', ToggleLeft, 'checkbox'), { title: '复选框', category: '表单', setters: { defaultValue: '初始值' } }],
]

export const builtInMaterials = createDesignerMaterialModuleRegistry(Object.fromEntries(definitions.map(([material, locale], index) => {
  const name = material.key.split('.')[1]!
  return [name, { name, value: { material, locale }, order: index }]
})))
