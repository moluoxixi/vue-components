<script setup lang="ts">
import type { GraphNode } from '../../../../shared'
import type { RelationLink } from '../../../services/relation-links'
import { Crosshair, Minus, Plus } from '@lucide/vue'
import { computed, onMounted, onUnmounted, ref, useId, useTemplateRef, watch } from 'vue'
import { isDirected, relationLabels } from '../../../services/relation-links'

const props = defineProps<{ nodes: GraphNode[], links: RelationLink[], selected: string }>()
const emit = defineEmits<{ select: [id: string] }>()
const svg = useTemplateRef<SVGSVGElement>('canvas')
const pattern = useId()
const arrow = useId()
const highlightedArrow = useId()
const compact = ref(false)
const width = computed(() => compact.value ? 360 : 840)
const height = ref(340)
const halfWidth = 73
const halfHeight = 19
const positions = ref<Record<string, { x: number, y: number }>>({})
const viewport = ref({ scale: 1, x: 0, y: 0 })
const names = computed(() => new Map(props.nodes.map(node => [node.id, node.label])))
const linked = computed(() => new Set(props.links.filter(link => link.from === props.selected || link.to === props.selected).flatMap(link => [link.from, link.to])))
let observer: ResizeObserver | undefined
let drag: { pointer: number, start: DOMPoint, x: number, y: number, id?: string, moved: boolean } | undefined

function reset() {
  viewport.value = { scale: 1, x: 0, y: 0 }
  const center = props.nodes[0]
  if (!center)
    return
  const related = props.nodes.slice(1)
  const inbound = new Set(props.links.filter(link => link.to === center.id).map(link => link.from))
  const outbound = new Set(props.links.filter(link => link.from === center.id).map(link => link.to))
  const ahead = related.filter(node => inbound.has(node.id) || (!outbound.has(node.id) && props.links.some(link => link.from === node.id && inbound.has(link.to))))
  const before = new Set(ahead.map(node => node.id))
  const after = related.filter(node => !before.has(node.id))
  const layout: typeof positions.value = {}
  const sides = [ahead, after]
  if (compact.value) {
    const upper = Math.max(122, Math.ceil(ahead.length / 2) * 53 + 57)
    height.value = upper + Math.max(122, Math.ceil(after.length / 2) * 53 + 57)
    layout[center.id] = { x: width.value / 2, y: upper }
    sides.forEach((nodes, side) => nodes.forEach((node, index) => {
      const row = Math.floor(index / 2)
      const x = index === nodes.length - 1 && index % 2 === 0 ? 180 : index % 2 ? 271 : 89
      layout[node.id] = { x, y: upper + (side ? 1 : -1) * (67 + 53 * row) }
    }))
  }
  else {
    const rows = (count: number) => count > 7 ? Math.ceil(count / 2) : count
    height.value = Math.max(340, Math.max(rows(ahead.length), rows(after.length)) * 54 + 68)
    layout[center.id] = { x: width.value / 2, y: height.value / 2 }
    sides.forEach((nodes, side) => nodes.forEach((node, index) => {
      const limit = rows(nodes.length)
      const column = Math.floor(index / limit)
      const count = Math.min(limit, nodes.length - column * limit)
      const x = nodes.length <= 7 ? 122 : 92 + column * 157
      layout[node.id] = { x: side ? width.value - x : x, y: height.value / 2 + (index % limit - (count - 1) / 2) * 54 }
    }))
  }
  // A component with only callers or only dependencies still belongs in the middle of the canvas.
  const axis = compact.value ? 'y' : 'x'
  const offsets = Object.values(layout).map(point => point[axis])
  const extent = compact.value ? height.value : width.value
  viewport.value[axis] = (extent - Math.min(...offsets) - Math.max(...offsets)) / 2
  positions.value = layout
}

watch([() => props.nodes, compact], reset, { immediate: true })
onMounted(() => {
  observer = new ResizeObserver(([entry]) => compact.value = entry.contentRect.width < 480)
  if (svg.value)
    observer.observe(svg.value)
})
onUnmounted(() => observer?.disconnect())

