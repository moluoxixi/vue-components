# ConfigForm 工作区存储

工作台的存储图标打开「工作区存储」。从设计工作台的设置抽屉也可以进入。

| 模式   | 数据位置                             | 连接方式                                                                      |
| ------ | ------------------------------------ | ----------------------------------------------------------------------------- |
| 本地   | 当前网站来源下的 IndexedDB           | 可以离线编辑、预览和导出。Agent 调用另需可用的 ConfigForm 服务。              |
| 数据库 | 服务端工作区的 SQLite 和资源文件目录 | 工作台通过现有 ConfigForm HTTP API 读写。服务断开时保留数据库模式并报告错误。 |

## 启动与连接

独立启动的浏览器工作台默认使用 IndexedDB。由 ConfigForm 服务提供的工作台默认使用该服务的 SQLite。保存过的模式优先于启动默认值。开发时也可用 `?workspace=http://127.0.0.1:4332` 指定受信任的本地服务。

```sh
pnpm -C packages/ConfigForm/model build
pnpm -C packages/ai-chat build
pnpm -C packages/ConfigForm/studio build
pnpm -C packages/ConfigForm/local build
node packages/ConfigForm/local/dist/cli.js serve --workspace ./ui-workspace --port 4332
```

打开服务打印的地址。使用单独的开发服务器时，启动服务可加上 `--allow-origin http://127.0.0.1:5175`。SQLite 由 Node 22.13 及以上版本的内置模块提供。工作区目录只在服务端配置。模型的服务商、API 地址和凭证通过服务端环境变量或服务进程配置。浏览器保存模型标识与思考强度。

启动服务会创建 `.configform/workspace.sqlite` 并执行 [SQLite 结构初始化与升级](../local/src/services/sqlite-schema.ts)。结构版本记录在 `PRAGMA user_version`。图片和附件内容按 SHA-256 存放在 `.configform/resources/`，数据库记录保存路径绑定及内容引用。生成的源码产物仍使用独立的产物目录。

首次打开含当前版本 `.configform/workspace.json` 的目录时，服务会在一个数据库事务中导入原工作区日志。先关闭使用同一目录的旧服务。原文件保留，成功后数据库记录导入完成。浏览器原有当前格式的个人模板、会话和偏好在首次打开对应工作区时补入缺失的记录，原记录保留用于核对。

## 数据与接口

```text
项目中心 / 模板中心 / 设计器 / Agent
                |
           StorageAdapter
          /              \
  LocalStorageAdapter   DatabaseStorageAdapter
          |              |
       IndexedDB     ConfigForm API → SQLite + 资源目录
```

两个适配器共用 [Repository 与记录接口](../model/src/storage/index.ts)。工作台按当前适配器读取项目、恢复草稿和工作区记录。模型中的 `ProjectDocument` 定义页面、组件树、布局、互动、资源引用和项目配置。项目版本、页面实体、数据集及资源引用分开记录，提交会验证预期项目版本和请求标识。个人模板、会话和偏好按分类与标识查询，批量更新通过同一存储事务提交。

| 记录       | 关联                                               |
| ---------- | -------------------------------------------------- |
| 项目与页面 | 项目清单引用页面、数据集和资源实体版本             |
| 个人模板   | 模板标识关联可编辑页面及预览入口                   |
| Agent 会话 | 项目标识关联会话、消息、草稿、批注、队列与执行记录 |
| 偏好       | 工作区内的界面偏好和模型选择                       |
| 恢复草稿   | 项目、编辑会话、基线版本以及草稿资源               |

公共 `ai-chat` 通过 `ChatStorage` 注入会话存储，支持异步读取和写入。ConfigForm 用当前工作区的会话记录实现这两个操作。清除浏览器网站数据会影响本地 IndexedDB；模式选择和服务地址使用浏览器的小型启动配置。

外部 MCP 的临时预览会话随服务进程结束。通过该入口保存的项目版本进入同一个数据库 Repository。工作台 Agent 的历史、草稿、批注和队列随工作区保存及迁移。

## 迁移与备份

1. 选目标模式与服务地址，点击「检查并统计」。
2. 查看项目、页面、模板、会话、资源和版本数量。发现同 ID 差异时，可先备份目标，然后明确选择更新这些记录。
3. 系统检查来源和目标是否已变化，校验项目引用与资源摘要，再以事务提交。来源仍可单独备份，目标中的独有记录继续保留。
4. 回读目标备份，核对数量和 SHA-256 校验值。通过后才保存模式并重开工作台。失败时当前模式保留，可重新检查后重试。

