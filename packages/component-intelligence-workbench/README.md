# Component Intelligence 组件工作台

在本地扫描 Vue 3 项目，产出带源码证据的 Component Manifest。工作台以组件文档形式展示索引，并提供源码核对、诊断、示例版本和文档交付设置。独立的组件库文档站读取已交付的组件及示例，供组件使用者浏览。扫描、浏览、管理已有示例和导入文件可在未配置模型的情况下使用。

## 启动

需要 Node.js 22.13 或更高版本，以及仓库 `packageManager` 指定的 pnpm。从仓库根目录运行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm workbench:component-intelligence --root . --project packages/components --scan
```

打开默认地址 `http://127.0.0.1:4317`。`--root` 控制服务可扫描的范围，`--project` 可重复指定相对目录。工作台也能添加该范围内的项目。`--scan` 为尚无有效索引的已指定项目启动首次扫描。

```sh
node packages/component-intelligence-workbench/dist/node/server/services/cli.js \
  --root /path/to/workspace \
  --project packages/ui \
  --data /path/to/workbench-data \
  --file-directory /path/to/local-example-library \
  --export-directory /path/to/exports \
  --docs-directory /path/to/docs/vitepress \
  --port 4317
```

默认数据目录为扫描根目录的 `.component-intelligence/`。应用仅监听 IPv4 回环地址。CLI、JSON 和 MCP 沿用已有的 [组件分析引擎](../ai-doc-assistant/README.md)。

多包仓库中请将 `--root` 设为包含共享依赖的可信仓库根目录，`--project` 指向要读的子包。在「项目配置」或「扫描与诊断」的「扫描范围检查」里核对 Vue、TypeScript 和配置文件。依赖链接超出授权范围时，请从合适的根目录重新启动，再执行全量扫描。一次最多运行两个扫描任务，其他项目排队等候。工作台会排除自己的缓存和已登记的示例文件库，避免将保存的示例算作项目源码。

## 浏览和维护

| 页面     | 使用方式                                                                                                   |
| -------- | ---------------------------------------------------------------------------------------------------------- |
| 组件     | 在目录搜索组件，从 Props、Events、Slots 开始浏览 API。打开关系图谱追踪源码和类型，或直接在底部向助手提问。 |
| 示例     | 在 AI 助手中生成新示例。查找和维护已有及导入的多文件示例，保存历史版本并管理导入导出。                     |
| 索引状态 | 从组件目录查看扫描记录和项目诊断，从组件详情直达该组件的诊断并刷新索引。                                   |
| 更多操作 | 搜索组件、切换项目、配置扫描及存储、打开 AI 助手或查看模型接入。                                           |

调用链是 Vue 工作台 → 本地同源 HTTP → `ComponentKnowledge`。工作台直接使用核心 API 和已校验的 Manifest。分析引擎独立运行，现有 MCP 仍服务于外部客户端。浏览请求按需分页，扫描运行在独立 Node 工作线程，原有索引可在刷新期间继续查询。工作台额外提供经索引校验的源码片段读取，文件变化后应先刷新索引。

从组件目录可以直接区分三件事。

- 「API 说明」统计已识别的 Props、Events、Slots 和 Expose 中有非空说明的成员。可以筛出缺少说明的组件。说明齐全时，复杂类型仍可能只展开一部分。
- 「源码用例」来自项目代码，点击数量可查看关系图谱中的使用证据。「已保存示例」来自示例库最新版本的关联，可单独筛选、排序和跳转。
- 「文档交付」按选定的历史版本计算。选择后还需要执行同步才能更新文档交付文件。

打开组件后，可以用右侧目录切换章节。窄屏时点「本页目录」，默认按条目阅读，也能切换为可横向滚动的表格。

- **查用法**。在 ConfigTable 中输入 `current-row-index`，会直接找到 `currentRowIndex`。输入「单击单元格」能找到事件。类型前有箭头时，点开可查看结构。
- **找源码**。点「源码用例」会在图谱中定位使用记录。遇到「部分解析」，点「查看诊断」核对原因。如果索引没有确认导入方式，页面只展示已知的路径信息。
- **问助手**。底部输入框自动带上当前组件与章节。打开整页对话后，新会话里的建议问题只填入草稿。收起助手后，在同一项目内切换组件会保持收起，点对话图标可重新打开。工作台通过 `ChatWorkspace` 的 `lazyHistory` 按需加载历史消息的 Markdown 渲染资源。

在页头的「示例」中搜索已保存的示例。可按关联组件、验证状态和收藏筛选，在「更多筛选」中选择分类、标签和来源。列表、示例编辑和导入预检共用可搜索、可翻页的组件选择器。切换关键词或翻页时保留已选组件。展开导入条目可添加、移除关联，或选择「沿用原关联」。指定新关联会保留导入时的源码和历史。组件详情的「关系图谱」展示组件之间的关联，可筛选导入、渲染、属性转发和组件组合。选中图中的组件，可展开 Props、Events、Slots 和引用的类型定义及说明。图下展开「关联依据」后可查看连线对应的源码。

