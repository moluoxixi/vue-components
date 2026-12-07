# 工作区容量与性能基准

这套基准使用真实 Chromium IndexedDB 和现有 SQLite HTTP 服务。每轮使用 `launchPersistentContext` 和独立 `userDataDir` 启动新的浏览器进程，将浏览数据写到持久目录。浏览器、SQLite 服务和统计控制器分别运行，夹具复用 `tests/helpers/storage-capacity-fixture.ts`，迁移复用工作台现有的 `prepareWorkspaceTransfer` 与 `executeWorkspaceTransfer`。

不会使用用户的工作区。每个样本新建独立 IndexedDB 名称和临时 SQLite 目录，完成后关闭并清理。没有使用 fake-indexeddb，也没有跳过生产代码中的摘要、引用、并发冲突、事务或迁移后回读校验。

## 执行

在仓库根目录安装锁定依赖，并准备 Playwright Chromium：

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium

# 只检查基准的浏览器与服务端代码能否构建，不运行负载。
node packages/ConfigForm/workbench/scripts/bench-storage.mjs --build-only

# 一轮接线检查；不能用它宣称稳定的 P95。
node packages/ConfigForm/workbench/scripts/bench-storage.mjs --profiles smoke --warmup 0 --samples 1 --output ./storage-smoke.json

