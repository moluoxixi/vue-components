import type { UseRequestOptionsReturn } from '@moluoxixi/hooks'
import type { RequestOptionRecord } from './props'

export interface RequestOptionsComponentExpose<TOption extends RequestOptionRecord = RequestOptionRecord> {
  /** 使用当前查询参数重新加载候选项。 */
  refetch: UseRequestOptionsReturn<TOption>['refetch']
}
