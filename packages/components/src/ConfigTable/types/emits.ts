import type { RequestTableResult } from '@moluoxixi/hooks'
import type {
  HeadlessTableColumnOrderState,
  HeadlessTableColumnVisibilityState,
  HeadlessTableModeChange,
} from '../../HeadlessTable'
import type { ConfigTablePageChangeParams } from './pagination'
import type {
  ConfigTableCellParams,
  ConfigTableColumnSettingChange,
  ConfigTableColumnWidthState,
  ConfigTableRow,
} from './table'

export interface ConfigTableEmits {
  /** 单击单元格时触发，返回当前行、列、索引和鼠标事件。 */
  (event: 'cellClick', params: ConfigTableCellParams): void
  /** 双击单元格时触发，返回当前行、列、索引和鼠标事件。 */
  (event: 'cellDblClick', params: ConfigTableCellParams): void
  /** 远程查询成功后触发，返回当前页数据和总记录数。 */
  (event: 'loaded', result: RequestTableResult<ConfigTableRow>): void
  /** 远程查询失败时触发，返回请求错误。 */
  (event: 'error', error: Error): void
  /** 用户切换页码或每页条数后触发，返回最新的 currentPage 和 pageSize。 */
  (event: 'pageChange', params: ConfigTablePageChangeParams): void
  /** 通过实例方法改变表格、行或单元格的模式时触发，返回变化范围和操作信息。 */
  (event: 'modeChange', change: HeadlessTableModeChange): void
  /** 应用列设置后同步新的列顺序。 */
  (event: 'update:columnOrder', value: HeadlessTableColumnOrderState): void
  /** 应用列设置后同步每列的显示状态。 */
  (event: 'update:columnVisibility', value: HeadlessTableColumnVisibilityState): void
  /** 应用列设置后同步每列的宽度。 */
  (event: 'update:columnWidths', value: ConfigTableColumnWidthState): void
  /** 应用列设置时一次返回列顺序、显示状态和宽度。 */
  (event: 'columnSettingChange', value: ConfigTableColumnSettingChange): void
}