「备份」导出整个当前工作区的 JSON 归档。「导入备份」会先校验，再显示与当前工作区的冲突和数据数量。服务端工作区归档请求和浏览器备份导入支持至 128 MiB。备份包含用户数据，请按工作区数据的访问范围保管。SQLite 中无引用的内容文件目前保留在资源目录，活动记录及归档只访问有引用的文件。

## 测试

```sh
pnpm -C packages/ConfigForm/workbench test tests/storage-contract.test.ts
pnpm -C packages/ConfigForm/local test
pnpm -C packages/ConfigForm/workbench typecheck
```

适配器契约对 IndexedDB 与实际 SQLite HTTP 服务运行相同用例。覆盖项目历史、页面回读、资源摘要、模板、会话、偏好、批量失败及分页。另有双向迁移、冲突拒绝、损坏归档、数据库断线和事务回滚用例。

## 容量与性能基准

容量夹具与上述契约测试共用项目、版本、会话、附件和恢复草稿的创建与回读逻辑。性能基准通过真实 Chromium IndexedDB 和独立 Node 进程中的真实 SQLite HTTP 服务执行，不使用 `fake-indexeddb` 计分。每轮使用 `launchPersistentContext` 和独立持久用户目录启动新的 Chromium 进程，并新建隔离的 SQLite 工作区；完整关闭浏览器后再关闭临时服务并清理目录。浏览器启动与清理不计入操作时长，只有 Node 后端进程跨轮复用，因此不能将其解释成同一页面持续运行的热状态测试，也不代表操作系统文件缓存已清空。

Chromium 用户目录和 SQLite 工作区默认均位于 `workbench/node_modules/.cache/storage-benchmark-*`，不使用 `os.tmpdir()`；可用 `--storage-root /绝对路径` 指定父目录，runner 只使用并清理新建的独立子目录。结果记录 `statfs` 与 `df -PT` 文件系统信息，Linux 检测到 tmpfs 就拒绝运行磁盘性能矩阵。应以实测的文件系统字段确认两类存储的位置。

正式矩阵前必须通过计时外的持久化探针：写入含 4 MiB 资源、会话、附件和恢复草稿的小工作区，完整校验后关闭整个浏览器；确认用户目录存在非空 IndexedDB 文件，再以同一目录和 origin 启动新浏览器，完整回读并核对归档 checksum。`persistenceProbe` 保存落盘与跨重启证据；探针失败就不进入性能矩阵，成功后删除探针目录。该探针只证明这次环境里的持久化路径，不提供性能分位数。

| 档位     | 项目 | 当前页面 | 初始版本 | AI 会话 | 对话轮数 | AI 附件 | 归档资源原始字节 |
| -------- | ---: | -------: | -------: | ------: | -------: | ------: | ---------------: |
| smoke    |    4 |       12 |       12 |       8 |       32 |      16 |     0.140625 MiB |
| projects |   50 |      500 |      300 |     150 |    1,500 |     300 |        5.625 MiB |
| media    |    8 |       32 |       24 |      16 |       96 |      32 |      71.0625 MiB |
| chat     |   20 |       60 |       60 |     200 |   10,000 |     800 |     0.484375 MiB |

版本数量包括创建时的版本，单次增量保存另增加一个版本。每个资源的内容不同，避免数据库内容去重使测试失真；媒体档包含 2 MiB 原图及其历史缩略图。AI 附件独立统计，聊天档另含 25 MiB 附件正文。现有归档统计的 `messages` 实际表示对话轮数，`bytes` 不包含 AI 附件文本。最终条目数和 UTF-8 JSON 大小以实测 JSON 为准。

```sh
# 仓库根目录：安装已有依赖及真实浏览器
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm --filter @moluoxixi/indexed-db --filter @moluoxixi/zod3-to-rule --filter @moluoxixi/ai-chat build

# 先验证数据契约与大资源编解码
pnpm -C packages/ConfigForm/workbench test tests/storage-contract.test.ts tests/storage-archive-boundary.test.ts

# 默认每档预热 1 次、记录 20 次；每一步保留原始样本及失败信息
pnpm -C packages/ConfigForm/workbench bench:storage --profiles smoke,projects,media,chat --samples 20 --warmup 1 --output ./dist/storage-benchmark.json

# 独立容量边界，开销较大，不混入常规性能测量
CONFIG_FORM_STORAGE_BOUNDARIES=1 pnpm -C packages/ConfigForm/workbench test tests/storage-archive-boundary.test.ts
pnpm -C packages/ConfigForm/workbench bench:storage:limits --out ./dist/storage-boundaries.json
```

