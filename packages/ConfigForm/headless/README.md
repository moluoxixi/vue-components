# ConfigForm Headless

`@moluoxixi/config-form-headless` 是 ConfigForm 生产 Runtime 的 Vue headless 字段协议和表单内核。它不渲染 DOM，也不依赖 Element Plus 或 Ant Design Vue 的 Form/FormItem，但公共组件、slot 和 readonly render 契约使用 Vue 类型。Studio 是上层 UI 设计工具，不改变 Headless 的生产职责；产品边界见 [产品文档](../docs/product.md)。

本版 Headless 负责：

- 配置节点、递归 slot、动态 `visible` / `hidden` / `disabled` / `readonly`；
- 受控模型读写、字段默认值、全量或按字段 reset；
- `required`、Zod `schema`、同步或异步 `validator` 和 `validateOn`；
- 与 `validateOn` 独立的字段/表单 `dirty`、`touched` 状态和 `onMetaChange` 通知；
- 标准化 `ConfigFormErrors`、校验状态、异步校验结果防陈旧写回；
- submit 字段筛选、`submitWhenHidden` / `submitWhenDisabled` 和 `transform`；
- 字段级或表单级 `readonlyRender`。
- 可复用的 `ConfigFormComponentRegistry` / `ConfigFormComponentRegistration` 语义组件注册契约；
- 基于命名模块生成组件注册表的 `defineConfigFormComponentMaterial` / `createConfigFormComponentRegistry`；
- 字段和容器节点的 `extensions` 非渲染元数据。
- 可序列化 `reactions` 的稳定值事务，以及字段 state、组件 props 和校验目标投影。

`@moluoxixi/config-form` 根入口导出的 Vue renderer 负责原生 `<form>`、Grid/Flex、字段壳、错误 DOM、ARIA 和递归节点渲染。UI 包只保留真实输入组件的值/事件绑定预设与视觉样式。

Headless 不定义组件事件编排或转发合同。复杂事件函数由宿主写在运行时 config 的 `props.onX`；`trigger`、`blurTrigger` 与 `getValueFromEvent` 只负责字段值绑定和校验时机。

Prototype Interaction 不进入 Headless 的组件事件合同。其页面历史、Surface 实例、参数/结果和主要 UI 动作由独立 Prototype Runtime 执行；Headless 继续只提供字段值、状态、校验和提交能力。

## 在手写模板里使用 useForm

`@moluoxixi/config-form-headless` 和 `@moluoxixi/config-form` 的根入口都导出 `useForm`、`UseFormOptions`、`UseFormReturn`、`FormFieldOptions`、`FormFieldBinding` 和 `FormSubmitValues`。

```vue
<script setup lang="ts">
import type { FormSubmitValues } from '@moluoxixi/config-form-headless'
import { useForm } from '@moluoxixi/config-form-headless'
import { z } from 'zod'

interface Profile {
  email: string
  subscribed: boolean
}

const props = defineProps<{
  initial: Profile
  save: (values: FormSubmitValues<Profile>) => Promise<void>
}>()

const { defineField, bindField, errors, handleSubmit, isSubmitting } = useForm({
  initialValues: props.initial,
})

const [email, emailAttrs] = defineField('email', {
  required: true,
  schema: z.string().email('请输入正确的邮箱'),
  validateOn: 'blur',
})
const subscription = bindField('subscribed', {
  valueProp: 'checked',
  trigger: 'change',
  getValueFromEvent: event => ((event as Event).target as HTMLInputElement).checked,
})
const submit = handleSubmit(values => props.save(values))
</script>

<template>
  <form :aria-busy="isSubmitting" @submit.prevent="submit">
    <label>邮箱 <input v-model="email" v-bind="emailAttrs" /></label>
    <span role="alert">{{ errors.email?.[0] }}</span>
    <label><input type="checkbox" v-bind="subscription" />接收通知</label>
    <button type="submit">保存</button>
  </form>
</template>
```

