export interface HeadlessCopyTextDefaultScope {
  text: string
  disabled: boolean
  copied: boolean
  copying: boolean
  error: Error | null
  copy: (text?: string) => Promise<void>
  reset: () => void
}

export interface HeadlessCopyTextSlots {
  /** 通过插槽参数读取文本和复制状态，调用 copy 或 reset 自定义交互。 */
  default?: (scope: HeadlessCopyTextDefaultScope) => any
}
