import type { RequestOptionRecord } from './props'

export interface RequestOptionsComponentEmits<TOption extends RequestOptionRecord = RequestOptionRecord> {
  /** 选项加载成功后触发，返回本次取得的选项数组。 */
  (event: 'loaded', options: TOption[]): void
  /** 选项加载失败时触发，返回请求错误。 */
  (event: 'error', error: Error): void
}