# 正式重复采样；默认也是 1 次预热、20 次正式样本。
node packages/ConfigForm/workbench/scripts/bench-storage.mjs --profiles projects --warmup 1 --samples 20 --label baseline --output ./storage-projects-baseline.json
node packages/ConfigForm/workbench/scripts/bench-storage.mjs --profiles media --warmup 1 --samples 20 --label baseline --output ./storage-media-baseline.json
node packages/ConfigForm/workbench/scripts/bench-storage.mjs --profiles chat --warmup 1 --samples 20 --label baseline --output ./storage-chat-baseline.json
```

使用已有 Chromium 时加 `--chromium /完整路径/chrome`，或设置 `CHROMIUM_EXECUTABLE_PATH`。默认优先使用 Playwright 已安装的浏览器。Node 版本应满足现有 SQLite 服务的要求；RSS 外部采样需要 Linux 的 `/proc`。其他平台仍能计时和收集浏览器长任务，但不可用的 RSS 字段为 `null`。

大档建议逐个运行，避免同时跑多组性能负载。HTTP 服务使用仓库现有的请求大小与超时限制；失败会记录错误和阶段，不会自动放宽限制。

### 磁盘位置与跨重启检查

Chromium 用户目录和 SQLite 工作区默认都放在 `workbench/node_modules/.cache/storage-benchmark-*` 下，分别使用 `chromium-profiles/` 和 `sqlite-workspaces/`；SQLite 服务必须显式收到工作区根目录，不使用 `os.tmpdir()`。`--storage-root /绝对路径` 可选择其他存储位置，runner 会在其下创建并清理独立子目录，保留用户指定的父目录。结果记录两类目录的 `statfs` 类型、容量以及 `df -PT` 输出。Linux 检测到 tmpfs 会中止，避免把内存文件系统的成绩当成磁盘性能。应确认本次结果里的实际挂载类型，而不是仅凭路径判断介质。

每次运行正式矩阵前，必须通过计时外的持久化探针：真实 `LocalStorageAdapter` 写入 1 项目、1 页面、1 版本、4 MiB 资源和少量会话、附件、恢复草稿；完成全部内容校验并保存归档 checksum；关闭整个 Chromium，检查用户目录下实际 IndexedDB 文件字节数大于零，再用相同目录和 origin 启动全新的 Chromium，回读所有内容并比较 checksum。探针失败就不进入性能矩阵。`persistenceProbe` 保存前后浏览器版本及进程、实际文件清单、完整回读结果和清理状态。这个探针没有性能分位数，不要求文件大小等于资源原始字节数，验证后删除整个探针目录。

每轮完成校验后，先关闭适配器并删除本轮 IndexedDB，再关闭持久上下文及其整个 Chromium 进程，释放 SSE 和连接池，然后关闭临时服务并删除浏览器目录。下一轮使用新用户目录和新浏览器进程；只有 Node 后端进程继续运行。浏览器、渲染器及页面状态每轮重新建立，启动和清理不计入操作时长。因此这是每轮冷浏览器的流程，不能描述为持续打开同一页面的热状态测试，也不代表操作系统文件缓存被清空。预热轮先执行整套流程，前后对比必须保持相同生命周期策略。

`lifecycle` 同时保存在结果文件和控制台，能定位关闭适配器、删除 IndexedDB、页面退出、关闭服务或删除临时目录中的停顿。清理使用独立的 15 秒超时，可通过 `--cleanup-timeout-ms` 调整；清理超时会使整轮运行失败并保留证据，不会悄悄跳过再报告成功。

## 数据规模

| 档位       | 项目 | 当前页面 | 初始历史版本总数 | AI 会话 | 对话轮次 | 每个项目的原始资源 |
| ---------- | ---: | -------: | ---------------: | ------: | -------: | ------------------ |
| `smoke`    |    4 |       12 |               12 |       8 |       32 | 2 × 8 KiB          |
| `projects` |   50 |      500 |              300 |     150 |    1,500 | 2 × 16 KiB         |
| `media`    |    8 |       32 |               24 |      16 |       96 | 4 × 2 MiB          |
| `chat`     |   20 |       60 |               60 |     200 |   10,000 | 1 × 8 KiB          |

各档还有模板、恢复草稿、偏好、批注、待办队列与 AI 附件。后续版本会改变所有页面，并更新第一个资源的内容；媒体档保留原始大资源及后续缩略资源。内容种子随项目、资源和版本变化，避免大量相同字节被 SQLite 去重后低估负载。

默认的 `save-edit` 会再给第一个项目增加一个历史版本，因此表格是初始数量；结果文件中的 `fixtures[].data.counts` 是实际操作后的数量。

`WorkspaceArchiveCounts.messages` 表示对话轮次，不能当作用户与助手消息条数之和。`resources/bytes` 包含归档中的二进制资源记录，但不含 AI 附件的文本载荷；基准单列 `attachments`、`attachmentBytes`。容量判断应使用 `archiveUtf8Bytes` 与 `httpImportBodyUtf8Bytes`，不能只看原始附件字节数。

可调整单个维度，或读取完整自定义 profile：

```sh
node packages/ConfigForm/workbench/scripts/bench-storage.mjs --profiles media --override '{"resourceBytes":262144}' --warmup 1 --samples 20 --output ./storage-media-small.json
node packages/ConfigForm/workbench/scripts/bench-storage.mjs --profile-file ./my-storage-profile.json --samples 20 --output ./storage-custom.json
```

自定义 profile 的全部字段见 `CapacityProfile`。它描述原始内容大小，Base64 和 JSON 封装会增加实际归档大小。`--override` 会覆盖选中 profile 的同名字段；比较补丁前后时必须保持字段一致。

## 各项计时包含什么

| 操作                  | 计时范围                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------------------ |
| `save`                | 构建整套确定性夹具并保存；包含文档、资源、会话等测试数据构造及预期 SHA-256 的计算                            |
| `save-edit`           | 构建一个已有项目的新文档、计算预期 SHA-256 并提交，新增一版，不重写已有附件                                  |
| `read`                | 回读全部当前文档、历史版本、二进制资源、会话、模板和草稿；测试用的摘要核对与逐项比较放在计时外               |
| `backup`              | `exportArchive()` 和 `JSON.stringify()`；不含下载对话框或操作系统文件写入                                    |
| `restore`             | `JSON.parse()`、与 UI `readBackup` 相同的输入校验、prepare、execute；保留 prepare 内的再次校验以及提交后回读 |
| `migrate-to-database` | 初次来源导出、prepare、execute；包括来源重导出、目标事务与提交后的回读校验                                   |
| `migrate-to-local`    | 同上，方向为 SQLite → IndexedDB                                                                              |

恢复与迁移的目标会预先写入一条目标独有偏好。计时结束后，基准再回读全部夹具，逐字节检查资源，核对源归档没有变化、源记录完整复制、目标独有数据仍在。这个独立验证不计入用户操作时长；生产迁移函数自身的验证完整计入。

项目与历史版本的预期文档摘要在各版本首次构建时计算并缓存。该 SHA-256 覆盖全部可枚举字段，规范化对象键顺序，同时保留数组顺序、长度、空位、`undefined` 及原始字符串；它不是只覆盖部分语义字段的摘要。计时外完整验证会重新计算回读文档的摘要并核对，资源仍逐字节比较，会话、附件、模板和草稿仍核对完整内容。夹具长期只保留文档摘要与少量标识、资源元数据，不长期保留每个版本的完整文档副本。

要看单次存储调用耗时，应读取 `fixtures[].data.projectWrites`。每条记录包含 `kind`（`create` / `commit`）、`stage`（`populate` / `edit`）、`projectId`、`revision`、`durationMs`。计时只围住实际的 `adapter.projects.create(...)` 或 `adapter.projects.commit(...)` 调用，输入、文档、资源字节和预期摘要已提前准备好；数据库模式仍包含该真实 API 调用中的编解码、HTTP 往返和服务端处理。只有调用成功且整个来源通过完整回读验证后，fixture 事件才输出这些原始样本。来源验证失败时不输出该数组。

按 fixture 的 `mode` 和每条写入的 `kind`、`stage` 分组，可离线计算单次 create/commit 的 P50/P95；汇总正式成绩时应排除 `warmup`。不要把这些结果与含夹具构建的 `save`、`save-edit` 混在一起。同一轮内的多次项目写入描述的是单次 API 调用分布，不能当成多轮完整工作区迁移的独立样本。

恢复不包括文件选择、`File.text()` 和编辑器保存队列的刷新。这里测量的是工作区存储操作，不是完整页面首屏或所有 UI 交互。`stages` 既有嵌套，也有并行等待：例如 `execute` 内含适配器导入与导出，而 `prepare` 用 `Promise.all` 同时运行来源验证与目标导出。此时 `target.exportArchive` 的壁钟时长可能包含来源验证占用主线程造成的排队，不能直接解释为纯目标 I/O 耗时，也不能把所有阶段相加。

只运行部分操作：

```sh
node packages/ConfigForm/workbench/scripts/bench-storage.mjs --profiles projects --operations save-edit,read,backup --samples 20 --output ./storage-edit-read-backup.json
```

即使没有选择 `save`，所需夹具仍会在计时外创建。来源创建失败时，依赖它的操作列入 `skipped`；普通回读失败时仍会尝试独立归档操作，失败或尚未通过完整性验证的样本不进入成功分位数。

## 结果怎么看

结果 JSON 在每项操作后更新，包含原始样本、错误和汇总。默认不会因为一项功能失败就丢掉已经完成的记录。

| 字段                            | 含义                                                                                   |
| ------------------------------- | -------------------------------------------------------------------------------------- |
| `provenance`                    | 基线提交、工作区变更状态、生产输入、runner/浏览器/后端基准源码及实际 bundle 的 SHA-256 |
| `environment`                   | Node、Chromium、操作系统、CPU、内存、cgroup、持久上下文策略与两类目录的文件系统信息    |
| `settings`                      | profile、参数覆盖、样本数、预热数、操作集合与采样间隔                                  |
| `persistenceProbe`              | 计时外的 IndexedDB 跨完整浏览器重启回读、文件落盘证据、checksum 与清理状态             |
| `workspaces`                    | 各轮各角色真实 SQLite 目录、服务地址及文件系统信息                                     |
| `fixtures`                      | 实际记录数量、归档 UTF-8 字节数、代表性 HTTP 导入封装大小和附件数量                    |
| `fixtures[].data.projectWrites` | 完整来源验证成功后提供的单次 create/commit 原始耗时，按 `mode / kind / stage` 离线汇总 |
| `metrics`                       | 每次操作的原始时长、阶段、长任务、内存、服务端延迟和完整性结果                         |
| `errors` / `skipped`            | 失败原因和因前置条件失败而未运行的项目                                                 |
| `lifecycle`                     | 轮次开始、页面退出、数据库关闭/删除等阶段与时间，便于定位计时之外的挂起                |
| `summaries`                     | 成功数、失败数、未验证数，及 P50/P95、观测峰值和最大阻塞                               |

只有 `error === null` 且 `integrity === true` 的正式样本参与分位数。预热样本完整保留但不参与统计。分位数使用 nearest-rank：排序后取第 `ceil(q × n)` 个值。少于 20 个成功样本的 P95 会标为描述性数据；即使达到 20 次，也不是尾延迟的置信上界。错误率需要同时报告，不能只展示幸存样本的 P95。

### 内存与阻塞的边界

外部控制器每 10 ms 尝试读取 `/proc` 的 RSS，浏览器级 CDP 每 100 ms 独立刷新进程 PID。渲染主线程卡住时，控制器仍按已知 PID 继续采样，不依赖渲染器内的定时器。每项结果记录有效采样数、真实采样间隔分布、PID/type、进程列表年龄与采样诊断。读不到时记 `null`，不能当作零内存。

`rendererRssObservedPeakBytes` 是渲染器 RSS 观测峰值；`browserProcessesRssObservedPeakBytes` 是 CDP 列出的浏览器进程 RSS 之和，可能重复计算共享页。两者都只是离散采样的下界。`server.lifetimeMaxRssBytes` 是服务进程自启动以来的高水位，会包含此前样本和计时外验证，不能当成当前操作独占的内存。

每轮在同一个 BrowserContext 中，依次完成本地模式的保存、回读、备份、恢复，再完成数据库模式的这些操作，最后执行双向迁移。各操作的 RSS 是流程运行到当时的进程绝对观测峰值，会包含同轮已经建立的其他数据库、来源与目标对象、缓存，以及先前操作尚未被 GC 回收的内存。它不能解释为某个操作净增加的内存，也不能用于推算该操作的最低内存需求。服务进程跨轮复用，还可能保留前轮分配器留存的内存或缓存；比较结果时应保持同样的操作顺序和生命周期策略。

浏览器与服务端的 heap 定时采样可能漏掉同步函数内瞬时分配，因此字段明确标为 observed peak。RSS 采样窗口包含该操作及诊断收尾，不能把采样间隔当作绝对精度承诺。

主线程阻塞来自 `PerformanceObserver` 的 `longtask` 和 16 ms 心跳延迟。统计前会让最后一个同步任务进入观察队列。`blockingBeyond50ms` 是观察到的长任务超出 50 ms 的部分之和，不是 Lighthouse Total Blocking Time。服务端事件循环延迟单独记录。

## 比较补丁前后

使用相同机器、Node、Chromium、profile、操作集合、样本数和采样代码，先运行原始生产源码，再运行补丁版本。两个结果文件都保留，检查 `provenance` 中哪些生产文件发生了变化。不要同时进行构建、其他基准或后台压力测试。

初次导入数据、操作系统缓存、GC、磁盘和容器限额都会影响数据。这个基准提供可复跑的具体负载与证据，不能直接把某台机器上的数字当成所有用户的服务等级承诺。靠近 128 MiB 的边界验证应与重复性能采样分开运行，并明确区分归档本身与 HTTP 整个请求体的大小。
