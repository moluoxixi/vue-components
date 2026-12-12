# Component Intelligence

从 Vue 3 项目的源码发现组件，提取 Props、Events、Slots、Expose、公共导出、类型定义和真实使用证据。CLI、TypeScript API 和 MCP 查询同一份索引。分析依赖 Vue Language Tools、TypeScript 和 Vue 编译器，无需模型、浏览器或 Storybook。

图形化项目浏览、示例资产和 AI 助手由独立的本地 [Component Intelligence 工作台](../component-intelligence-workbench/README.md) 提供。

## 安装和运行

需要 Node.js 22.6 或更高版本。工作区开发可直接构建并运行 CLI。

```bash
pnpm --filter @moluoxixi/ai-doc-assistant build
node packages/ai-doc-assistant/dist/cli.js --help
```

发布后可通过 `pnpm add -D @moluoxixi/ai-doc-assistant` 安装，并使用 `pnpm exec component-intelligence` 调用。npm 包名沿用既有名称。

以下命令以仓库根目录为起点。将 `--root` 指向要分析的项目。Monorepo 子包可用 `--workspace` 指定允许解析依赖的外层目录。

```bash
node packages/ai-doc-assistant/dist/cli.js scan --workspace . --root packages/components --json
node packages/ai-doc-assistant/dist/cli.js search 'CopyText text' --workspace . --root packages/components
node packages/ai-doc-assistant/dist/cli.js props CopyText --workspace . --root packages/components --json
node packages/ai-doc-assistant/dist/cli.js export CopyText --workspace . --root packages/components --out copy-text.json
node packages/ai-doc-assistant/dist/cli.js validate copy-text.json
node packages/ai-doc-assistant/dist/cli.js schema > component-manifest.schema.json
```

| 命令                                                        | 用途                                                                             |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `scan [--force]`、`refresh`、`info`                         | 首次扫描、刷新索引、查看框架与解析统计                                           |
| `list`、`search <词组>`                                     | 按名称、描述、标签、导出名和 Prop 名查询。支持 `--visibility`、`--format` 和分页 |
| `show <组件>`、`props`、`events`、`slots`、`exposed`        | 查询完整组件或单个 API 区段                                                      |
| `type <类型> [--component <组件>]`                          | 查询定义原文、泛型、继承和引用                                                   |
| `examples <组件>`、`example <组件> <示例 ID>`               | 查询真实用例及精确源码                                                           |
| `relations <组件>`、`diagnostics [组件]`                    | 查询导出和组件关系，定位缺失或失败                                               |
| `export [组件] [--out <文件>]`、`schema`、`validate <文件>` | 导出全量或单组件 JSON，输出 Schema，验证数据与引用                               |
| `mcp --root <允许访问的目录>`                               | 启动 stdio 或 Streamable HTTP 服务                                               |

组件和类型同名时，查询会列出候选 ID。列表类命令支持 `--offset` 和 `--limit`。CLI 默认使用系统用户缓存目录中的 `component-intelligence`，可用 `--cache-dir` 指定。首次扫描后，查询读取同一项目的最新已发布索引。编辑源码后执行 `refresh`。

## TypeScript API

```ts
import { ComponentKnowledge, componentManifestJsonSchema, validateManifest } from '@moluoxixi/ai-doc-assistant'

const knowledge = new ComponentKnowledge({ root: '/path/to/workspace' })
const project = 'packages/ui'

knowledge.scanProject(project)
const { items } = knowledge.searchComponents('CopyText', project, { limit: 5 })
const { component, types } = knowledge.getComponent(items[0].id, project)
const { json } = knowledge.exportManifest(project, component.id)
validateManifest(JSON.parse(json))
const schema = componentManifestJsonSchema()
```

`ComponentKnowledge` 还提供 `refreshProject`、`getProjectInfo`、`listComponents`、`componentApi`、`getTypeDefinition`、`listExamples`、`getExample`、`getRelations`、`getDiagnostics` 和 `getManifest`。传入 `cacheDirectory` 时可跨进程复用索引。`@moluoxixi/ai-doc-assistant/api-contract` 同时提供 VitePress 表格投影与 `documentationFeed`。后者校验工作台交付给文档的 `component-intelligence.delivery.json`（版本 1），包含组件可见性和选定的示例版本，独立于源码 Manifest。

