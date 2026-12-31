# 架构

## 设计文档与投影

`ProjectDocument` 是 Studio 的设计源文档，包含 Surface、Dataset、Resource、主题和
Registry 锁。所有正式设计修改通过 Model 命令与原子事务进入历史；面板展开、搜索、
未提交输入和体验实例状态不写回文档。

```mermaid
flowchart TD
    Designer[可视化设计器] --> Transactions[Model 校验与事务]
    AI[SDK / MCP] --> Transactions
    Transactions --> Document[ProjectDocument]
    Document --> Compiler[Compiler / Canonical IR]
    Compiler --> Backend[Vue Backend]
    Backend --> Preview[设计 / 体验预览]
    Compiler --> Source[Source Generator]
    Source --> Files[Vue 源码文件集]
```

设计、体验与源码使用同一文档语义。Design 聚焦一个 Surface；Experience 运行页面历史、
浮层实例、参数和结果事务。预览采用隔离 iframe 与数据协议，源码在无 DOM 环境中生成。
源码文件不是设计模型的第二份可写状态。

## 当前分层

| 层 / 包                      | 责任                                                               |
| ---------------------------- | ------------------------------------------------------------------ |
| Core                         | JSON、值引用、reaction、Data Source 和布局等纯协议与服务           |
| Headless                     | `useForm` 持有字段、值作用域、联动、校验与提交状态                 |
| Runtime                      | 组件解析、控件事件绑定、布局、只读展示和数据源视图订阅             |
| Runtime UI adapters          | Element Plus / Ant Design Vue 真实组件与绑定预设                   |
| Model                        | 项目、资产、引用、版本校验、事务、历史、Repository 和 transfer     |
| Compiler                     | 编译、能力诊断、Canonical IR 和增量缓存                            |
| Vue backend                  | 将 Canonical IR 投影为 Runtime 可执行配置                          |
| Designer / Designer adapters | 单 Surface 的结构、布局、属性、校验和受控交互编辑                  |
| Prototype Runtime            | 无 DOM 会话核心、实例隔离；独立 Vue 浮层 host                      |
| Source                       | 无 DOM 生成器、文件集与只读源码 Viewer                             |
| Studio SDK                   | 纯数据 preset、配置创作和源码生成；独立 HTTP Repository 客户端入口 |
| Local                        | 文件 Repository、HTTP/SSE、本地 CLI 与 MCP，托管构建后的设计器     |
| Workbench                    | 私有应用组合根，组合设计、项目管理、体验与源码交付                 |

生产依赖主链是 Core → Headless → Runtime → UI adapters。
Core、Headless、Runtime 不反向依赖 Designer、Workbench 或 Prototype Runtime。
Designer 不拥有项目仓库、生产副作用或源码宿主命令。

Source 不依赖 Designer、Workbench、具体 UI 组件或 Repository。宿主分别注入
provider component resolver、ConfigForm binding resolver 和 Resource reader；原生 Vue
生成不接收 binding resolver。Studio SDK 的生产入口不导入 SFC、CSS、Monaco 或 DOM。

## 生产表单的所有权

`@moluoxixi/config-form-headless` 定义 `useForm`，`@moluoxixi/config-form` 再导出同一函数。
创建表单时传入 `fields`、`valueSchema`、`readonly` 和 `reactionProjection`。用
`initialValues` 初始化内部值，或用 `values` 接入宿主的可写 ref。手写控件通过
`form.defineField` 或 `form.bindField` 使用同一实例的值、校验、行身份和提交过程。

`<ConfigForm :form="form" />` 与两种 UI 适配器直接读取实例。视图切换或卸载时释放订阅和控件绑定，
表单保留字段、值和服务端错误。创建表单的 Vue 作用域结束时销毁实例，在作用域外创建时由宿主调用
`form.dispose()`。行重排按 `nodeId` 和包含稳定 `rowId` 的 `scope` 定位字段。

## 视觉属性的本轮方案

通用视觉面板沿用节点 `props.style` 和现有属性命令，覆盖尺寸、间距、外观和排版。
`style` 和 `class` 作为通用呈现属性通过当前模型与编译校验，不要求每种物料重复声明。
多选、撤销重做、保存恢复使用已有事务，不增加另一份设计状态或 `node.design`。
非对象形式的 style，以及面板支持属性的 kebab-case 别名，保持受限只读，避免覆盖既有
表达或引入同一 CSS 属性的冲突写法；其他对象键在编辑时保留。

Compiler、Vue backend、Runtime 和两种源码模式必须保留相同的视觉值。源码生成的布局
样式作为默认值与用户 style 组合，并保留声明顺序，避免改变 CSS 简写与长写的优先级。
本轮不增加节点级断点样式；现有断点只表达已支持的表单布局。