已有 Chromium 可用 `--chromium /absolute/path/to/chromium` 指定。短诊断可用 `--samples 1 --warmup 0`，这种结果不能作为稳定 P95。详细参数见 [基准说明](../workbench/bench/storage/README.md)。

指标口径：

- `save` 为整个夹具的批量建立，包含确定性测试数据构造和预期 SHA-256 计算；`save-edit` 也包含单个新版本的文档构建、预期 SHA-256 计算及提交，不能直接视为纯存储调用耗时。
- 单次真实 `projects.create` / `projects.commit` 的耗时保存在 `fixtures[].data.projectWrites`；文档、输入、资源字节和预期摘要的构建均在这层计时之外，数据库模式仍包含编解码、HTTP 往返与服务端处理。只有调用成功且完整来源验证成功后才输出该数组，来源验证失败时不输出。可排除预热后按 fixture 的 `mode`、写入的 `kind`（create/commit）、`stage`（populate/edit）离线汇总 P50/P95，不与批量建立时长混合，也不把一轮内的多次项目写入当成多轮完整迁移样本。
- `read` 回读所有项目、全部历史版本、资源、会话、附件、模板和草稿；测试用的摘要核对与逐项比较放在计时之外。每个项目版本首次构建时缓存覆盖全部可枚举字段的规范化 SHA-256，回读后重新计算实际文档摘要核对；规范化只消除对象键顺序差异，保留数组顺序、长度、空位、`undefined` 和原始字符串。资源仍逐字节检查，其余记录核对完整内容；夹具长期只保留文档摘要及少量标识、资源元数据，不长期保留所有完整文档副本。
- `backup` 包含导出及 `JSON.stringify`，不包含用户保存文件到磁盘的时间。`restore` 包含 `JSON.parse`、界面入口验证、预检与提交，保留现有重复校验，不包含文件选择、`file.text()` 和编辑器草稿刷新。
- 双向迁移包含初次导出、预检、来源复核、事务导入和目标回读校验；计时后另外核对所有历史、完整资源字节、会话附件及目标独有记录。
- `stages` 既有嵌套也有并行等待。`prepare` 使用 `Promise.all` 同时执行来源验证和目标导出，`target.exportArchive` 的壁钟时长可能包含来源验证占用主线程造成的排队，不能视作纯目标 I/O 耗时；各阶段时长也不能简单相加。
- P50/P95 使用最近秩法，只纳入完成且通过完整性核对的样本；失败、跳过、未验证和预热均保留。少于 20 个成功样本时只作为描述性分位数。
- 主线程阻塞来自真实浏览器 `longtask` 和定时器延迟，不等同于 Lighthouse 的 TBT。服务端事件循环延迟另报。
- RSS 由独立控制进程采样，峰值是观察到的下界；浏览器/服务端堆采样可能漏过同步任务内的分配峰值。进程生命周期 RSS 高水位与单次操作观测峰值分开记录，不能混作精确堆峰值。

### 容量边界的含义

128 MiB 是浏览器选择的 JSON 备份文件大小限制，也是服务端 `/storage` **整个请求体**的限制。归档外还有 `action`、`expectedTarget` 等封装，恰好 128 MiB 的归档文件发到数据库时可能超过请求上限。二进制经过 Base64 后通常膨胀约三分之一，原始资源预算还需扣除项目、历史、会话、附件和封装。导出本身没有同样的文件大小上限，因此可导出不代表当前入口一定能恢复。

普通 `/repository` 请求另限 24 MiB，归档验证另限 150,000 条记录。边界脚本分别检查 128 MiB 请求体及归档本体、24 MiB 请求体的前一字节/恰好/后一字节；24 MiB 用例使用带人工填充的只读请求，只证明传输限制。记录数边界检查 149,999、150,000 和 150,001 条。所有超限导入均核对目标没有发生写入；这些是功能边界探测，不能用单次耗时推算 P95。
