import type { ComponentManifest } from '@moluoxixi/ai-doc-assistant'
import type { GraphData, GraphEdge, GraphNode } from '../../shared/index.js'
import { componentTypeReferences } from '@moluoxixi/ai-doc-assistant'

const componentKey = (id: string) => `c:${id}`
const typeKey = (id: string) => `t:${id}`
const detail = (kind: string, id: string) => `/${kind}/${encodeURIComponent(id)}`
export function buildGraph(manifest: ComponentManifest, root: string | null, kinds: Set<string>, depth: number, componentsOnly = false): GraphData {
  const nodes = new Map<string, GraphNode>()
  const focusedExamples = new Set<string>()
  const edges: GraphEdge[] = []
  function link(edge: GraphEdge) {
    if (!kinds.size || kinds.has(edge.kind))
      edges.push(edge)
  }
  for (const component of manifest.components) {
    const from = componentKey(component.id)
    nodes.set(from, { id: from, label: component.name, kind: 'component', link: detail('components', component.id), source: component.source })
    for (const entry of componentsOnly ? [] : component.exports) {
      const to = `e:${entry.importPath ?? entry.entry}`
      nodes.set(to, { id: to, label: entry.importPath ?? entry.entry, kind: 'export' })
      for (const source of entry.evidence)
        link({ from, to, kind: 'exports', source })
    }
    for (const edge of component.dependencies) {
      link({ from, to: componentKey(edge.to), kind: edge.kind, source: edge.source })
    }
    for (const example of component.examples) {
      if (!componentsOnly) {
        const to = `x:${example.source.path}`
        if (!nodes.has(to) || (from === root && !focusedExamples.has(to))) {
          nodes.set(to, { id: to, label: example.source.path.split('/').at(-1)!, kind: 'example', link: `${detail('examples', component.id)}/${encodeURIComponent(example.id)}` })
          if (from === root)
            focusedExamples.add(to)
        }
        link({ from, to, kind: 'usage', source: example.source })
      }
      for (const item of example.composedWith)
        link({ from, to: componentKey(item), kind: 'composition', source: example.source })
    }
    for (const reference of componentsOnly ? [] : componentTypeReferences(component)) {
      if (reference.id)
        link({ from, to: typeKey(reference.id), kind: 'type', source: reference.source ?? component.source })
    }
  }
  for (const type of componentsOnly ? [] : manifest.types) {
    const from = typeKey(type.id)
    nodes.set(from, { id: from, label: type.name, kind: 'type', link: detail('types', type.id), source: type.source })
    for (const reference of type.references) {
      if (reference.id)
        link({ from, to: typeKey(reference.id), kind: 'type', source: reference.source ?? type.source })
    }
  }
  const adjacent = new Map<string, Set<string>>()
  const validEdges = edges.filter(({ from, to }) => nodes.has(from) && nodes.has(to))
  for (const { from, to } of validEdges) {
    for (const [a, b] of [[from, to], [to, from]]) {
      const set = adjacent.get(a) ?? new Set<string>()
      set.add(b)
      adjacent.set(a, set)
    }
  }
  const focus = root ?? [...nodes.values()].filter(item => item.kind === 'component').sort((a, b) => (adjacent.get(b.id)?.size ?? 0) - (adjacent.get(a.id)?.size ?? 0))[0]?.id
  if (!focus || !nodes.has(focus))
    return { nodes: [], edges: [], omitted: 0 }
  const neighborhood = new Set([focus])
  for (let hop = 0; hop < depth; hop++) {
    for (const member of [...neighborhood])
      adjacent.get(member)?.forEach(id => neighborhood.add(id))
  }
  const selected = new Set([...neighborhood].slice(0, 49))
  const shown = new Map<string, GraphEdge>()
  for (const edge of validEdges) {
    if (selected.has(edge.from) && selected.has(edge.to)) {
      const key = JSON.stringify([edge.from, edge.to, edge.kind])
      const existing = shown.get(key)
      if (!existing) {
        shown.set(key, { ...edge })
      }
      else {
        const matches = (source: GraphEdge['source']) => source.path === edge.source.path && source.start.offset === edge.source.start.offset
        if (!matches(existing.source) && !existing.otherEvidence?.some(matches))
          (existing.otherEvidence ??= []).push(edge.source)
      }
    }
  }
  return { nodes: [...selected].map(id => nodes.get(id)!), edges: [...shown.values()], omitted: neighborhood.size - selected.size }
}
