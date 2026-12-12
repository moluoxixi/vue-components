import type { ComputedRef } from 'vue'
import type { HeadlessTableRowKey } from './table'

export type HeadlessTableMode = 'default' | 'edit'

export interface HeadlessTableRowModeSelectorScope<TRow = Record<string, any>> {
  row: TRow
  rowIndex: number
  rowId: HeadlessTableRowKey
}

export interface HeadlessTableCellModeSelectorScope<
  TRow = Record<string, any>,
  TColumn = unknown,
> extends HeadlessTableRowModeSelectorScope<TRow> {
  column: TColumn
  columnIndex: number
  columnId: string
}

export type HeadlessTableRowModeSelector<TRow = Record<string, any>>
  = (scope: HeadlessTableRowModeSelectorScope<TRow>) => boolean

export type HeadlessTableCellModeSelector<
  TRow = Record<string, any>,
  TColumn = unknown,
> = (scope: HeadlessTableCellModeSelectorScope<TRow, TColumn>) => boolean

export type HeadlessTableModeChange
  = | {
    scope: 'table'
    action: 'set' | 'clear'
    mode: HeadlessTableMode
    previousMode: HeadlessTableMode
  }
  | {
    scope: 'row'
    action: 'set' | 'clear'
    rowId: HeadlessTableRowKey
    mode: HeadlessTableMode
    previousMode: HeadlessTableMode
  }
  | {
    scope: 'cell'
    action: 'set' | 'clear'
    rowId: HeadlessTableRowKey
    columnId: string
    mode: HeadlessTableMode
    previousMode: HeadlessTableMode
  }
  | {
    scope: 'row' | 'cell' | 'all'
    action: 'clearAll'
    cleared: number
    mode: HeadlessTableMode
  }

export interface HeadlessTableModeApi<
  TRow = Record<string, any>,
  TColumn = unknown,
> {
  /** 整张表当前生效的模式。通过方法指定的模式优先于 mode 属性。 */
  mode: ComputedRef<HeadlessTableMode>
  /** 设置整张表格的渲染模式。 */
  setMode: (mode: HeadlessTableMode) => void
  /** 移除整表模式覆盖，恢复使用 mode 属性。 */
  clearMode: () => void
  /** 按行标识或匹配函数设置行的渲染模式。 */
  setRowMode: {
    (rowId: HeadlessTableRowKey, mode: HeadlessTableMode): void
    (selector: HeadlessTableRowModeSelector<TRow>, mode: HeadlessTableMode): void
  }
  /** 按行标识移除该行的模式覆盖。 */
  clearRowMode: (rowId: HeadlessTableRowKey) => void
  /** 传入行标识和列标识，或使用匹配函数，设置单元格的渲染模式。 */
  setCellMode: {
    (rowId: HeadlessTableRowKey, columnId: string, mode: HeadlessTableMode): void
    (selector: HeadlessTableCellModeSelector<TRow, TColumn>, mode: HeadlessTableMode): void
  }
  /** 按行标识和列标识移除单元格的模式覆盖。 */
  clearCellMode: (rowId: HeadlessTableRowKey, columnId: string) => void
  /** 清除所有行级别的模式设置。 */
  clearAllRowModes: () => void
  /** 清除所有单元格级别的模式设置。 */
  clearAllCellModes: () => void
  /** 清除整表、行和单元格的所有模式覆盖。 */
  clearAllModes: () => void
  /** 按行标识读取当前生效的行模式。 */
  getRowMode: (rowId: HeadlessTableRowKey) => HeadlessTableMode
  /** 按行和列标识读取当前生效的单元格模式，依次采用单元格、行和整表的设置。 */
  getCellMode: (rowId: HeadlessTableRowKey, columnId: string) => HeadlessTableMode
}

export interface HeadlessTableCellModeActions {
  setRowMode: (mode: HeadlessTableMode) => void
  clearRowMode: () => void
  setCellMode: (mode: HeadlessTableMode) => void
  clearCellMode: () => void
}
