import type { Component } from 'vue'
import type { HeadlessTableModeApi } from './mode'
import type {
  HeadlessTableBaseScope,
  HeadlessTableColumn,
  HeadlessTableEmptyScope,
  HeadlessTableRow,
} from './table'

export interface HeadlessTableDefaultScope<TRow extends HeadlessTableRow = HeadlessTableRow>
  extends HeadlessTableBaseScope<TRow>, Omit<
    HeadlessTableModeApi<TRow, HeadlessTableColumn<TRow>>,
    'mode'
  > {
  Cell: HeadlessTableCellComponent<TRow>
  Header: HeadlessTableHeaderComponent<TRow>
  Empty: HeadlessTableEmptyComponent
  getCellValue: (
    row: TRow,
    column: HeadlessTableColumn<TRow>,
    rowIndex: number,
    columnIndex: number,
  ) => any
  getRawCellValue: (
    row: TRow,
    column: HeadlessTableColumn<TRow>,
    rowIndex: number,
  ) => any
  getColumnId: (column: HeadlessTableColumn<TRow>, columnIndex?: number) => string
  getColumnLabel: (column: HeadlessTableColumn<TRow>, columnIndex?: number) => string
}

export interface HeadlessTableCellComponentProps<TRow extends HeadlessTableRow = HeadlessTableRow> {
  row: TRow
  column: HeadlessTableColumn<TRow>
  rowIndex: number
  columnIndex: number
}

export interface HeadlessTableHeaderComponentProps<TRow extends HeadlessTableRow = HeadlessTableRow> {
  column: HeadlessTableColumn<TRow>
  columnIndex: number
}

export type HeadlessTableCellComponent<TRow extends HeadlessTableRow = HeadlessTableRow>
  = Component<HeadlessTableCellComponentProps<TRow>>

export type HeadlessTableHeaderComponent<TRow extends HeadlessTableRow = HeadlessTableRow>
  = Component<HeadlessTableHeaderComponentProps<TRow>>

export type HeadlessTableEmptyComponent = Component<Record<string, never>>

export interface HeadlessTableSlots<TRow extends HeadlessTableRow = HeadlessTableRow> {
  /** 获取当前表格状态以及 Cell、Header、Empty 渲染组件，自行组织表格结构。 */
  default?: (scope: HeadlessTableDefaultScope<TRow>) => any
  /** 在表格没有数据时自定义空状态。 */
  empty?: (scope: HeadlessTableEmptyScope<TRow>) => any
  /** 按列配置的插槽名渲染表头、单元格或编辑器。 */
  [name: string]: ((scope: any) => any) | undefined
}
