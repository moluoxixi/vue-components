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
