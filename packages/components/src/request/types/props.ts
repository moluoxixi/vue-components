import type { QueryKeyBase } from '@moluoxixi/hooks'

export type RequestOptionRecord = Record<string, any>
export type RequestParamsRecord = Record<string, unknown>

export interface RequestOptionsComponentProps<
  TOption extends RequestOptionRecord = RequestOptionRecord,
  TParams extends RequestParamsRecord = RequestParamsRecord,
> {
  /** 根据传入的筛选条件异步返回选项数组。 */
  query: (params: TParams) => Promise<TOption[]>
  /** 传给 query 的筛选条件。参数变化时使用新的条件查询。 */
  params?: TParams
  /** 请求缓存键。不同数据源应使用不同的键，避免复用错误的数据。 */
  cacheKey?: QueryKeyBase
  /** 是否自动执行请求。可在筛选条件就绪后再设为 true。 */
  enabled?: boolean
  /** 缓存数据保持新鲜的时长，单位为毫秒。 */
  staleTime?: number
}
