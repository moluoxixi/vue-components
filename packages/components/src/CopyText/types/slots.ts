import type { HeadlessCopyTextDefaultScope } from '../../HeadlessCopyText'

export interface CopyTextSlots {
  /** 自定义待复制文本的展示方式，插槽参数中可读取 text。 */
  default?: (scope: Pick<HeadlessCopyTextDefaultScope, 'text'>) => any
  /** 根据复制中、成功或失败状态替换按钮图标。 */
  icon?: (scope: HeadlessCopyTextDefaultScope) => any
}
