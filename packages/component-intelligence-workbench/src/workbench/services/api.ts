import type { SourceRange } from '@moluoxixi/ai-doc-assistant'
import { ElMessage } from 'element-plus'
import 'element-plus/es/components/message/style/css'

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export async function apiResponse(path: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers)
  headers.set('X-Component-Intelligence', '1')
  if (options.body && !headers.has('Content-Type'))
    headers.set('Content-Type', 'application/json')
  const response = await fetch(`/api${path}`, { ...options, headers })
  if (response.ok)
    return response
  const issue: unknown = await response.json().catch(() => undefined)
  const message = issue && typeof issue === 'object' && 'error' in issue && typeof issue.error === 'string' ? issue.error : undefined
  throw new Error(message ?? `本地服务返回 ${response.status}。`)
}

export async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await apiResponse(path, options)
  return response.json() as Promise<T>
}

export function post<T>(path: string, value: unknown, signal?: AbortSignal) {
  return request<T>(path, { method: 'POST', body: JSON.stringify(value), signal })
}

export function params(values: Record<string, string | number | undefined>) {
  return new URLSearchParams(Object.entries(values).filter((item): item is [string, string | number] => item[1] !== undefined && item[1] !== '').map(([key, value]) => [key, String(value)])).toString()
}

const dateFormatter = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
export function dateLabel(value?: string) {
  return value ? dateFormatter.format(new Date(value)) : '尚未扫描'
}

export function sourceLabel(source: SourceRange) {
  return `${source.path}:${source.start.line}${source.end.line > source.start.line ? `–${source.end.line}` : ''}`
}

export function preferredImportPath(name: string, paths: readonly string[]) {
  return paths.find(path => path.endsWith(`/${name}`)) ?? paths[0]
}

export const visibilityNames = { public: '公开', internal: '内部', unknown: '待确认' }
export const statusNames = { success: '成功', partial: '部分解析', failed: '失败' }
export const diagnosticSeverityNames = { error: '错误', warning: '警告', info: '提示' }

export function diagnosticHint(code: string) {
  if (code === 'VUE_TYPES_UNAVAILABLE')
    return '工作区内无法解析 Vue 类型。请核对项目依赖和 tsconfig。使用共享依赖时，在可信的仓库根目录以 --root . --project packages/components 启动，将示例路径换成组件子包，再全量扫描。'
  if (code === 'NO_COMPONENTS')
    return '请将 --project 指向包含 Vue 组件源码的目录，检查附加排除目录有没有覆盖源码。'
  if (code === 'FRAMEWORK_UNSUPPORTED')
    return '未识别到 Vue 项目。请确认扫描目录包含 Vue 组件源码或声明 Vue 依赖的 package.json。'
  if (code === 'TSCONFIG_5083' || code === 'TSCONFIG_6053')
    return '请检查 tsconfig 中的 extends 和引用路径，确保共享配置在 --root 授权范围内且文件可读。'
  if (code === 'TYPE_STRUCTURE_LIMIT')
    return '已保留原文和引用。可打开源码或关系图谱查看完整声明。'
  if (code === 'EXPORT_SOURCE_NOT_FOUND')
    return '检查入口是否只指向构建产物。需要分析该入口时，请提供可定位的源码导出路径。'
  if (code === 'EVENT_SIGNATURE_INCOMPLETE')
    return '请检查事件声明有没有标明参数名称和类型，例如 defineEmits 中的参数元组。'
  if (code === 'SLOT_SCOPE_INCOMPLETE')
    return '请核对 defineSlots 中声明的插槽参数，以及它引用的类型。'
  if (code === 'EXPOSE_INCOMPLETE')
    return '请核对 defineExpose 传入的成员。动态组成的对象可能无法通过静态分析确认。'
  if (code.startsWith('TSCONFIG') || code.includes('TYPE'))
    return '核对 tsconfig、路径别名和类型定义是否在配置的扫描范围内。'
  if (code.includes('EXPORT'))
    return '核对入口文件的导出、别名和 package.json 的 exports。'
  if (code.includes('COMPONENT') || code.includes('FRAMEWORK'))
    return '核对扫描目录、Vue 依赖以及组件是否有静态声明或可解析的导出。'
  if (code.includes('EXAMPLE'))
    return '核对示例中的导入路径和组件绑定。'
  return '打开源码证据核对相关声明，修改后刷新索引。'
}

export const exampleKinds = { story: 'Story', demo: 'Demo', test: '测试', usage: '业务使用' }
export const assetStatusNames = { unverified: '待校验', passed: '静态检查通过', issues: '需复核', failed: '检查失败' }
export const impactNames = { current: '依据有效', changed: '组件 API 已变化', missing: '关联组件缺失', unverified: '缺少知识依据' }

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    ElMessage.success('已复制')
  }
  catch {
    ElMessage.error('复制失败，可手动选中内容复制。')
  }
}

export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
