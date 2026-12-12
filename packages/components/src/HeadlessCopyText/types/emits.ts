export interface HeadlessCopyTextEmits {
  /** 写入剪贴板成功后触发，返回实际复制的文本。 */
  (event: 'copy', text: string): void
  /** 写入剪贴板失败时触发，返回错误对象。 */
  (event: 'error', error: Error): void
}
