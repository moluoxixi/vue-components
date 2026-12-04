# ConfigForm 工作台体验核验

使用内置物料搭建同一个工作室预约示例。左侧基线取自改造前的本地运行版本 `bbf248e1`，右侧是当前工作台。核验素材放在开发目录中，示例内容用于体验对照。

## 改造前后的关键界面

| 场景         | 改造前                                                                    | 当前实现                                                                |
| ------------ | ------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 首次访问     | [项目空状态](before/first-run.png)                                        | [项目空状态](after/first-run.png)                                       |
| 项目管理     | [项目列表](before/projects.png)                                           | [项目列表](after/projects.png)                                          |
| 新建工程     | [创建项目](before/project-creation.png)                                   | [创建项目](after/project-creation.png)                                  |
| 空画布       | [空画板](before/empty-canvas.png)                                         | [查找并添加组件](after/empty-canvas.png)                                |
| 物料与组件库 | [物料](before/components.png) · [库管理](before/libraries.png)            | [物料](after/components.png) · [库管理](after/libraries.png)            |
| 页面组织     | [侧栏](before/pages.png) · [管理页](before/page-management.png)           | [侧栏新建](after/pages.png) · [管理页](after/page-management.png)       |
| 设计与联动   | [画布与图层](before/design-1440.png) · [联动编辑](before/interaction.png) | [画布与图层](after/design-1440.png) · [联动编辑](after/interaction.png) |
| AI 编辑      | [悬浮请求框](before/ai.png)                                               | [工作台侧栏](after/ai.png)                                              |
| 体验与交付   | [页面预览](before/preview.png) · [交付](before/handoff.png)               | [页面预览](after/preview.png) · [交付](after/handoff.png)               |

[桌面左右核验实拍](compare-desktop.png) · [手机左右核验实拍](compare-mobile.png) · [真实模型的前后对照](after/ai-official-proposal.png) · [可导入的预约示例](studio-visit.json)

## 问题与处理

| 走查发现                                                                        | 实际调整                                                                                                       |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 空状态主要引向表单模板，空画布只有提示文字                                      | 项目首屏直接进入新建流程，空画布的查找按钮打开物料侧栏并聚焦搜索。唯一匹配项可用 Enter 插入。                  |
| 导航与检查器合计 668px，1280px 时中间只剩 612px。900px 窗口会自动切到平板画板。 | 默认侧栏总宽 576px。缩放由画板断点和画布相机分别管理，侧栏最大宽度给画布留出至少 440px。窄窗使用按需面板。     |
| 物料名称在窄侧栏中断字，手机顶栏会隐藏同名项目和页面的标题                      | 默认物料栏使用单列，拉宽后恢复双列。手机顶栏保留项目或页面标题。                                               |
| 拖拽候选有轮廓，但插入层级不容易读出；选中的深层节点可能在列表可视区外          | 在画布提示目标容器、插槽和位置，选择时展开祖先并滚动到图层。图层右键打开已有的排序和嵌套操作。                 |
| 双击选中组件后焦点落在搜索框，尺寸输入要反复键入单位                            | 双击聚焦属性区首个可编辑控件。长度支持方向键以原单位增减，Shift 加快调整。                                     |
| AI 请求遮住画布，预览结果与设计工具分离                                         | 输入、范围和确认留在检查器侧栏，前后运行预览进入画布。可以看完提议回到设计，修改后由版本检查防止误应用旧提议。 |
| 同名项目和页面重复出现在工具栏，交付说明占据代码视野                            | 合并同名面包屑。交付只展示运行提示，分离详细说明与下载选项。预览显示当前目标宽度。                             |

## 设计与交互规范

- 画布区采用低对比点阵、细边界、页面名称和像素宽度。工作台使用现有 `--wb-*` 语义主题变量，业务页面继续按自身样式渲染。
- 工具栏和列表以 12–13px UI 字号组织，页面和空状态标题使用更高层级。宽度和缩放数字用等宽字形。间距沿用项目 Tailwind 0–4 级，管理页首段内容与页头保留 16px 间距。
- 保留 Lucide 图标、5px 工具按钮圆角与细分隔线。主操作使用实底，次要操作使用边框或文字。筛选、选中和焦点有独立反馈。
- 图层菜单沿用原有键盘操作。侧栏分隔线支持鼠标和键盘调整，双击恢复默认。Cmd/Ctrl 加滚轮围绕指针缩放，Shift+1 适应画布。
- 表单控件、菜单、弹窗和不可用原因沿用现有组件与提示机制。新增控件状态过渡为 120ms，尊重系统的减少动态效果设置。

## 实测视口

| 视口        | 改造前画布工作区 | 当前画布工作区 | 对照                                                       |
| ----------- | ---------------: | -------------: | ---------------------------------------------------------- |
| 1920 × 1080 |           1252px |         1344px | [前](before/design-1920.png) · [后](after/design-1920.png) |
| 1440 × 900  |            772px |          864px | [前](before/design-1440.png) · [后](after/design-1440.png) |
| 1280 × 800  |            612px |          704px | [前](before/design-1280.png) · [后](after/design-1280.png) |
| 900 × 760   |            900px |          900px | [前](before/design-900.png) · [后](after/design-900.png)   |
| 390 × 844   |            390px |          390px | [前](before/design-390.png) · [后](after/design-390.png)   |

前三行测量两侧面板展开时的中心区域。900px 使用按需面板，桌面画板显示宽度从 720px 调整为 825px，页面断点保持桌面。手机核验右侧运行在固定 390 × 844 像素的 iframe 内。

## 参考资料

查看了 Figma 官方社区文件和公开预览，以及 Locofy Builder 的官方操作演示。Figma 完整编辑和 Locofy Builder 工作区均要求登录。研究中关注了图层与检查器联动、画布缩放、工作模式切换和源码交接。 [Figma 文件导航](https://help.figma.com/hc/en-us/articles/15297425105303-Explore-design-files) · [Figma 属性侧栏](https://help.figma.com/hc/en-us/articles/360039832014-Design-prototype-and-explore-layer-properties-in-the-right-sidebar) · [Figma 官方社区示例](https://www.figma.com/community/file/1499455316701927850) · [Locofy Builder Tour](https://www.locofy.ai/docs/url/builder/)
