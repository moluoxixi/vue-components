import type { VNodeChild } from 'vue'
import type {
  ConfigTableEmptyScope,
  ConfigTableSlotScope,
} from './table'

export interface ConfigTableSlots {
  /** 表格没有数据时显示的内容，可根据空状态参数自定义提示。 */
  empty?: (scope: ConfigTableEmptyScope) => VNodeChild
  /** 按列配置中的插槽名自定义单元格、编辑器或表头。 */
  [name: string]:
    | ((params: ConfigTableSlotScope) => VNodeChild)
    | ((scope: ConfigTableEmptyScope) => VNodeChild)
    | undefined
}
