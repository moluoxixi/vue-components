# @moluoxixi/config-form

Vue 3 配置化表单。ConfigForm 负责预处理字段，ConfigFormRenderer 和手写模板共享同一个 `useForm` 实例。生产 Runtime 保持独立，Studio UI 设计工具的定位见 [产品文档](../docs/product.md)。

手写模板可直接从本包导入 `useForm`。用 `defineField` 配合 `v-model`，或用 `bindField` 提供完整控件绑定。详见 [Headless 组合式 API 示例](../headless/README.md#在手写模板里使用-useform)。

## 使用

字段支持 `description`、`help` 和 `warning`，支持文本通过 `aria-describedby` 关联到控件。
`density="compact"` 默认使用 8px 间距，舒适模式为 16px，显式 `gap` 优先。
Renderer 及两个 UI adapter 支持 `errorSummary`、`errorSummaryLabel`、`focusFirstError`
（默认开启）、`loadingText`、`validatingText` 和 `stickyActions`。首次错误定位按实例寻址，
适用于重复字段；expose 的 `scrollToFirstError()` 也可由宿主主动调用。

`actions` 插槽提供 `model`、`meta`、`validating`、`submit()` 和无参
`resetForm()`，可以直接接按钮事件；开启 `stickyActions` 后操作区随长表单保持可见。
`form.isSubmitting` 包括保存回调返回的 Promise，`validating` 仅表示字段校验正在进行。

```vue
<script setup lang="ts">
import { shallowRef } from 'vue'
import { ConfigForm } from '@moluoxixi/config-form'
import { defineFields, useForm } from '@moluoxixi/config-form-headless'
import { ElInput } from 'element-plus'
import { createElementPlusPlugin } from '@moluoxixi/config-form-plugin-element-plus'

const values = shallowRef({ name: '' })
const { defineField } = defineFields<typeof values.value>()
const fields = [
  defineField({ id: 'name', field: 'name', component: ElInput, label: '姓名', required: true, validateOn: ['blur'] }),
]
const runtime = { plugins: [createElementPlusPlugin()] }
const form = useForm({ values, fields })
</script>

<template>
  <ConfigForm :form="form" :runtime="runtime" />
</template>
```

## 表单实例

在组件 setup 中调用一次 `useForm({ values, fields })`，通过 `:form="form"` 把实例交给渲染器。手写控件可以直接使用同一实例的 `defineField` 和 `bindField`。一个实例同时连接一个渲染器，切换表单时可替换整个实例。

- 由表单管理值时传 `initialValues`。由宿主管理时传 `values`，类型为 Vue 的 ref、shallowRef 或可写 computed。宿主可直接替换 `values.value`，shallowRef 使用整体替换。
- 动态字段通过 `fields: () => fields.value` 提供。表单级只读、已编译的值作用域和联动投影分别由 `useForm` 的 `readonly`、`valueSchema`、`reactionProjection` 提供。视图卸载时仅断开订阅。
- 将 `defaultValues` 传给 `useForm` 设置重置基线。用 `form.resetForm()` 重置，`form.setValues()` 更新字段，`form.validate()` 校验。保存回调可传给 `useForm({ values, onSubmit })`，也可以调用 `form.handleSubmit(save)` 创建事件处理器。
- 组件 ref 通过 `.form` 访问同一实例。组件的 `submit()` 额外负责错误定位，`scrollToField()`、`scrollToFirstError()` 和数据源方法仍属于渲染器。
- `change`、`fieldChange`、`metaChange`、`errorsChange`、`submit` 和 `error` 是通知事件，无需在事件中把值写回原 ref。
- 使用 `ConfigFormRenderer` 时可以直接订阅这些事件。监听器支持动态替换和移除，`.once` 由 Vue 负责去重。自定义适配器仅需转发订阅的事件，`createConfigFormRendererExpose(rendererRef)` 只代理公开方法。

## 两个入口

- `ConfigFormRenderer` 消费 Headless 字段节点，提供原生 form、响应式 Grid/Flex、ARIA、嵌套 slots、readonly、校验和 reaction。
- `ConfigForm` 在渲染时执行 `runtime.plugins`，合并组件绑定默认值、转换字段、解析嵌套节点，并将 readonly adapter 接为字段 `readonlyRender`。它没有第二套状态机。

所有节点必须有稳定 `id`。组件与 slot 函数使用 Vue/Headless 当前合同；slot 上下文包含 `model`、`meta`、`slotProps`，字段 slot 另有 `field`、`value`、`setValue`。

## 代码态组件事件

复杂组件事件直接使用普通 Vue listener，写在宿主运行时 config 的 `props.onX` 中：

```ts
const fields = [
  defineField({
    id: 'save',
    component: 'ElButton',
    props: {
      onClick: () => saveDraft(),
    },
  }),
]
```

字段值事件会先完成 Runtime 写值与 blur 校验记账，再调用同一事件上的宿主 listener。listener 的同步异常和 Promise rejection 交给 Vue 的正常错误处理。Design mode 在 Renderer 内部直接阻断组件交互，不向 Designer 传递事件名或参数。

不存在组件事件总线、事件转发、动作注册器或 handler registry。Designer JSON、ProjectDocument、Preview transport 和 Source generator 都不承载函数；工程师在宿主 Vue/TypeScript 中把 handler 与静态配置组合后交给 Runtime。

## 插件配置

`runtime` 接受 `FormRuntimeOptions`，可配置 `components`、`plugins` 与 `readonlyAdapters`。`getDefaultField`、`transformField` 只处理字段配置，不拥有表单值、校验队列或提交行为。字段显式配置优先于注册默认值；未知组件 key、重复插件名及冲突注册会抛出带 code/context 的 `ConfigFormError`。

仅用于组件映射、事件和只读展示的插件可以传给组件的 `runtime`。如果插件生成默认值、业务规则或嵌套字段，在创建表单时完成预处理，避免挂载视图改变业务状态。每个插件只配置一次。

```ts
import { useForm } from '@moluoxixi/config-form'
import { createFormRuntime, projectRuntimeFields } from '@moluoxixi/config-form/plugins'

const runtime = createFormRuntime({ plugins: [businessPlugin] })
const form = useForm({ values, fields: projectRuntimeFields(fields, runtime) })
```

渲染时传入 `<ConfigForm :form="form" />`。需要动态替换配置时，给 `fields` 传入读取响应式配置的 getter。

## 样式与验证

默认命名空间为 `mx-config-form`，默认 columns/fieldSpan 为 24、gap 为 16px。布局规则来自 Core，Designer、Renderer 与 Source 共用。

```ts
import '@moluoxixi/config-form/styles'
```

```bash
pnpm --filter @moluoxixi/config-form test
pnpm --filter @moluoxixi/config-form typecheck
pnpm test:config-form-packages
```
