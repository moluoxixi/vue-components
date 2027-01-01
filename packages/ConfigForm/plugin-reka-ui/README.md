# @moluoxixi/config-form-plugin-reka-ui

为 ConfigForm 提供九个基于 Reka UI v2 的表单控件。插件注册组件、绑定和只读展示。字段、联动、校验和提交仍由同一个 `useForm` 实例管理。Core、Headless 和 Runtime 无需安装 Reka UI。

```sh
pnpm add @moluoxixi/config-form @moluoxixi/config-form-plugin-reka-ui reka-ui
```

宿主需满足 Runtime 和 Reka UI 的 Vue 对等依赖。当前适配 Reka UI `^2.13.1`，请使用 Vue `^3.5.22`。插件随应用打包时复用宿主的 Vue 和 Reka UI，无需调用 `app.use()`。控件保留 Reka 的 DOM 和 `data-state` 等样式钩子，弹层通过 Portal 渲染到表单之外。

## 配置化表单

字符串组件名与公开组件导出同名。插件已完成注册，无需在 `runtime.components` 重复提供这些键。

```vue
<script setup lang="ts">
import type { RekaUiOption } from '@moluoxixi/config-form-plugin-reka-ui'
import { ConfigForm, useForm } from '@moluoxixi/config-form'
import { createRekaUiPlugin } from '@moluoxixi/config-form-plugin-reka-ui'

const props = defineProps<{
  cities: RekaUiOption[]
  initialCity: string | null
  readonly: boolean
}>()

const runtime = { plugins: [createRekaUiPlugin()] }
const form = useForm({
  initialValues: { city: props.initialCity, enabled: false },
  readonly: () => props.readonly,
  fields: () => [
    {
      id: 'city',
      field: 'city',
      component: 'RekaSelect',
      label: '城市',
      required: true,
      validateOn: 'blur',
      props: { options: props.cities, placeholder: '请选择' },
    },
    { id: 'enabled', field: 'enabled', component: 'RekaSwitch', label: '启用' },
  ],
})
</script>

<template>
  <ConfigForm :form="form" :runtime="runtime" />
</template>
```

## 手写模板

`defineField` 的第一项用于 `v-model`，第二项只传递事件和属性。`bindField` 已包含值与更新事件，只需一次 `v-bind`。普通单焦点控件也可以直接绑定 Reka 原语。涉及 Portal 或多焦点的控件请使用下列包装组件，以获得整体失焦语义。

```vue
<script setup lang="ts">
import type { FormSubmitValues } from '@moluoxixi/config-form'
import type { RekaUiOption } from '@moluoxixi/config-form-plugin-reka-ui'
import { useForm } from '@moluoxixi/config-form'
import { RekaCheckbox, RekaCombobox } from '@moluoxixi/config-form-plugin-reka-ui'
import { SwitchRoot } from 'reka-ui'

interface Profile {
  city: string | number | null
  accepted: boolean | 'indeterminate'
  enabled: boolean
}

const props = defineProps<{
  cities: RekaUiOption[]
  initial: Profile
  save: (values: FormSubmitValues<Profile>) => Promise<void>
}>()

const { defineField, bindField, errors, handleSubmit } = useForm({ initialValues: props.initial })
const [accepted, acceptedAttrs] = defineField('accepted')
const city = bindField('city', { required: true, validateOn: 'blur' })
const enabled = bindField('enabled')
const submit = handleSubmit(values => props.save(values))
</script>

<template>
  <form @submit="submit">
    <RekaCheckbox v-model="accepted" v-bind="acceptedAttrs">
      <span>同意条款</span>
    </RekaCheckbox>
    <RekaCombobox v-bind="city" aria-label="城市" :options="props.cities" />
    <span v-if="errors.city" role="alert">{{ errors.city[0] }}</span>
    <SwitchRoot v-bind="enabled">
      <span>启用</span>
    </SwitchRoot>
    <button type="submit">
      <span>保存</span>
    </button>
  </form>
</template>
```

## TypeScript 接入