## Manifest 1.0.0

`schema` 命令和 `componentManifestJsonSchema()` 输出完整的 JSON Schema 2020-12。实现用同一组可执行结构校验 Manifest 和 MCP 输出，并额外检查组件 ID、类型引用及作用域一致性。

| 字段                                  | 内容                                                                         |
| ------------------------------------- | ---------------------------------------------------------------------------- |
| `schemaVersion`、`scope`              | 格式版本，以及项目或单组件导出的范围                                         |
| `project`、`framework`                | 项目根、框架与版本范围、TypeScript 配置、路径别名及识别证据                  |
| `components[]`                        | 稳定 ID、名称来源、源码格式与范围、所属包、可见性、描述和标签                |
| `components[].exports[]`              | 导出名、入口、公开导入路径、条件和可追溯的 re-export 链                      |
| `props`、`events`、`slots`、`exposed` | 类型树、声明来源、可确认的默认值、参数与作用域                               |
| `types[]`                             | 去重的定义，包含原文、字段、泛型约束、继承和引用。组件可通过类型 ID 查询闭包 |
| `examples[]`、`dependencies[]`        | 可定位到实际语法节点的用例、导入、渲染、组合及显式 `$attrs` 转发             |
| `extraction`、`diagnostics`           | 内容指纹、编译器版本、时间、解析状态、缺失项和带原因的诊断                   |

源码路径相对项目根目录，行号和列号从 1 开始，偏移以 UTF-16 代码单元计，从 0 开始，结束位置为开区间。允许的工作区内的共享类型可使用相对项目根的上级路径。无证据的描述和默认值为 `null`。对外路径有明确的包入口证据时才填入 `importPath`。无法确认的可见性为 `unknown`，解析信息不全时记录 `partial` 与缺失项。

## MCP

