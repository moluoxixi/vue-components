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
  if (code === 'TYPE_STRUCTURE_LIMIT')
    return '索引保留了类型原文。可在关系图谱选中组件并展开「相关类型」，查看可定位的类型声明。'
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