## Inspector 的表单复用

每个 Inspector 的 `DesignerPropertyForm` 创建一个 `useForm` 实例并交给渲染器。节点的普通属性、
通用视觉属性与校验字段，或表单级属性与响应式布局字段，都由 setter 和权威值投影成
Headless `defineField` 条目。尺寸、颜色等专用 setter 保留各自的交互，共用字段绑定与
本地编辑状态。

已有 `ConfigFormNode` 的 component nodes 与 slots 承载标签页、折叠分组和嵌入组件，
不增加新布局 DSL。字段条目完整地进入模型；搜索只筛选布局，标签页仅隐藏内容并保留
挂载，避免切换界面时清除草稿和错误。复杂的数据绑定、交互编辑器和校验实验室仍是
Vue 组件，不把这些界面或命令伪装成字段。

本地状态按属性路径标识字段，管理草稿、合法值解析、错误提示与命令后的权威值回灌。
提交一个字段不会清除其他字段的草稿；选区变化会重置草稿，每个条目执行独立的只读
限制并在权限变化时清理对应草稿。继承值仅用于显示，聚焦后直接离开控件不会把它
写成显式值。
多选条目保留每个节点的权威属性值和混合标志，避免把混合值误认为继承值；外部更新
这些值时清理对应草稿和错误。切换 Surface 也会清理草稿，即使节点 ID 与显示值相同。

表单 renderer 负责字段呈现与绑定；Designer 仍负责选区、多选修改、路径命令、事务和
历史。内存中的字段配置、组件和解析函数不进入 `ProjectDocument`。设计文档与 Runtime
执行配置继续分别表达设计意图和运行需求，本轮不新增 DSL，也不改变持久化合同。

断点启用是创建或删除覆盖配置的命令，直接使用开关控件；覆盖对象不映射为 boolean
字段。列数、跨度和标签宽度等可编辑值仍使用统一属性表单。画布与体验预览的 ConfigForm 渲染
实际 UI。校验实验室用独立的 `useForm` 实例执行样例校验，完成后立即销毁。

## 保存与并发

浏览器模式使用 IndexedDB；文件工作区通过 Local 服务使用文件 Repository。
一个工作区只有一个权威仓库，不双写，也不在连接失败时静默切换到另一存储。

AI 与可视化编辑共用事务、revision、CAS 和幂等提交规则。文件服务协调写入，SSE 通知
客户端变化；有未保存编辑时保留草稿并提示冲突。预览、源码产物和导出绑定明确 revision，
生成后保留不可变 artifact，不能读取新配置却交付旧源码。

## 生成约束

- 相同文档与选项产生相同文件，不写随机 ID 或生成时间；失败返回可定位诊断。
- 嵌入资源按 metadata 与内容分离，缺失内容不能生成缺图工程；URL 资源不由生成器下载。
- 默认 CSS 原生工程的运行依赖与裸包 import 只允许 Vue、Vue Router 和目标 UI 库。
  Vite、TypeScript 等构建工具属于 `devDependencies`。
- 原生工程不依赖 ConfigForm、`@moluoxixi/*`、`@config-form/*`，不复制解释器或
  Prototype Runtime。Required 与 RuleSet 生成可读的工程内代码。
  CSS 产物不依赖 Zod；Tailwind v4 的部分校验使用 Zod，以生成器实际产物为准。
- ConfigForm 绑定产物通过公开的 `useForm` 创建每个页面或浮层的表单。带校验的交互先在当前实例
  执行字段或整表校验，成功后再调用宿主动作。两种输出独立生成。
- 生成器不产生业务函数桩、HTTP 占位、字符串 action ref 或待绑定事件元数据。

生产 Runtime 的 `props.onX` 宿主函数只存在于内存配置，不进入设计文档、IR、
Preview transport 或源码生成。Dataset 查询由共享服务负责，物料不复制查询实现。

## 当前版本

| 合同                                            | 当前版本  |
| ----------------------------------------------- | --------- |
| ProjectDocument                                 | 8         |
| SurfaceGraph / Registry snapshot                | 3 / 3     |
| ProjectTheme                                    | 1         |
| Project / Surface / Dataset / Resource transfer | 1         |
| Canonical IR / Compiler                         | 7 / 8.0.0 |
| RuleSet                                         | 2         |
| Prototype session / Safe Expression             | 1 / 1     |

Reader 只接受精确当前合同，旧、未来、缺失或混合版本均拒绝。改变持久化结构时必须同时
审查 Reader、Writer、编译、预览、生成与测试，不增加双读或历史合同适配层。
本轮不升模型版本。源码导入的 [历史研究](./source-import.md)不纳入当前实施范围，
不添加来源或能力字段；若有真实需求重启，需要独立设计、版本化和验证完整合同。
