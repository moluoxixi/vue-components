# @moluoxixi/config-form-source

ConfigForm Studio 的单向源码交付包。它提供两种彼此独立的源码文件集：

- `generateVueSource` 默认生成直接使用 Vue、Vue Router 与目标 UI 组件的原始工程源码，
  不依赖 ConfigForm；页面、Dialog/Drawer、校验和本地 Demo 交互都是可直接修改的应用代码。
- `generateConfigFormBindings` 生成通过公开 ConfigForm adapter、Headless model 与配置绑定
  组合 Surface 的配置源码，入口是 `src/bindings.ts`。它不生成 App、main、router、页面
  历史、浮层宿主或 session reducer，应用编排由接手代码的程序员负责。

两种产物都不会生成 `src/runtime/**`，也不会复制 Compiler、Prototype Runtime、session
reducer、通用 overlay host、事件注册表或业务函数桩。生成结果是单向交付物，编辑后的
源码不回导 Studio。

## 安装

```bash
pnpm add @moluoxixi/config-form-source
```

只使用 Generator 时不需要浏览器或 DOM。使用 Viewer 的应用还需提供 Vue 3：

```bash
pnpm add vue
```

## Generator

### 直接从项目配置生成 Vue 源码

`generateProjectSource` 接受当前项目对象、项目 transfer 或它们的 JSON 文本。它完成
文档校验、可选的 Surface 依赖提取、编译和源码生成，宿主不需要自行构造 compilation：

```ts
import type { SourceProjectPreset } from '@moluoxixi/config-form-source/generator'
import { generateProjectSource } from '@moluoxixi/config-form-source/generator'

// preset 由宿主提供：registry 是组件契约快照，componentResolver 是纯源码组件映射。
declare const preset: SourceProjectPreset
declare const projectJson: string

const result = await generateProjectSource({
  project: projectJson,
  preset,
  styleTarget: 'tailwind-v4',
})

if (!result.success) {
  throw new Error(JSON.stringify(result.diagnostics))
}

console.log(result.data.entry, result.data.files)
```

`surfaceId` 可限制为一个 Surface 及其引用的页面、浮层、数据和资源，项目封面同时保留。
单独导出 Dialog/Drawer 时补入独立的宿主页面，且不会覆盖同名资产。
`selectProjectSourceDocument(project, surfaceId)` 公开同一份校验与依赖提取，供宿主在
生成前展示选中的配置和资产。

完整项目 transfer 自带 embedded bytes，无需额外 reader；裸 `ProjectDocument` 含
embedded 资源时必须传入 `resourceReader`，缺失或内容损坏时返回诊断，不会返回部分源码。
此入口不初始化浏览器、Repository、IndexedDB 或设计器，也不发起 URL 资源网络请求。

当前 `preset` 是注入的对象，不接受 `'element-plus'` 等预设名称。纯数据内置 preset、CLI、
本地共享工作区与 MCP 分别由 [Studio](../studio/README.md) 与 [Local](../local/README.md) 提供。

### 从已有 compilation 生成源码

```ts
import { generateConfigFormBindings, generateVueSource } from '@moluoxixi/config-form-source/generator'

const rawSource = await generateVueSource({
  compilation,
  componentResolver,
  resourceReader,
  styleTarget: 'tailwind-v4',
})

const configBindings = await generateConfigFormBindings({
  compilation,
  componentResolver,
  bindingResolver,
  resourceReader,
  styleTarget: 'tailwind-v4',
})
```

`styleTarget` 是 Source 调用级选项，只接受 `css | tailwind-v4`，省略时保持现有 CSS
输出。它不写入 ProjectDocument、Canonical IR 或 Registry fingerprint。Tailwind v4
Raw 工程使用官方 Vite 插件和可静态扫描的完整 utility；ConfigForm binding 只通过
公开 attrs 与生成器拥有的外围结构输出 class，不要求 Runtime 或 Provider adapter
依赖 Tailwind。连续数值和精确响应式值仍使用受控 CSS 变量或 inline style。

