import type { HeadlessCopyTextProps } from '../../HeadlessCopyText'

export interface CopyTextProps extends HeadlessCopyTextProps {
  /** 复制成功前显示的提示文字，同时作为按钮的无障碍名称。 */
  copyLabel?: string
  /** 复制成功后显示的提示文字，同时作为按钮的无障碍名称。 */
  copiedLabel?: string
}