- 用 `initialValues` 提供一次性初始值。若数据由宿主管理，使用 `useForm({ values: valuesRef })`，支持 Vue ref、shallowRef 和可写 computed。两种入口选一个。宿主可替换整个对象，普通 ref 也支持响应式嵌套修改。shallowRef 请使用整体替换。
- 使用 `useForm({ values, fields })` 声明配置表单，模板写 `<ConfigForm :form="form" />`。在同一实例上绑定手写字段可共享值、错误、行身份与提交锁。只在 setup 中创建一次表单，避免在 render 函数里反复创建。
- 包级 `defineField` 声明配置节点。`form.defineField` 绑定现有节点，也可以直接注册根字段。配置树通过 `fields` 数组或 getter 传入，同名根字段只注册一次。配置异步补载时，手写根字段按模型键保留当前值、交互状态和重置基线。
- 同名根字段上的手写规则优先于配置节点，省略或传入 `undefined` 保留已有规则，显式 `false` 可以关闭布尔规则。通过 `form.updateValueSchema(schema)` 刷新编译结果时，表单保留手写根字段及其重置基线。省略参数时从当前字段树推导作用域。表单比较合并后的生效规则，校验器和条件函数按引用比较。动态配置请复用未变的函数，避免中断正在进行的校验和提交。
- `defineField` 的第二项提供失焦事件、ARIA 和联动属性。值只由 `v-model` 更新。`bindField` 返回完整绑定，直接使用 `v-bind`，默认采用 `modelValue`、`update:modelValue` 和 `blur`。两种方法都支持自定义 `blurTrigger`。没有启用 blur 校验时，失焦只标记 touched，保留已有错误和进行中的 change 校验。
- 嵌套字段使用 `listFieldInstances(nodeId)` 返回的 `address`。例如 `defineField(item.address)` 绑定该实例，`errors.value[item.instanceKey]` 查询它的错误。每个数组内的 `itemKey` 和行对象引用必须唯一。重复身份会阻断提交，读取数据时会抛出错误。行重排保留原绑定，删除行后旧事件不再写入。行校验规则在配置节点上声明。
- `values`、`errors`、`issues`、`meta`、`isReadonly`、`isSubmitting` 和 `isValidating` 是只读计算属性。`values` 中的对象与数组也以只读视图提供。使用绑定、`setValues`、`applyValuePatch` 和 `resetForm` 更新表单。
- 字段的 Zod 输出类型须与 validator 的输入类型一致。隐藏或禁用字段可能不参与提交，`transform` 也可能改变字段类型。`onSubmit` 和 `handleSubmit` 回调使用 `FormSubmitValues<T>`，读取时按业务规则检查字段及类型。`handleSubmit(save)` 与 `handleSubmit()` 复用同一提交锁和生命周期。指定 `save` 时，本次调用用它替代 `onSubmit`。
- 在 Vue 组件或 `effectScope()` 中，作用域结束时自动销毁表单并取消校验。没有活动作用域时，使用完毕后调用 `form.dispose()`。销毁后，迟到的失焦事件会被忽略，增删、复制和移动行会抛出已销毁错误。

## 配置字段

```ts
import { defineFields } from '@moluoxixi/config-form-headless'
import { h } from 'vue'
import { z } from 'zod'

interface UserForm {
  name: string
  locked: boolean
}

const { defineField } = defineFields<UserForm>()
const fields = [
  defineField({
    id: 'name',
    component: 'input',
    extensions: { 'acme.designer': { setter: 'text' } },
    field: 'name',
    label: '姓名',
    required: true,
    schema: z.string().trim().min(2, '姓名至少 2 个字符'),
    validateOn: ['blur', 'change'],
    readonly: values => values.locked,
    readonlyRender: ({ value }) => h('strong', String(value || '-')),
  }),
]
```

`extensions` 会保留在字段、容器、slot 和 readonly context 中，但不会自动传给真实组件或 DOM。需要持久化的扩展值应保持 JSON 可序列化并使用业务命名空间。

## 组件物料注册

适配器可以在构建期扫描同名物料文件，再把普通模块映射交给 Headless 注册器。注册器校验文件名与声明名、拒绝重复或危险名称，并按 `order` 和名称稳定排序；它本身不依赖 Vite。

```ts
import { createConfigFormComponentRegistry, defineConfigFormComponentMaterial } from '@moluoxixi/config-form-headless'
import { markRaw } from 'vue'
import MyInput from './MyInput.vue'

const modules = {
  './materials/text.ts': defineConfigFormComponentMaterial({
    name: 'text',
    order: 10,
    value: { component: markRaw(MyInput) },
  }),
}

const components = createConfigFormComponentRegistry(modules)
```

## 状态与提交

`useForm` 返回的 `getValues()` 提供独立快照。模板读取 `values`、`errors`、`issues` 和 `meta`。用 `setValue`、`setValues` 修改数据，`validate`、`validateField` 执行校验，`clearValidate` 清空校验结果，`resetForm` 恢复基线。

`setErrors` 原子替换服务端错误，并使旧的异步校验失效。相同错误不会重复通知。提交前钩子或标记触达时收到的服务端错误也会阻止本次保存。

同一字段的新校验会取消旧请求，其他字段的独立校验继续执行。整表校验会取代在途的字段校验。在整表校验及其钩子等待期间，`setErrors`、清空校验或新的有效校验会使旧结果失效，即使值未改变也不会启动保存。提交校验已覆盖当前字段时，控件自动失焦只标记触达。显式调用 `validateField` 或 `validateInstance` 仍按指定时机执行。

`dirty` 记录当前值是否偏离基线，`setTouched` 可按全部或指定字段设置触达状态。提交时先标记可交互字段，再按最新动态条件校验和过滤。普通失焦和输入校验受 `validateOn` 控制，提交校验始终启用。

## Readonly

本版不单独暴露 `readPretty`。`readonly` 表示完整展示态：不渲染或绑定编辑组件、跳过校验、仍保留提交值。展示函数优先级为字段 `readonlyRender`、表单 `readonlyRender`、内置原始值展示。

## 本版边界

字段的 `field` 指向所属作用域的键。容器可用 `valueScope: { kind: 'object', field: 'profile' }`
或 `valueScope: { kind: 'array', field: 'items', itemKey: 'id' }` 管理嵌套对象和数组；子节点通过
`slots` 配置。`listRows`、`insertRow`、`removeRow`、`moveRow` 及实例级值与校验 API 使用稳定
行身份，不能把数组索引当作节点身份。每个配置节点仍需唯一、稳定的 `id`。

不包含异步 reaction、任意脚本表达式或远程 DSL。同步 reaction 的条件、effect 和纯 reducer
由 Core 提供，Headless 接入模型、校验和渲染投影。跨字段校验使用
`validator(value, values)`；Zod 解析结果用于后续 validator，提交值转换需显式配置 `transform`。