`SourceComponentResolver` 由 Studio 组合根根据锁定的 adapter 身份提供组件 import、
目标 UI 包、样式，以及 Material 语义触发器到 provider 事件/listener prop 的固定投影。
Raw 输入只接收这个 resolver，不感知 ConfigForm binding。`SourceConfigFormBindingResolver`
独立提供公开适配器、`useForm` 导入和样式依赖，仅在调用 `generateConfigFormBindings` 时传入。
绑定页面和浮层各自持有表单。交互校验通过后，生成的处理器读取当前 `props.actions` 执行宿主动作。语义投影只用于生成代码，不是事件编辑或
事件转发：普通激活不携带组件参数，row/item 激活只读取 provider 明确声明的一个 item
参数。

resolver 返回的组件、Binding 与样式裸包导入都必须在对应 `dependencies` 中声明可发布
版本；缺失声明会在生成阶段 fail closed，而不是把错误推迟到导出工程安装时。Raw 项目
的运行依赖严格限制为 `vue`、`vue-router`、当前 resolver 的一个目标 UI 包，以及
Tailwind Raw 校验需要的 `zod`。生成源码与清单仍禁止 `@moluoxixi/*` 和
`@config-form/*`，因此导出工程可以脱离 Studio 独立维护。
`SourceResourceReader` 只读取指定 project/resource/hash 的 embedded bytes。Generator
自己校验长度与 SHA-256，并以 canonical base64 输出 binary 文件。URL Resource 保持
静态引用，不读取 bytes，也不发起网络请求。

Generator 会在组装文件前严格解析并预编译每个 Canonical RuleSet v2。Raw 为每个
Surface 生成一个可读的 `validation.ts`，其中保留 `demoFieldRuleSets` 和可编辑的
`demoFieldSchemas`；Tailwind Raw 通过 `zod.safeParse` 执行基础规则，跨字段 compare
仍在字段 validator 中使用当前 values 执行。CSS Raw 保留零运行时依赖的直接校验函数。
Required/Required message 来自字段一级合同，动态 Required 在 Surface 中覆盖静态基线；
`validateOn` 继续控制 change、blur 和 submit 调度。非法规则、非法正则/日期/类型或
custom validator 会让对应 API fail closed，不返回部分文件集。ConfigForm binding 则保留
RuleSet v2 配置编译以及字段级 Required，不复制运行核心。初始值只从
Canonical scoped fields/value scopes 建立，不猜测空值或 provider 默认值。嵌套 scope 的
初始值和字段渲染会保留；如果交互需要当前生成器尚未提供的 address-scoped 联动、投影或
结果写回，生成同样 fail closed，避免把不同数组行错误地合并到 root values。

成功结果分别是 `RawSourceFileSetV1` 与 `ConfigBindingFileSetV1`。两者都包含稳定排序、
安全项目相对路径的 text/binary 文件，以及指向现有文本文件的 `entry`。任一解析或资源
校验失败都会返回 diagnostics，不会返回部分文件集。

## Viewer

```vue
<script setup lang="ts">
import { ref } from 'vue'
import { ConfigFormSourceViewer } from '@moluoxixi/config-form-source/viewer'
import '@moluoxixi/config-form-source/viewer/style'

const selectedPath = ref(fileSet.entry)
</script>

<template>
  <ConfigFormSourceViewer v-model:selected-path="selectedPath" :files="fileSet" theme="dark" />
</template>
```

Viewer 只负责左侧文件树和右侧只读源码展示；窄屏使用 tree/code 切换。`selectedPath`
是必填受控状态，binary 文件不会初始化 Monaco。弹窗、刷新、复制、下载、ZIP、通知和
持久化由宿主应用负责。

## 公开入口

- `@moluoxixi/config-form-source`：DOM-free Generator 合同与实现。
- `@moluoxixi/config-form-source/generator`：显式 Generator 入口。
- `@moluoxixi/config-form-source/viewer`：只读 Vue Viewer。
- `@moluoxixi/config-form-source/viewer/style`：Viewer 样式。

## 验证

```bash
pnpm --filter @moluoxixi/config-form-source test
pnpm --filter @moluoxixi/config-form-source typecheck
pnpm --filter @moluoxixi/config-form-source build
```
