import type { HeadlessTableMode } from './mode'
import type { HeadlessTableRendererMap, HeadlessTableRendererRegistry } from './renderer'
import type { HeadlessTableColumn, HeadlessTableEmptyRender, HeadlessTableRow, HeadlessTableRowKey } from './table'

export interface HeadlessTableProps<TRow extends HeadlessTableRow = HeadlessTableRow> {
  /** 列配置列表，定义各列对应的字段、表头和单元格渲染方式。 */
  columns?: HeadlessTableColumn<TRow>[]
  /** 交给默认插槽和渲染器的表格行数据。 */
  data?: TRow[]
  /** 整张表的渲染模式。可通过组件公开的方法单独设置某一行或单元格的模式。 */
  mode?: HeadlessTableMode
  /** 返回每行稳定的唯一标识，供行和单元格在切换模式时识别同一条记录。 */
  getRowId?: (row: TRow, rowIndex: number) => HeadlessTableRowKey
  /** 没有可显示的行时使用的提示文字。 */
  emptyText?: string
  /** 开发时遇到无效的渲染器或插槽配置，是否输出警告。 */
  diagnostics?: boolean
  /** 当前表格的渲染器，优先于局部或全局注册的同名渲染器。 */
  renderers?: HeadlessTableRendererMap<TRow>
  /** 当前表格的渲染器注册表，优先于注入的注册表和全局注册表。 */
  rendererRegistry?: HeadlessTableRendererRegistry
  /** 表格的插槽渲染函数，例如用 empty 定义无数据时的内容。 */
  slots?: {
    empty?: HeadlessTableEmptyRender<TRow>
  }
}
