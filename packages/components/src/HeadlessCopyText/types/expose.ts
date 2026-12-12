export interface HeadlessCopyTextExpose {
  /** 将指定文本写入剪贴板。省略文本时使用组件的 text。 */
  copy: (text?: string) => Promise<void>
  /** 清除复制结果和错误提示。 */
  reset: () => void
}
