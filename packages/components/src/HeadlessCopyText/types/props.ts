export interface HeadlessCopyTextProps {
  /** 要写入剪贴板的纯文本。 */
  text: string
  /** 禁用复制操作，插槽仍能读取组件状态。 */
  disabled?: boolean
  /** 复制成功后保留提示的毫秒数。设为 0 时保留至下一次操作。 */
  resetDelay?: number
}
