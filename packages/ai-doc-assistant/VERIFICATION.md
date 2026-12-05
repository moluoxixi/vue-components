# Component Intelligence 验证记录

扫描对象为仓库中的 `packages/components`。Node.js 22.23.1，TypeScript 5.9.3，vue-component-meta 3.1.8。

## 实库扫描

```bash
node packages/ai-doc-assistant/dist/cli.js scan --workspace . --root packages/components --json
```

| 指标                       |          结果 |
| -------------------------- | ------------: |
| 组件                       |            13 |
| 成功、部分成功、失败       |     6 / 7 / 0 |
| Props、Events、Slots       | 138 / 52 / 11 |
| 公开导入路径、组件导出记录 |       11 / 30 |
| 真实用例                   |            83 |
| 去重的类型定义、类型引用   |     109 / 259 |
| 组件关系                   |            13 |
| 诊断                       |             6 |

部分解析的记录保留已有事实。诊断包括大类型的内联展开上限，以及 `./playground-manifest` 只有构建产物入口而缺少可确认的源码导出关系。

## 源码抽查

- `CopyText.resetDelay` 继承自 `HeadlessCopyTextProps`，组件中的 `withDefaults` 将默认值声明为 `2000`。[Props 声明](../components/src/HeadlessCopyText/types/props.ts) · [组件源码](../components/src/CopyText/components/index.vue)
- `CopyText` 的 `copy(text: string)` 对应 `CopyTextEmits` 的调用签名。`icon` 插槽参数指向 `HeadlessCopyTextDefaultScope`。MCP 返回这两处声明和类型定义的实际范围。[Events](../components/src/CopyText/types/emits.ts) · [Slots](../components/src/CopyText/types/slots.ts) · [插槽类型](../components/src/HeadlessCopyText/types/slots.ts)
- `CopyText` 导入并渲染 `HeadlessCopyText`。公开路径为 `@moluoxixi/components` 和 `@moluoxixi/components/CopyText`。链路由包清单、入口和组件模板提供证据。[包清单](../components/package.json) · [公共入口](../components/src/CopyText/index.ts) · [组件模板](../components/src/CopyText/components/index.vue)
- `HeadlessTable` 保留 `TRow` 泛型和 `defineExpose` 对象展开所包含的方法，`ConfigTableRenderNode` 从 TS 文件中的 `defineComponent` 发现。[泛型组件](../components/src/HeadlessTable/components/index.vue) · [脚本组件](../components/src/ConfigTable/components/components/ConfigTableRenderNode.ts)

## JSON 片段

`export CopyText` 返回的 `resetDelay` 记录。声明与默认值分别定位到实际源文件。

```json
{
  "name": "resetDelay",
  "description": "Time before the copied state resets. Set to 0 to keep it until the next command.",
  "type": {
    "raw": "number",
    "shape": {
      "kind": "union",
      "text": "number | undefined",
      "members": [
        {
          "kind": "primitive",
          "text": "undefined"
        },
        {
          "kind": "primitive",
          "text": "number"
        }
      ]
    },
    "references": []
  },
  "source": [
    {
      "path": "src/HeadlessCopyText/types/props.ts",
      "start": {
        "line": 7,
        "column": 3,
        "offset": 279
      },
      "end": {
        "line": 7,
        "column": 22,
        "offset": 298
      }
    }
  ],
  "origin": "inherited",
  "required": false,
  "default": "2000",
  "defaultSource": {
    "path": "src/CopyText/components/index.vue",
    "start": {
      "line": 14,
      "column": 15,
      "offset": 521
    },
    "end": {
      "line": 14,
      "column": 19,
      "offset": 525
    }
  }
}
```

完整 Manifest 以 `validate` 校验得到 `schemaVersion: "1.0.0"` 和 13 个组件。运行 `component-intelligence schema` 可取得机器可读 Schema。

## MCP 端到端

`codex-cli 0.170.0` 通过 Codex app-server 的 stdio 接口启动真实 MCP 进程。在临时线程中通过 `mcpServerStatus/list` 发现 16 个工具，逐项检查描述、输入和输出 Schema，并通过 `mcpServer/tool/call` 完成 17 次调用。测试路径直接调用客户端和服务的协议接口，无模型调用。

| 调用                                                                 | 实际返回摘要                                                                     |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `scan_project`、`get_project_info`                                   | Vue，13 个组件，索引状态 `indexed`                                               |
| `list_components`、`search_components`、`get_component`              | 查询到 `CopyText`，暴露 `copy` 和 `reset`                                        |
| `get_component_props`、`get_component_events`、`get_component_slots` | 默认值 `2000`、`copy(text: string)`、`icon(scope: HeadlessCopyTextDefaultScope)` |
| `get_type_definition`                                                | `src/HeadlessCopyText/types/slots.ts#HeadlessCopyTextDefaultScope`               |
| `list_component_examples`、`get_component_example`                   | 2 个测试用例，首个定位到 `src/CopyText/__tests__/CopyText.test.ts:37`            |
| `get_component_relations`                                            | 两条公开路径，以及指向 `HeadlessCopyText` 的导入和渲染关系                       |
| `get_analysis_diagnostics`                                           | 6 项诊断，含 `EXPORT_SOURCE_NOT_FOUND` 与 `TYPE_STRUCTURE_LIMIT`                 |
| `get_manifest`、`export_manifest`                                    | 单组件作用域和全部 13 个组件的 JSON，完整导出 3,388,458 字节                     |
| `refresh_project`                                                    | 源码未变时复用 13 个组件，状态为 `unchanged`                                     |
| `scan_project` 传入 `..`                                             | `isError: true`，明确报告目录越界                                                |

```text
mount(CopyText, {
      props: {
        text: 'INV-2026-001',
      },
    })
```

官方客户端集成测试另外使用 SDK v2 实测两种传输上的 `2026-07-28`，使用 SDK v1 验证 stdio 初始化兼容。测试编辑一个实际读取的 `model.ts`，刷新后查询结果从 `string` 更新为 `number`。HTTP 测试验证来源检查，CLI 测试验证跨进程缓存和导出文件。

```bash
pnpm test:mcp:component-intelligence
```

[可重复执行的客户端测试](./__e2e__/mcp.test.mjs)

## 构建与回归

- 包内 45 项测试通过。语句覆盖率 88.83%，分支覆盖率 80.65%，函数覆盖率 97.18%，行覆盖率 88.83%。
- 4 项 MCP 与 CLI 集成测试通过，包含两种传输、兼容握手、类型变更刷新和跨进程缓存。
- 工作区 `pnpm build`、`pnpm typecheck` 和 `pnpm test` 通过。VitePress 构建完成并生成 13 份 API 契约。仓库架构校验通过。
- 在工作区外安装打包后的 npm 产物。可执行文件扫描得到 13 个真实组件，程序化 API 从缓存读取并校验 `CopyText` 的 Manifest。Node 可从包的 `/mcp` 和 `/api-contract` 入口导入服务和文档投影。
- 补齐 `@moluoxixi/ai-chat` 的声明产物清单后，`pnpm test:release` 通过。48 项发布测试、8 项路径约定测试及组件 Playground 类型检查均通过。
