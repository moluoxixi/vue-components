import type { HeadlessTableModeChange } from './mode'

export interface HeadlessTableEmits {
  /** 通过实例方法改变表格、行或单元格的模式时触发，返回变化范围和操作信息。 */
  (event: 'modeChange', change: HeadlessTableModeChange): void
}
