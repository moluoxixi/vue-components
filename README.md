# Moluoxixi Components

基于 Vue 3 的组件集合，Monorepo 结构。

在线入口：

- [统一导航工作台](https://vue-components-hub.knitbatch.chatgpt.site/)
- [组件文档](https://moluoxixi.github.io/vue-components/)
- [ConfigForm 可视化设计器](https://moluoxixi.github.io/vue-components/config-form-playground/designer.html)

ConfigForm 提供两条独立路径：开发者用 Runtime 编写 TypeScript 表单配置；用 Studio 可视化搭建真实组件界面并导出 Vue 源码。Studio 默认交付独立 Vue 工程，也可导出接入已有项目的 ConfigForm 绑定代码。设计 JSON 用于保存和继续设计，源码交付保持单向。人工与 AI 可通过 SDK/MCP 共用设计事务。产品定位与验证见 [ConfigForm 文档](./packages/ConfigForm/docs/README.md)，两种场景的用法见 [ConfigForm 入口](./packages/ConfigForm/README.md)。

## 包

| 包                                                                                             | 说明                                                        |
| ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| [`@moluoxixi/components`](./packages/components/)                                              | 通用组件集合入口及 `/auto-loaders` 自动导入预设             |
| [`@moluoxixi/config-form`](./packages/ConfigForm/runtime/)                                     | Runtime/Plugin 配置表单与 Vue DOM Renderer 的唯一根入口     |
| [`@moluoxixi/config-form-headless`](./packages/ConfigForm/headless/)                           | Vue headless 字段协议、Zod 校验、readonly 与表单 controller |
| [`@moluoxixi/config-form-core`](./packages/ConfigForm/core/)                                   | 可独立复用的 JSON、条件与 reaction 纯协议/执行器            |
| [`@moluoxixi/config-form-element`](./packages/ConfigForm/element/)                             | Element Plus 轻量 ConfigForm                                |
| [`@moluoxixi/config-form-antd-vue`](./packages/ConfigForm/antd/)                               | Ant Design Vue 轻量 ConfigForm                              |
| [`@moluoxixi/config-form-devtools-vite-plugin`](./packages/ConfigForm/devtools-vite-plugin/)   | 开发态源码定位 Vite 插件                                    |
| [`@moluoxixi/config-form-designer`](./packages/ConfigForm/designer/)                           | 物料无关的 Surface 设计器与属性/校验检查器                  |
| [`@moluoxixi/config-form-designer-element-plus`](./packages/ConfigForm/designer-element-plus/) | Element Plus 可视化设计器适配                               |
| [`@moluoxixi/config-form-designer-antd-vue`](./packages/ConfigForm/designer-antd-vue/)         | Ant Design Vue 可视化设计器适配                             |
| [`@moluoxixi/config-form-plugin-antd-vue`](./packages/ConfigForm/plugin-antd-vue/)             | Ant Design Vue runtime adapter                              |
| [`@moluoxixi/config-form-plugin-element-plus`](./packages/ConfigForm/plugin-element-plus/)     | Element Plus runtime adapter                                |
| [`components-playground`](./playgrounds/components-playground/)                                | `@moluoxixi/components` 包组件示例                          |
| [`config-form-playground`](./packages/ConfigForm/playground/)                                  | Element Plus、Ant Design Vue 与当前可视化设计器示例和测试   |

ConfigForm runtime adapter 包不单独提供 playground，也不是 Vue `app.use()` 插件；需要接入 adapter 时，由对应 UI 示例或业务入口传给 `runtime.plugins`。

## Component Intelligence 工作台

扫描 Vue 3 项目后可浏览真实组件、类型、示例、关系和诊断，使用本地文件或 SQLite 保存独立示例资产。运行 `pnpm workbench:component-intelligence --root . --project packages/components --scan` 打开本地工作台。已有索引时，点「索引状态 → 全量扫描」可以重新读取源码。完整用法见 [工作台文档](./packages/component-intelligence-workbench/README.md) 和[本地验收记录](./packages/component-intelligence-workbench/review/README.md)。

### 从图谱打开源码

在关系图谱中选中组件后，点击定义或成员源码旁的「在编辑器打开」。VS Code 和 WebStorm 可以直接定位到对应行列。

![ConfigTable 关系图谱中的源码跳转入口](./packages/component-intelligence-workbench/review/open-in-editor.jpg)

### 设置编辑器优先顺序

在「项目配置 → 源码跳转」可以调整顺序、移除编辑器或加入 IntelliJ IDEA。默认依次尝试 VS Code、WebStorm、用户默认编辑器，设置保存在本地。

![源码跳转设置中的默认编辑器优先顺序](./packages/component-intelligence-workbench/review/editor-priority.jpg)

## 开发

```bash
# 安装依赖
pnpm install

# 检查工作区依赖和运行时循环引用
pnpm check:dependencies

# 启动组件聚合 playground
pnpm dev:components

# 启动轻量 ConfigForm playground
pnpm dev:config-form

# 构建核心包
pnpm build

# 运行测试
pnpm test

# 类型检查（含 defineField 推导测试）
pnpm typecheck
```

### 依赖检查

CI 在安装依赖后运行 `pnpm check:dependencies`。本地可在构建前运行同一命令，也可以单独运行以下检查。

- `pnpm check:knip` 用 Knip 检查各工作区未使用、未声明或无法解析的依赖，以及 pnpm catalog 引用。
- `pnpm check:depcruise` 用 dependency-cruiser 检查 `packages`、`playgrounds` 和 `docs/vitepress` 中的运行时循环引用、未声明依赖和无法解析的导入。仅由类型引用形成的环可以通过检查。

两个命令只报告问题。处理未使用的依赖前，请核对动态加载、生成的示例工程和对外类型声明。需要补充入口或例外时，尽量在 [Knip 配置](./knip.config.ts) 中限定到具体工作区，或在 [dependency-cruiser 配置](./.dependency-cruiser.mjs) 中限定到具体导入路径。

## 已发布 npm 制品验收

`pnpm test:pack` 与 `pnpm test:pack:browser` 仍验证本地打包结果。以下命令单独验证 [12 月 12 日发布任务](https://github.com/moluoxixi/vue-components/actions/runs/48984189605/job/150663759688) 的七个指定版本，不需要先构建本地包：

```bash
# Node.js 24 + npm 11，空缓存，默认不加载仓库依赖
node scripts/verify-published-packages.mjs --registry

# 组合安装失败时可单包定位，不能代替整组通过
node scripts/verify-published-packages.mjs --registry --only=i18n-tool

# 浏览器另测：需先按上文安装仓库依赖
pnpm exec playwright install chromium
node scripts/verify-published-packages.mjs --registry --browser
```

版本和 SHA-512 固定在 [验收清单](./scripts/registry-package-verifier.mjs)。每次在临时目录使用官方 npm 源生成新锁并执行 `npm ci --ignore-scripts`，不继承工作区覆盖配置。默认检查依赖树、导出文件、Node 导入、类型解析和 CLI 帮助输出；浏览器模式独立检查 Vite 打包、Chromium 导入、样式和 i18n-tool UI。任一环节失败均返回非零状态，不回退到本地包。

## 导航站点与部署

导航首页直接复用本仓库的 VitePress 文档主题，并连接仓库内的四个应用入口。组件文档下方的分类、搜索与示例保持可用；中文和英文首页都提供导航。

| 入口              | 站点路径                                          | 源码目录                            |
| ----------------- | ------------------------------------------------- | ----------------------------------- |
| 统一导航          | `/`                                               | `docs/vitepress`                    |
| 组件库文档        | `/components/`                                    | `docs/vitepress` 与各组件原有文档   |
| ConfigForm 设计器 | `/config-form-playground/designer.html#/projects` | `packages/ConfigForm/workbench`     |
| 组件演示          | `/components-playground/`                         | `playgrounds/components-playground` |
| Vue Playground    | `/vue-playground/`                                | `playgrounds/vue-playground`        |

建议使用 Node.js 24 LTS，或 `.node-version` 对应的 Node.js 22 最新补丁版，按仓库的 `packageManager` 安装 pnpm，运行：

```bash
pnpm install --frozen-lockfile
pnpm build:site
pnpm preview:site
```

`build:site` 调用现有 `scripts/build-pages.mjs`，将根路径 `/` 的完整产物写入 `out/`。Sites 的 `.openai/hosting.json` 指向这个目录；任何支持静态文件的托管服务也可以直接部署它。GitHub Pages 继续使用 `pnpm build:pages`，默认前缀为 `/vue-components/`，产物为 `dist/pages/`。

文档构建默认同步 GitHub 仓库信息；在没有 GitHub API 访问的环境，可使用仓库已有的 `VITE_DOCS_REPOSITORY_METADATA_PROVIDER=local` 环境变量，从本地 Git 生成元数据。该选项保留 GitHub 源码链接。

设计器的浏览器独立模式支持项目、模板、设计、预览、导出及 IndexedDB 本地保存。AI 生成、AI 修改和 MCP 功能需要连接原有 `@moluoxixi/config-form-local` 工作区；静态部署不会启动这些本地服务。Vue Playground 使用原有在线依赖加载机制，运行示例时需要访问其配置的模块 CDN。

站点发布使用本仓库的完整源码与锁文件，导航和部署适配也在仓库内维护。更新 GitHub 源码后需要重新构建并发布，当前 Sites 发布不会自动跟随 GitHub 的每次提交。

## License

MIT