- 常规消费使用包自带的 `dist/index.d.ts`。直接导入 `reka-ui` 原语时，如果工程限制了 `types` 并开启依赖声明检查，需纳入 VueUse 使用的 `@types/web-bluetooth` 声明。
- 源码联调可在 `compilerOptions.paths` 中仅将 `@moluoxixi/config-form-plugin-reka-ui` 映射到 `./node_modules/@moluoxixi/config-form-plugin-reka-ui/index.ts`。全局开启 `customConditions` 的 `source` 条件会同时选中 `@internationalized/date@3.12.4` 的源码，该版本在严格类型检查下会报错。

## 值与事件

| 组件                         | 表单值                                  | 可选配置                                                                           |
| ---------------------------- | --------------------------------------- | ---------------------------------------------------------------------------------- |
| `RekaCheckbox`               | `boolean` 或 `'indeterminate'`          | `trueLabel`、`falseLabel`、`indeterminateLabel`。混合态首次点击变为选中            |
| `RekaSwitch`                 | `boolean`                               | `trueLabel`、`falseLabel`                                                          |
| `RekaRadioGroup`             | 字符串或数字                            | `options`                                                                          |
| `RekaSelect`、`RekaCombobox` | 单选为字符串、数字或 `null`，多选为数组 | `options`、`multiple`、`placeholder`                                               |
| `RekaSlider`                 | `number[]`，每个值对应一个滑块          | `min`、`max`、`step`、`minStepsBetweenThumbs`                                      |
| `RekaNumberField`            | 数字，清空时为 `undefined`              | `min`、`max`、`step`、`locale`、`formatOptions`                                    |
| `RekaTagsInput`              | `string[]`                              | `delimiter`、`max`、`addOnBlur`、`addOnPaste`                                      |
| `RekaPinInput`               | `string[]`，保留前导零                  | `length` 默认 6，支持 `otp`、`mask`、`placeholder`。开启 `mask` 后只读态也隐藏数字 |

- 每个选项的 `value` 使用唯一的字符串或数字。`Select` 和 `Combobox` 保留空字符串用于清空选择。选项可提供 `label`、`disabled` 和 `disabledReason`。只读态按值匹配标签，未匹配时显示原值。
- 全部包装组件使用 `modelValue`、`update:modelValue` 和 `blur`。打开列表、在触发器和 Portal 间切换焦点、在组内移动或多选时继续选值均不触发失焦校验。单选确认并收起后校验一次。按 Escape 回到触发器时等实际离开再校验。
- 在字段规则中设置 `required`。配置化渲染与手写绑定均通过 `aria-required` 表达必填状态，按钮提交和 `handleSubmit` 共用 Headless 的提示与触达逻辑。直接给控件传 `required` 则显式启用原生约束，包括具名 Checkbox 和 Switch，浏览器可以在 Headless 之前拦截提交。表单内其他原生输入的约束保持生效。
- `RekaCheckbox` 和 `RekaSwitch` 的 Headless 字段规则 `required` 校验值是否存在，`false` 和复选框的 `'indeterminate'` 都是有效输入。条款确认等场景可设置 `validator: value => value === true ? undefined : '请同意条款'`。手写表单应通过 `handleSubmit` 提交。
- 配置化表单的 `label` 会为单选组、滑块和 PIN 输入框提供名称。滑块和 PIN 各分段同时保留自身的位置说明。显式传入的 `aria-label` 或 `aria-labelledby` 优先。
- 配置化表单在字段上声明 `disabled`、`readonly`，以便 Headless 同时处理输入、校验与提交。手写路径可直接使用绑定返回的状态和 ARIA 属性。用 `disabledReason` 说明禁用原因与恢复条件。

## 插件扩展

`createRekaUiPlugin(options?: RekaUiPluginOptions)` 支持 `name`、`bindings`、`readonlyAdapters` 和 `strict`。通过 `REKA_UI_FIELD_BINDINGS` 与 `REKA_UI_READONLY_ADAPTERS` 查看内置映射。自定义 `RekaUiFieldBinding` 可以指定值属性、更新事件、失焦事件、事件提取函数和默认属性。字段显式配置优先。

默认严格模式会拒绝没有绑定的 `RekaXxx` 字段。设置 `strict: false` 仅关闭插件的名称检查。额外的字符串组件仍需向 Runtime 注册。
