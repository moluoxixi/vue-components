# AI Chat

`@moluoxixi/ai-chat` 提供 Vue 对话组件、队列、会话存储接口和结构化流事件。业务方提供发送函数、消息上下文及审批逻辑。

## 接入

| 入口                           | 提供的能力                                                 |
| ------------------------------ | ---------------------------------------------------------- |
| `@moluoxixi/ai-chat`           | Vue 组件、会话和队列 composable                            |
| `@moluoxixi/ai-chat/protocol`  | 消息、附件、引用、批注、模型、工具、计划类型和 NDJSON 读取 |
| `@moluoxixi/ai-chat/server`    | AI SDK 服务商配置、可用模型发现、多模态内容和运行事件转换  |
| `@moluoxixi/ai-chat/style.css` | 独立样式入口                                               |

先在宿主入口导入 `@moluoxixi/ai-chat/style.css`。将 `ChatComposer` 的提交事件接到 `useChatQueue`。每次执行用新的运行 ID 和 `AbortController`。服务端按行返回 JSON，浏览器调用 `readChatEvents` 读取并用 `applyChatProgress` 更新当前消息。服务端还应提供明确的完成事件，客户端收到后再结束当前轮次。连接中断时调用 `finishChatProgress` 标记尚未完成的任务，保留消息供手动重试。

`ChatThread` 支持 `empty`、`turn`、`tool` 和 `annotation` 插槽。业务审批和撤销通过 `turn` 插槽接入。批注和引用使用业务方定义的 `target`，定位动作由宿主完成。附件随请求发送，图片只在模型支持时可用。

将 `ChatApprovalPicker` 放进 `ChatComposer` 的 `start` 插槽。传入 `label`、`v-model` 和带有 `value`、`label`、`description` 的选项。宿主保存用户选择，校验业务操作并决定如何审批或应用。

`useChatSessions` 接受 `ChatStorage` 的 `read` 和 `write` 方法。宿主选择内存或持久化实现，并在草稿、队列或对话变化后调用 `save`。可用 `serialize` 限制保存范围。恢复后，执行中的消息以已停止状态出现，待办由用户决定何时继续。ConfigForm 恢复草稿、批注、附件、历史及待办。基准页面一致时会恢复待审批提案，用户须重新查看对照后批准。已保存在项目里的修改以项目版本为准。

`ChatHistory` 通过 `archive(id, archived)` 请求归档或恢复，通过 `remove(id)` 请求删除。宿主可调用 `useChatSessions` 提供的 `setArchived` 或 `remove`，再保存会话状态。

`buildChatHistory` 读取会话摘要覆盖范围之后的原始问答。服务端的 `prepareChatHistory` 在历史超出估算预算时先摘要较早问答，保留近期原文，并回传摘要及覆盖到的消息 ID。宿主将其保存到会话的 `historySummary`，原始消息仍供查阅和重试。

`ChatThread` 的容器需要可计算的高度。消息达到 40 轮后采用可变高度虚拟滚动。手动上滑时暂停跟随，可点击向下箭头返回最新消息。

`ChatWorkspace` 提供 `bottom` 和 `page` 两种布局。宿主通过 `v-model:layout` 和 `v-model:collapsed` 接收切换和收起操作，把 `ChatThread` 放入默认插槽，把队列和输入框放入 `footer` 插槽。用 `title`、`context` 和 `actions` 插槽放置会话切换、审批提醒和批注控件。

```vue
<ChatWorkspace
  v-model:layout="layout"
  v-model:collapsed="collapsed"
  :busy="running"
  :status="agentStatus"
  :has-history="turns.length > 0"
>
  <template #title>
    <ChatHistory :sessions="sessions" :active-id="activeId" :trigger-label="sessionTitle" @create="createSession" @select="selectSession" @archive="archiveSession" @remove="removeSession" />
  </template>
  <ChatThread :turns="turns" />
  <template #footer>
    <ChatComposer v-model="draft" :busy="running" :queued="running" @submit="send" />
  </template>
</ChatWorkspace>
```

