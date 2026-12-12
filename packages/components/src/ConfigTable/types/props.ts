import type { QueryKeyBase, RequestTableQuery } from '@moluoxixi/hooks'
import type { TableV2Props } from 'element-plus'
import type {
  HeadlessTableColumnOrderState,
  HeadlessTableColumnVisibilityState,
  HeadlessTableMode,
  HeadlessTableRendererMap,
  HeadlessTableRendererRegistry,
  HeadlessTableRowKey,
} from '../../HeadlessTable'
import type { ConfigTablePaginationProps } from './pagination'
import type {
  ConfigTableColumn,
  ConfigTableColumnConfig,
  ConfigTableColumnWidthState,
  ConfigTablePaneConfig,
  ConfigTableRenderSlots,
  ConfigTableRow,
  ConfigTableRowClass,
} from './table'

export interface ConfigTableProps {
  /** 列配置列表，定义各列对应的字段、表头和单元格渲染方式。 */
  columns?: ConfigTableColumn[]
  /** 静态行数据。配置 query 时改为显示请求返回的当前页数据。 */
  data?: ConfigTableRow[]
  /** 整张表的渲染模式。可通过组件公开的方法单独设置某一行或单元格的模式。 */
  mode?: HeadlessTableMode
  /** 返回每行稳定的唯一标识，供行和单元格在切换模式时识别同一条记录。 */
  getRowId?: (row: ConfigTableRow, rowIndex: number) => HeadlessTableRowKey | undefined
  /** 透传给 ElTableV2 的配置，可通过 rowClassName 按行设置样式。 */
  tableProps?: Partial<TableV2Props> & {
    rowClassName?: ConfigTableRowClass
  }
  /** 表格级插槽渲染函数配置。 */
  slots?: ConfigTableRenderSlots
  /** 输出无效 slot/renderer 配置的开发期警告。 */
  diagnostics?: boolean
  /** 当前表格局部 renderer，优先于 registry。 */
  renderers?: HeadlessTableRendererMap<ConfigTableRow>
  /** 当前表格使用的 renderer registry。 */
  rendererRegistry?: HeadlessTableRendererRegistry
  /** 受控或初始列顺序，未列出的列按源顺序追加。 */
  columnOrder?: HeadlessTableColumnOrderState
  /** 受控或初始列显隐状态，优先于 column.visible。 */
  columnVisibility?: HeadlessTableColumnVisibilityState
  /** 受控列宽，按 column.id 或 field 映射到像素值。 */
  columnWidths?: ConfigTableColumnWidthState
  /** 内置列配置面板，可调整列宽、顺序和显隐。 */
  pane?: boolean | ConfigTablePaneConfig
  /**
   * 旧版列设置面板配置。新代码请使用 pane。
   * @deprecated Use pane instead.
   */
  columnConfig?: boolean | ConfigTableColumnConfig
  /** 没有可显示的行时使用的提示文字。 */
  emptyText?: string
  /** 高亮行的索引，从 0 开始。设为 -1 时不高亮。 */
  currentRowIndex?: number
  /** 远程查询函数，接收业务参数、currentPage 和 pageSize，返回包含 data、total 的结果。 */
  query?: RequestTableQuery<ConfigTableRow>
  /** 传给 query 的业务筛选条件，与分页参数合并后发起请求。 */
  params?: Record<string, unknown>
  /** 请求缓存键。不同数据源应使用不同的键，避免复用错误的数据。 */
  cacheKey?: QueryKeyBase
  /** 是否自动执行请求。可在筛选条件就绪后再设为 true。 */
  enabled?: boolean
  /** 缓存数据保持新鲜的时长，单位为毫秒。 */
  staleTime?: number
  /** 显示或隐藏分页栏，也可传入分页配置。远程请求时默认显示。 */
  pagination?: boolean | ConfigTablePaginationProps
  /** 非请求模式下的分页总数，默认为 data.length。 */
  total?: number
  /** 筛选参数变化时是否自动回到第 1 页。 */
  resetPageOnParamsChange?: boolean
  /** 当前页码，从第 1 页开始。 */
  currentPage?: number
  /** 每页显示的记录数。 */
  pageSize?: number
  /** 表格宽度。数字表示像素，字符串按 CSS 宽度解析并响应容器变化。 */
  width?: number | string
  /** 虚拟表格高度，单位为像素。 */
  height?: number
  /** 每行的高度，单位为像素。 */
  rowHeight?: number
  /** 表头高度，单位为像素。 */
  headerHeight?: number
  /** 没有单独指定宽度的列所使用的像素宽度。 */
  defaultColumnWidth?: number
  /** 列设置允许的最小宽度，未设置时不限制源列宽。 */
  minColumnWidth?: number
  /** 列设置允许的最大宽度，未设置时不限制源列宽。 */
  maxColumnWidth?: number
  /** 列设置输入框的步进值。 */
  columnWidthStep?: number
  /** 标识一行数据的唯一字段名。使用行编辑状态时建议绑定稳定的业务主键。 */
  rowKey?: string
}