const drawnLinks = computed(() => {
  const ids = new Set(props.links.map(link => link.id))
  return props.links.flatMap((link) => {
    const a = positions.value[link.from]
    const b = positions.value[link.to]
    if (!a || !b)
      return []
    const x = b.x - a.x
    const y = b.y - a.y
    const distance = Math.hypot(x, y)
    const inset = distance ? Math.min(0.35, 1 / Math.max(Math.abs(x) / (halfWidth + 4), Math.abs(y) / (halfHeight + 4))) : 0
    const bend = ids.has(JSON.stringify([link.to, link.from])) ? 22 : 0
    const path = distance
      ? `M ${a.x + x * inset} ${a.y + y * inset} Q ${(a.x + b.x) / 2 - y / distance * bend} ${(a.y + b.y) / 2 + x / distance * bend} ${b.x - x * inset} ${b.y - y * inset}`
      : `M ${a.x + halfWidth - 27} ${a.y - halfHeight} C ${a.x + halfWidth - 27} ${a.y - 58}, ${a.x + halfWidth + 35} ${a.y - 58}, ${a.x + halfWidth + 5} ${a.y - 7}`
    const directed = isDirected(link)
    const title = `${names.value.get(link.from)} ${directed ? '→' : '＋'} ${names.value.get(link.to)} · ${link.edges.map(edge => relationLabels[edge.kind]).join('、')}`
    return [{ ...link, path, title, directed }]
  })
})

function point(event: PointerEvent) {
  const transform = svg.value?.getScreenCTM()
  return transform ? new DOMPoint(event.clientX, event.clientY).matrixTransform(transform.inverse()) : new DOMPoint()
}
function start(event: PointerEvent, id?: string) {
  if (event.button !== 0 || !svg.value)
    return
  const value = id ? positions.value[id] : viewport.value
  if (!value)
    return
  drag = { pointer: event.pointerId, start: point(event), x: value.x, y: value.y, id, moved: false }
  svg.value.setPointerCapture(event.pointerId)
}
function move(event: PointerEvent) {
  if (!drag || drag.pointer !== event.pointerId)
    return
  const cursor = point(event)
  const dx = cursor.x - drag.start.x
  const dy = cursor.y - drag.start.y
  if (!drag.moved && Math.hypot(dx, dy) < 3)
    return
  drag.moved = true
  if (drag.id) {
    const scale = viewport.value.scale
    positions.value[drag.id] = { x: drag.x + dx / scale, y: drag.y + dy / scale }
  }
  else {
    viewport.value = { ...viewport.value, x: drag.x + dx, y: drag.y + dy }
  }
}
function end(event: PointerEvent) {
  if (drag?.pointer !== event.pointerId)
    return
  if (event.type === 'pointerup' && drag.id && !drag.moved)
    emit('select', drag.id)
  drag = undefined
}
function zoom(change: number) {
  const old = viewport.value
  const next = Math.max(0.55, Math.min(2.8, old.scale * change))
  const ratio = next / old.scale
  viewport.value = { scale: next, x: width.value / 2 - (width.value / 2 - old.x) * ratio, y: height.value / 2 - (height.value / 2 - old.y) * ratio }
}
function labelLines(name: string) {
  const limit = 18
  if (name.length <= limit)
    return [name]
  const split = [...name.slice(0, limit).matchAll(/[A-Z]/g)].at(-1)?.index ?? 0
  const cut = split >= 9 ? split : limit
  const last = name.slice(cut)
  return [name.slice(0, cut), last.length > limit ? `${last.slice(0, limit - 1)}…` : last]
}
</script>