stdio 由客户端启动，标准输出用于 MCP 消息。Streamable HTTP 服务监听 `/mcp`。两种传输均由 MCP TypeScript SDK v2 提供，支持 `2026-07-28` 和使用 `initialize` 的客户端。[协议版本](https://modelcontextprotocol.io/docs/2026-07-28/learn/versioning) · [SDK 传输](https://ts.sdk.modelcontextprotocol.io/v2/serving/http.html)

```toml
[mcp_servers.component_intelligence]
command = "node"
args = [
  "/absolute/path/vue-components/packages/ai-doc-assistant/dist/cli.js",
  "mcp",
  "--root",
  "/absolute/path/vue-components"
]
tool_timeout_sec = 90
```

也可使用 Codex CLI 注册 stdio 服务。

```bash
codex mcp add component_intelligence -- node /absolute/path/to/dist/cli.js mcp --root /absolute/path/to/workspace
codex mcp list
```

HTTP 启动命令和 Codex 配置如下。[Codex MCP 配置](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)

```bash
node packages/ai-doc-assistant/dist/cli.js mcp --root /absolute/path/to/workspace --transport http --port 7337
```

```toml
[mcp_servers.component_intelligence_http]
url = "http://127.0.0.1:7337/mcp"
tool_timeout_sec = 90
```

两个配置示例可独立使用。HTTP 默认绑定回环地址并校验 Host 和 Origin。服务化接入可在回环地址前部署 TLS 反向代理。使用非回环 `--host` 时，服务要求 `COMPONENT_INTELLIGENCE_MCP_TOKEN`，Codex 对应设置 `bearer_token_env_var`。MCP 工具只读取启动时允许的工作区，越界路径和越界软链接会被拒绝。索引默认在内存中，`--cache-dir` 可启用持久化。导出工具返回 JSON 文本供客户端保存。

### 工具清单

所有工具均公开输入及输出 Schema。下表中的 `project` 可省略，默认使用服务根目录。组件参数接受稳定 ID、唯一名称或唯一导出名。列表类工具可传 `offset`、`limit`。

| 工具                       | 参数                                 | 结构化返回                                |
| -------------------------- | ------------------------------------ | ----------------------------------------- |
| `scan_project`             | `project?`、`force?`                 | 项目、框架、统计、增删改及复用记录        |
| `refresh_project`          | `project?`                           | 同上，按当前内容刷新                      |
| `get_project_info`         | `project?`                           | 项目、框架、分析指纹及统计                |
| `list_components`          | `project?`、`visibility?`、`format?` | 分页组件摘要                              |
| `search_components`        | `query`、同列表筛选项                | 匹配组件摘要                              |
| `get_component`            | `component`、`project?`              | 组件、类型定义及诊断                      |
| `get_component_props`      | `component`、`project?`              | Props、类型定义、证据和解析状态           |
| `get_component_events`     | `component`、`project?`              | Events、参数、类型定义和证据              |
| `get_component_slots`      | `component`、`project?`              | Slots、作用域参数、类型定义和证据         |
| `get_type_definition`      | `type`、`component?`、`project?`     | 定义、引用闭包及反向引用                  |
| `list_component_examples`  | `component`、`project?`              | 示例 ID、证据和实际使用的属性、事件及插槽 |
| `get_component_example`    | `component`、`exampleId`、`project?` | 示例及精确源码片段                        |
| `get_component_relations`  | `component`、`project?`              | 导出、依赖、反向引用和用例                |
| `get_manifest`             | `project?`、`component?`             | 全量或单组件 Manifest                     |
| `get_analysis_diagnostics` | `project?`、`component?`             | 分页诊断                                  |
| `export_manifest`          | `project?`、`component?`             | Schema 版本、文件名、媒体类型和 JSON 文本 |

## 实现与能力边界

- `src/core/analysis/services` 负责文件快照、TypeScript 配置、组件发现、导出追踪、类型抽取、真实用例和查询。SFC 脚本和模板来自 Vue 编译器。Props、Events、Slots 与组件实例类型使用 `vue-component-meta` 3.1.8。TypeScript 类型对象补充联合类型、泛型、定义与循环引用，AST 补充导出链、源码位置和模板用例。Manifest 由 `schemas` 定义。
- Vue 适配器固定使用 3.1.8 的宿主注入入口，将源码读取限制在配置的工作区，并让生成的 Vue 全局类型留在内存中。项目的编译器插件不会在分析期间执行。
- `cli.ts` 与 `src/mcp` 通过同一个知识服务对外提供索引。扫描按内容哈希识别变化，模板和样式修改时复用无关组件的结果。脚本、类型、配置、入口和依赖变化时，保守重建受影响知识。扫描完成前复核输入，缓存采用原子替换。
- 发现文件时会跳过已识别的工作台示例文件库中的版本目录，防止导入文件或生成的示例成为源码证据。普通项目中的同名 `objects/` 目录仍可扫描。
- 动态注册、构建转换才能确定的导出、未安装或越界的依赖、过大的推导类型以及恰好缺失源码映射的成员会带诊断。类型树保留可追踪的声明，限制超大内联结构展开。第三方类型保留引用和可确认来源。`TYPE_STRUCTURE_LIMIT` 会尽可能定位到成员声明，并在消息中列出最多 12 个受影响的名称。旧索引需要全量扫描后才有新的定位信息。
- 用例支持可静态绑定的 Vue 模板、JSX、`h` 调用、常见 Storybook CSF 写法和 Vue Test Utils 的挂载调用。运行时生成的组件、计算出的属性和插槽键、任意测试助手与 Story 渲染逻辑只能提取实际具备静态证据的部分。
- 首个分析适配器面向 Vue 3。版本化数据、反向关系、示例源码和诊断可供下一轮浏览器与工作台使用。

## 验证

```bash
pnpm --filter @moluoxixi/ai-doc-assistant typecheck
pnpm --filter @moluoxixi/ai-doc-assistant test
pnpm --filter @moluoxixi/ai-doc-assistant build
pnpm --filter @moluoxixi/ai-doc-assistant test:mcp
```

实库抽查、Codex 调用证据和回归结果见 [VERIFICATION.md](./VERIFICATION.md)。
