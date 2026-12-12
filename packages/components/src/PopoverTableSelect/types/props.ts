import type { QueryKeyBase, RequestTableQuery } from '@moluoxixi/hooks'
import type { InputInstance, InputProps, PopoverProps } from 'element-plus'
import type { ComponentInternalInstance, ComponentPublicInstance } from 'vue'
import type { ConfigTableColumn, ConfigTableRow } from '../../ConfigTable'
import type { ScheduleOptions } from '../../utils'

export type PopoverTableRow = ConfigTableRow
export type PopoverTableVirtualRef = ComponentPublicInstance | ComponentInternalInstance | InputInstance | HTMLElement | null
export type PopoverTablePopType = 'default' | 'input'
export type PopoverTableSuccessiveShowType = 'enter' | 'input'
export type PopoverTableSelectTrigger = 'click' | 'dblclick' | 'none'
export type ThrottleOrDebounceOptions = ScheduleOptions & { promise?: boolean }

export type PopoverTableColumn = ConfigTableColumn
export type ColumnType = PopoverTableColumn

/**
 * PopoverTableSelect 外层组件契约。
 */
export interface PopoverTableSelectProps {
  /** 输入和选择操作的防抖等待毫秒数。非零时优先于 throttle。 */
  debounce?: number
  /** 限制输入和选择回调频率的间隔毫秒数。 */
  throttle?: number
  /** 传给防抖或节流函数的调度选项。 */
  options?: ThrottleOrDebounceOptions
  /** 使用 input 显示内置输入框，使用 default 时由外部元素触发弹层。 */
  popType?: PopoverTablePopType
  /** 输入框没有已缓存文本时的占位提示。 */
  placeholder?: string
  /** 传给 ElPopover 的弹层配置。 */
  popoverProps?: Partial<PopoverProps>
  /** 传给内置 ElInput 的输入框配置。 */
  inputProps?: Partial<InputProps>
  /** 输入框显示的文本，可通过 v-model:input-value 同步。 */
  inputValue?: string
  /** 指定弹层定位的外部触发元素或组件实例。 */
  virtualRef?: PopoverTableVirtualRef
  /** 选择连续展开弹层的时机。enter 表示按回车确认行，input 表示输入文本。 */
  successiveShowType?: PopoverTableSuccessiveShowType
  /** 输入内容更新后调用，参数为最新文本。 */
  onInput?: (value: string) => void
  /** 是否允许滚动到底部时触发加载更多。 */
  enableLoadMore?: boolean
  /** 是否还有下一批数据。设为 false 后停止触发加载更多。 */
  hasMore?: boolean
  /** 外部加载状态，与远程请求的加载状态共同控制表格提示。 */
  loading?: boolean
  /** 静态行数据。配置 query 时改为显示请求返回的当前页数据。 */
  data?: PopoverTableRow[]
  /** 远程查询函数，接收业务参数、currentPage 和 pageSize，返回包含 data、total 的结果。 */
  query?: RequestTableQuery<PopoverTableRow>
  /** 传给 query 的业务筛选条件，与分页参数合并后发起请求。 */
  params?: Record<string, unknown>
  /** 请求缓存键。不同数据源应使用不同的键，避免复用错误的数据。 */
  cacheKey?: QueryKeyBase
  /** 是否自动执行请求。可在筛选条件就绪后再设为 true。 */
  enabled?: boolean
  /** 缓存数据保持新鲜的时长，单位为毫秒。 */
  staleTime?: number
  /** 远程请求时使用的分页配置，设为 false 隐藏分页栏。 */
  pagination?: boolean | PopoverTablePaginationProps
  /** 筛选参数变化时是否自动回到第 1 页。 */
  resetPageOnParamsChange?: boolean
  /** 当前页码，从第 1 页开始。 */
  currentPage?: number
  /** 每页显示的记录数。 */
  pageSize?: number
}

export type PopoverTableSelectRuntimeProps = Omit<PopoverTableSelectProps, 'inputValue'>

export interface PopoverTablePaginationProps {
  layout?: string
  pageSizes?: number[]
  background?: boolean
  small?: boolean
  hideOnSinglePage?: boolean
  [key: string]: any
}

/**
 * PopoverTableSelectBase 的表格与弹层契约。
 */
export interface PopoverTableSelectBaseProps {
  /** 弹层宽度，可设为 auto 以适配内容。 */
  width?: number | string
  /** 弹层相对于触发元素的显示位置。 */
  placement?: PopoverProps['placement']
  /** 定位弹层和接收键盘事件的触发元素或组件实例。 */
  virtualRef: PopoverTableVirtualRef
  /** 传给 ElPopover 的配置，显示状态和触发元素由组件接管。 */
  popoverProps?: Partial<PopoverProps>
  /** 表格容器高度，数值按像素处理。 */
  height?: string | number
  /** 预留的弹层标识，当前未绑定到 DOM 节点。 */
  id?: string
  /** 弹层中表格的列配置。 */
  columns?: PopoverTableColumn[]
  /** 弹层中显示的行数据。 */
  data?: PopoverTableRow[]
  /** 单击或双击时选择行，none 关闭鼠标选择。 */
  selectTrigger?: PopoverTableSelectTrigger
  /** 弹层的堆叠层级。 */
  zIndex?: number
  /** 加载时显示加载提示。 */
  loading?: boolean
  /** 启用触底检测，并设置距底部多少像素时触发通知。 */
  scrollY?: { enabled: boolean, threshold: number }
}