<template>
  <section class="panel graph-panel" aria-label="组件关系画布">
    <div class="graph-toolbar">
      <span>箭头表示引用方向，虚线表示共同使用</span>
      <div class="actions">
        <button type="button" class="icon-button" title="缩小图谱" aria-label="缩小图谱" @click="zoom(1 / 1.18)">
          <Minus :size="17" />
        </button>
        <code>{{ Math.round(viewport.scale * 100) }}%</code>
        <button type="button" class="icon-button" title="放大图谱" aria-label="放大图谱" @click="zoom(1.18)">
          <Plus :size="17" />
        </button>
        <button type="button" class="icon-button" title="重置视图" aria-label="重置视图" @click="reset">
          <Crosshair :size="17" />
        </button>
      </div>
    </div>
    <svg ref="canvas" class="relation-graph" :class="{ 'is-compact': compact }" :viewBox="`0 0 ${width} ${height}`" aria-label="可拖动的组件知识关系图" @pointerdown="start($event)" @pointermove="move" @pointerup="end" @pointercancel="end" @wheel.ctrl.prevent="zoom($event.deltaY < 0 ? 1.1 : 1 / 1.1)">
      <defs>
        <pattern :id="pattern" width="17" height="17" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" class="graph-dot" /></pattern>
        <marker :id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 1 L9 5 L0 9 Z" class="arrow-fill" /></marker>
        <marker :id="highlightedArrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 1 L9 5 L0 9 Z" class="arrow-fill lit" /></marker>
      </defs>
      <rect width="100%" height="100%" :fill="`url(#${pattern})`" />
      <g :transform="`translate(${viewport.x} ${viewport.y}) scale(${viewport.scale})`">
        <path v-for="link in drawnLinks" :key="link.id" :d="link.path" class="graph-edge" :class="{ lit: link.from === props.selected || link.to === props.selected, dashed: !link.directed }" :marker-end="link.directed ? `url(#${link.from === props.selected || link.to === props.selected ? highlightedArrow : arrow})` : undefined">
          <title>{{ link.title }}</title>
        </path>
        <g v-for="node in props.nodes.filter(node => positions[node.id])" :key="node.id" class="graph-node" :class="{ center: props.nodes[0]?.id === node.id, selected: props.selected === node.id, irrel: !linked.has(node.id) && props.selected !== node.id }" :transform="`translate(${positions[node.id].x} ${positions[node.id].y})`" tabindex="0" role="button" :aria-label="`组件 ${node.label}`" :aria-pressed="props.selected === node.id" @pointerdown.stop="start($event, node.id)" @click="$event.detail === 0 && emit('select', node.id)" @keydown.enter.prevent="emit('select', node.id)" @keydown.space.prevent="emit('select', node.id)">
          <title>{{ node.label }}</title><rect :x="-halfWidth" :y="-halfHeight" :width="halfWidth * 2" :height="halfHeight * 2" rx="8" />
          <text text-anchor="middle" :y="node.label.length > 18 ? -3 : 4"><tspan v-for="(line, index) in labelLines(node.label)" :key="index" x="0" :dy="index ? 14 : 0">{{ line }}</tspan></text>
        </g>
      </g>
    </svg>
  </section>
</template>

<style scoped>
.graph-panel { overflow: hidden; }
.graph-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 4px 12px; flex-wrap: wrap; padding: 6px 10px 6px 14px; color: var(--muted); font-size: 12px; }
.relation-graph { display: block; width: 100%; min-height: 240px; max-height: 67dvh; border-top: 1px solid var(--line); background: var(--canvas); cursor: grab; touch-action: none; user-select: none; }
.relation-graph.is-compact { touch-action: pan-y; }
.relation-graph:active { cursor: grabbing; }
.graph-dot { fill: var(--line); }
.graph-edge { stroke: var(--soft); stroke-width: 1.4; fill: none; }
.graph-edge.lit { stroke: var(--accent); stroke-width: 2; }
.graph-edge.dashed { stroke-dasharray: 5 4; }
.arrow-fill { fill: var(--soft); }
.arrow-fill.lit { fill: var(--accent); }
.graph-node { cursor: pointer; }
.graph-node rect { fill: var(--surface); stroke: var(--line-strong); stroke-width: 1.5; }
.graph-node text { fill: var(--text); font: 650 13px var(--mono); pointer-events: none; }
.graph-node.center rect { fill: var(--accent-bg); stroke: var(--accent); }
.graph-node:hover rect, .graph-node.selected rect, .graph-node:focus-visible rect { stroke: var(--accent); stroke-width: 2.5; }
.graph-node.irrel { opacity: .65; }
</style>