## 在编辑器中打开源码

在关系图谱、类型详情或诊断中，点击源码位置旁的「在编辑器打开」跳到本机文件。到「项目配置 → 源码跳转」调整优先顺序或添加 IntelliJ IDEA。默认依次尝试 VS Code、WebStorm、用户默认编辑器。策略保存在本地工作台数据目录，供该工作台的所有项目使用。

用户默认项优先读取本地服务的 `LAUNCH_EDITOR`、`VISUAL`、`EDITOR`，然后使用系统文件关联。VS Code 和 JetBrains 启动器可接收行列位置，系统文件关联打开文件。跳转目标须属于当前项目索引并通过源码校验，文件改动后可先刷新索引。

## 选择导出和同步到文档

页头的「导出」支持整库 JSON、选定组件 ZIP 和同步到文档。ZIP 含 `index.json` 和每个选中组件的标准 Manifest，保留各自的类型及源码证据。

1. 在组件的「文档交付」调整「提供给组件库文档」。索引确认公开导出的组件默认提供。此设置独立于源码导出事实。
2. 打开已保存示例的目标版本，勾选「将此版本提供给文档」。后续编辑会保存新版本，交付选择仍指向原来的版本。
3. 从「导出 → 同步到文档」勾选组件并同步。同步只替换本次选择的组件记录，保留其他已交付条目。
4. 构建 VitePress 文档。对应的文档页会显示「已保存的使用示例」，提供多文件源码、图片和文件下载。将组件设为隐藏并同步后，下一次构建会从目录、导航和生成路由中移除它。

本仓库启动时自动识别 `docs/vitepress`。独立部署可通过 `--docs-directory` 授权文档目录。工作台写入该目录的 `component-intelligence.delivery.json`，文档构建通过包名和组件名匹配已有文档页。交付文件包含选中版本的示例文件，适合随文档一起审核。工作台与文档构建共用 `@moluoxixi/ai-doc-assistant/api-contract` 中的 `documentationFeed` 校验格式。

## AI 助手

工作台使用 [通用 ai-chat 公共包](../ai-chat/README.md) 的底部 `ChatWorkspace`、会话、队列、Markdown 和工具进度，服务端沿用公共包的模型适配和流式事件。进入组件详情即显示底部输入框，可直接提问或描述要生成的示例。切换组件或章节时，助手同步更新上下文。

设置 `COMPONENT_INTELLIGENCE_AI_API_FORMAT`、`COMPONENT_INTELLIGENCE_AI_MODEL`、`COMPONENT_INTELLIGENCE_AI_API_KEY` 和可选的 `COMPONENT_INTELLIGENCE_AI_BASE_URL`，再启动服务。支持 `openai-responses`、`openai-chat-completions`、`anthropic-messages`、`gemini`。也可使用 ai-chat 的 `COMPONENT_INTELLIGENCE_AI_PROFILES` 多服务商格式。模型密钥由本地进程读取。发送对话时，所选服务商会收到当前请求及所需的组件知识。

| AI 工具                                                                     | 输出                                     |
| --------------------------------------------------------------------------- | ---------------------------------------- |
| `search_components(query, offset?, limit?)`                                 | 真实组件 ID、公开导入、出处和可分页结果  |
| `get_component(component)`                                                  | 组件事实、解析状态、泛型、导出和诊断     |
| `get_component_props(component, name?)`                                     | Props 类型、默认值、必填状态及源码       |
| `get_component_events(component)` / `get_component_slots(component)`        | 真实事件签名、插槽参数及证据             |
| `get_type_definition(type, component?)`                                     | 定义、继承、引用图与原始声明             |
| `list_component_examples(component, offset?, limit?)`                       | 真实示例、ID 与出处                      |
| `get_component_example(component, example)`                                 | 实际代码、Props、Events、Slots 和组合    |
| `get_component_relations(component)`                                        | 导出、依赖、被引用与使用关系             |
| `get_manifest(component?, offset?, limit?)`                                 | 组件 Manifest 或项目指纹、框架与分页目录 |
| `stage_example(name, description, files, componentIds, dependencies, tags)` | 校验结果和可保存的 AI 预览               |

在生成结果中可切换文件、复制或下载，也可先在资产编辑器调整再保存。基于资产继续 AI 修改时可保存新版本。浏览器会话和服务端资产独立保存。未保存的 AI 预览随本地会话挂载，生成依据令牌在服务重启后失效，请在结束工作前保存要保留的示例。

验证使用 Vue SFC、Vue 模板和 TypeScript 语法分析，核对可静态确认的导入、必填属性、属性字面量、事件和插槽。动态注册、透传、展开绑定、运行时行为和完整 TypeScript 项目类型检查需要额外验证。工作台导入和预览不会运行源码或安装依赖。

## 示例持久化与版本

示例资产格式版本为 1，通过 `GET /api/asset-schema` 获取 JSON Schema。结构以 `formatVersion` 和 `assets[]` 开始。每条资产保留项目 ID、来源、导入记录、创建和更新时间。版本保存文件路径和 UTF-8 或 Base64 内容、关联组件、类型库指纹、组件 API 摘要、模型、需求、依赖、标签、分类、收藏以及验证结果。恢复历史版本会创建新的版本。源组件 API 变化时保留原先的生成依据，并提示重新校验。

