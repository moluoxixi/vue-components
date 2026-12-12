import type { ComponentRecord } from '@moluoxixi/ai-doc-assistant'
import type { GraphEdge } from '../../shared'

export const relationLabels = { 'imports': '导入', 'renders': '渲染', 'forwards-attrs': '属性转发', 'composition': '组件组合', 'exports': '导出', 'usage': '真实使用', 'type': '类型引用' } satisfies Record<GraphEdge['kind'], string>
export const componentRelationKinds = ['imports', 'renders', 'forwards-attrs', 'composition'] as const

export interface RelationLink {
  id: string
  from: string
  to: string
  edges: GraphEdge[]
}

export const isDirected = (link: RelationLink) => link.edges.some(edge => edge.kind !== 'composition')

export function groupExportPaths(entries: ComponentRecord['exports']) {
  type Binding = ComponentRecord['exports'][number] & { id: string }
  const published = new Map<string, Binding[]>()
  const local = new Map<string, Binding[]>()
  for (const entry of entries) {
    const paths = entry.importPath ? published : local
    const path = entry.importPath ?? entry.entry
    const bindings = paths.get(path) ?? []
    const id = JSON.stringify([entry.importPath, entry.entry, entry.name, entry.conditions])
    bindings.push({ ...entry, id })
    paths.set(path, bindings)
  }
  return [
    { id: 'exports', label: '公开入口', paths: [...published] },
    { id: 'files', label: '源码导出', paths: [...local] },
  ]
}

export function groupRelations(edges: GraphEdge[]) {
  const links = new Map<string, RelationLink>()
  for (const edge of edges) {
    const id = JSON.stringify([edge.from, edge.to])
    const link = links.get(id) ?? { id, from: edge.from, to: edge.to, edges: [] }
    link.edges.push(edge)
    links.set(id, link)
  }
  return [...links.values()]
}