将 `ChatWorkspace` 放在具有定位和高度的工作区容器中。底部模式浮在容器上方，`--chat-bottom-width` 和 `--chat-dock-gap` 控制宽度与留边。记录可展开或拖动调整高度，发送消息时自动展开。整页模式占满宿主分配的区域，使用 `--chat-lane-width` 调整消息及输入区宽度。两个模式保持同一个 `ChatWorkspace` 实例，会话和输入由宿主继续持有。

将 `ChatAnnotations` 放进 `ChatComposer` 的 `before` 插槽。组件以计数按钮展开待发送批注，向宿主发出 `edit`、`locate` 和 `remove` 事件。`edit` 同时提供批注和用于定位编辑器的元素。宿主把 `ChatAnnotationEditor` 锚定到元素、画布选区或计数按钮，并在确认后更新会话草稿。ConfigForm 的选区、画布编号和定位由工作台的 `CanvasAnnotationLayer` 提供，其他宿主可传入自己的批注对象。

主题通过 `--chat-surface`、`--chat-inset`、`--chat-text`、`--chat-muted`、`--chat-line`、`--chat-accent` 和 `--chat-danger` 自定义。宿主可自行摆放历史、模型菜单和输入区域。

## 模型配置

在服务端调用 `configuredChatProviders(env, prefix)`。单模型配置使用 `<PREFIX>_API_FORMAT`、`<PREFIX>_MODEL`、`<PREFIX>_API_KEY` 和可选的 `<PREFIX>_BASE_URL`。支持 `openai-responses`、`openai-chat-completions`、`anthropic-messages` 和 `gemini`。多服务商配置使用 `<PREFIX>_PROFILES`，值为包含 `id`、`format`、`model`、`apiKey` 以及可选 `baseURL`、`label` 的 JSON 数组。

`createChatModelRegistry` 查询服务商的模型目录。UI 仅取得公开的服务商信息、Base URL、模型能力和可选思考强度。模型能力按已知系列识别，可用 `ChatProviderConfig.capabilities` 声明服务端默认模型的能力。服务商目录不可用时显示服务端配置的模型。密钥和服务商请求留在服务端。

## 示例和检查

在仓库根目录运行：

```sh
pnpm exec turbo run build --filter=@moluoxixi/ai-chat-component-example
pnpm --filter @moluoxixi/ai-chat test
pnpm --filter @moluoxixi/ai-chat typecheck
```

启动独立的 [组件示例工作区](../../playgrounds/ai-chat-component-example)：

```sh
cd playgrounds/ai-chat-component-example
node --env-file=/absolute/path/to/local-model.env node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5186 --strictPort
```

示例读取 `EXAMPLE_AI_*` 或已有的 `CONFIG_FORM_AI_*` 服务端配置。它从真实 `CopyText` / `HeadlessCopyText` Props 的 TypeScript AST 读取清单。模型填写校验过的组件属性，对话右侧展示可操作的组件及独立 Vue 源码。该示例的 API 由 Vite 开发服务提供。

## 技术选择

- 使用 [Vercel AI SDK](https://ai-sdk.dev/docs/ai-sdk-ui/chatbot-tool-usage) 的服务商、工具、流式文本和用量回调。前端使用同一套领域无关的事件协议承载轻量文本流和以业务对象为结果的提案流。`@ai-sdk/vue` 的会话状态与这两个业务已验证的中断、真实引导和审批周期重叠，本次未引入。
- 使用 MIT 许可的 [Markstream](https://github.com/Simon-He95/markstream-vue/) 处理未闭合的 Markdown、表格和代码围栏。渲染器按需加载。HTML 按文字转义。支持的代码围栏闭合后才加载高亮核心和对应语法，加载过程中可阅读和复制源码。
- 使用 MIT 许可的 [TanStack Vue Virtual](https://tanstack.com/virtual/latest/docs/framework/vue/vue-virtual) 测量长对话的动态行高。短对话按普通列表渲染。