- SQLite 默认写入 `examples.sqlite`。写入使用事务，保留所有源码和版本。
- 文件库使用 `library.json` 和按资产、版本分组的 `objects/`。每个源码或资源以普通文件保存，适合纳入 Git。修改示例使用编辑器或导入，以便文件索引、版本和摘要一起更新。
- 在项目配置中切换 SQLite 或文件存储。切换计算所有资产、版本、源码和元数据的摘要，复读校验后才启用目标存储。对独立修改导致的同 ID 冲突会停止并保留两边的数据。
- 在「项目配置 → 备份与恢复」选择「备份到本机」。服务将所有项目的示例及历史版本写入授权导出目录（默认 `<data>/exports`）的 `.component-intelligence-backups/<备份 ID>/`。请整目录保留 `backup.json`、`library.json` 和 `objects/`。本机备份不通过浏览器传输，适用于单条示例的历史已超过 32 MiB 的情况。
- 点击「预检恢复」，核对将新增的记录，再确认恢复。预检后数据有变化时需重新预检。也可以下载小型整库 JSON，通过「从文件恢复」导入。恢复按项目 ID 合并，备份不含项目配置。迁移到新安装时可复制停机后的数据目录，或恢复配套的 `projects.json` 后再使用整库备份。也可在新项目中使用示例导入重新建立关联。直接导出 SQLite 文件时应先关闭工作台，或使用 SQLite 备份工具。

## 导入导出

| 格式       | 内容                                                                 |
| ---------- | -------------------------------------------------------------------- |
| JSON       | 单条、批量或当前整个项目库，含全部源文件、资源和版本，可直接重新导入 |
| ZIP 示例包 | 资产元数据、组件关联、历史版本、各版本源文件与资源、依赖说明         |
| 源码       | 下载一个原始文件，或导出含当前版本多个源文件和资源的源码包           |
| 源码导入   | 文件、文件夹或普通 ZIP，静态识别已索引组件，也能手动关联             |

导入先预检文件数、示例数、新增、重复、冲突及未知来源和缺失组件。选择跳过、按新版本导入、另存为新示例或确认覆盖。先按唯一 ID 识别目标，再检查名称。同名目标不唯一或多条记录指向同一目标时，须跳过或另存，不能批量覆盖或追加版本。导入记录保留原来源，外来示例始终作为资产管理。完整 JSON 和 ZIP 示例包保存历史版本，源码包携带当前源码和资源。服务检查 ZIP 目录、条目大小、路径、校验和及数据范围。单次传输限制 32 MiB，单个源文件限制 2 MiB。较大的资产库可分批导出和恢复。

导出默认下载。资产页也可明确选择服务预先授权的导出目录中的子目录。检测到同名文件时保留现有文件并提示更换目录。

## 本地接口与开发检查

本地接口要求 `X-Component-Intelligence: 1` 请求头并检查同源。知识路由以 `/api/projects/:id` 开头。

- 项目与扫描使用 `GET /api/projects`、`POST /api/projects`、`GET .../overview`、`POST .../settings` 和 `POST .../scan`。
- 知识读取使用 `.../components`、`.../component/:component`、`.../types`、`.../type/:type`、`.../examples`、`.../example/:component/:example`、`.../relations/:component`、`.../graph`、`.../diagnostics`、`.../evidence` 和 `.../manifest`。编码路径中的组件和类型 ID。
- 组件列表可组合 `examples=yes|no`、`saved=yes|no`、`undocumented=yes|no` 和 `delivery=ready|missing|off`。`sort=saved` 按已保存示例数降序排列，先过滤排序再分页。
- `POST .../components/names` 接收最多 120 个不同组件 ID 的 JSON 数组，返回当前索引中的 ID 到组件名称的映射。未找到的 ID 不会出现在映射中。
- 资产查询和保存使用 `.../assets` 与 `.../assets/:id`。校验、恢复、导入预检、导入和导出均有独立子路径。
- 存储、备份和恢复使用 `/api/storage`、`/api/storage/backup`、`/api/storage/restore`。本机备份用 `GET` / `POST /api/storage/backup-local` 列出或创建。`POST /api/storage/restore-local` 先传 `id` 预检，再携带预检返回的 `fingerprint` 和 `commit: true` 确认。AI 使用 `/api/models` 和 `POST .../chat`。

```sh
pnpm exec turbo run build --filter=@component-intelligence/workbench
pnpm --filter @component-intelligence/workbench typecheck
pnpm --filter @component-intelligence/workbench test
pnpm test:mcp:component-intelligence
```

代码按职责放在 `src/workbench`、`src/server`、`src/assets`、`src/shared`。Vue 视图和 Markdown 异步加载。独立部署只需本地 Node 服务；当前范围涵盖本机单用户、文件和 SQLite 存储。

运行截图和具体验收结果见 [验收记录](review/README.md)。
