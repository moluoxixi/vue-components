import type { RequestTableResult } from '@moluoxixi/hooks'
import type { PopoverTableColumn, PopoverTableRow } from './props'

export interface PopoverTableCellParams {
  row: PopoverTableRow
  column: PopoverTableColumn
  rowIndex: number
  columnIndex: number
  event: MouseEvent
}

/**
 * PopoverTableSelect 外层组件事件。
 */
export interface PopoverTableSelectEmits {
  /** 输入框获得焦点、打开弹层时触发。 */
  (event: 'focus'): void
  /** 输入框失去焦点时触发。 */
  (event: 'blur'): void
  /** 按回车确认当前行时触发，返回该行数据。 */
  (event: 'enter', row: PopoverTableRow): void
  /** 清空输入框并关闭弹层时触发。 */
  (event: 'clear'): void
  /** 已开启继续加载且仍有数据时，滚动到表格底部触发。 */
  (event: 'loadMore'): void
  /** 选择表格行时触发，返回选中的行数据。 */
  (event: 'select', row: PopoverTableRow): void
  /** 输入内容更新时触发，返回最新文本。 */
  (event: 'input', value: string): void
  /** 远程查询成功后触发，返回当前页数据和总记录数。 */
  (event: 'loaded', result: RequestTableResult<PopoverTableRow>): void
  /** 远程查询失败时触发，返回请求错误。 */
  (event: 'error', error: Error): void
  /** 用户切换页码或每页条数后触发，返回最新的 currentPage 和 pageSize。 */
  (event: 'pageChange', params: { currentPage: number, pageSize: number }): void
}

/**
 * PopoverTableSelectBase 表格事件。
 */
export interface PopoverTableSelectBaseEmits {
  /** 确认选择时返回对应的行。 */
  (event: 'select', row: PopoverTableRow): void
  /** 单击单元格时返回行列信息和鼠标事件。 */
  (event: 'cellClick', params: PopoverTableCellParams): void
  /** 双击单元格时返回行列信息和鼠标事件。 */
  (event: 'cellDblClick', params: PopoverTableCellParams): void
  /** 启用触底检测后，滚动至底部阈值时触发。 */
  (event: 'scrollBoundary', payload: { direction: 'bottom' }): void
  /** 按回车确认高亮行时返回该行。 */
  (event: 'enter', row: PopoverTableRow): void
}
