import type { Page } from '../types/workbench.js'

export function page<T>(items: T[], query: URLSearchParams): Page<T> {
  const offset = Number(query.get('offset') ?? 0)
  const limit = Number(query.get('limit') ?? 24)
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
    throw new Error('分页参数应为非负偏移量和 1–100 条记录。')
  return { items: items.slice(offset, offset + limit), total: items.length, offset, limit }
}
