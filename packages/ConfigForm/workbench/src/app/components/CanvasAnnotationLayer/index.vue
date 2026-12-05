<script setup lang="ts">
import type { StudioLayerChatTarget } from '@moluoxixi/config-form-studio/client'
import type { CanvasAnnotationMarker, CanvasAnnotationTarget } from '../../types'
import { computed, onBeforeUnmount, shallowRef, watch } from 'vue'

interface RenderedNode {
  surfaceId: string
  nodeId: string
  element: Element
  bounds: DOMRect
}

const props = defineProps<{
  editor?: HTMLElement
  surfaceId: string
  preview: boolean
  active: boolean
  scale?: number
  chinese: boolean
  markers: readonly CanvasAnnotationMarker[]
}>()
const emit = defineEmits<{
  pick: [target: CanvasAnnotationTarget]
  edit: [id: string, anchor: CanvasAnnotationTarget['anchor']]
  cancel: []
}>()

const host = shallowRef<{ frame: HTMLIFrameElement, document: Document }>()
const nodes = shallowRef<RenderedNode[]>([])
const highlight = shallowRef<DOMRect>()
const region = shallowRef<DOMRect>()
let start: { id: number, x: number, y: number, surfaceId?: string } | undefined
let detachRuntime: (() => void) | undefined
let measureFrame = 0
const scale = computed(() => Math.max(0.05, props.scale ?? 1))
const annotatedIds = computed(() => new Set(props.markers.flatMap(({ target }) => [target.nodeId, ...(target.relatedNodeIds ?? [])])))

function rectStyle(bounds: DOMRect) {
  return { left: `${bounds.left}px`, top: `${bounds.top}px`, width: `${bounds.width}px`, height: `${bounds.height}px` }
}

function nodeBounds(element: Element): DOMRect {
  const control = element.classList.contains('mx-config-form__cell') && element.childElementCount === 1
    ? element.firstElementChild
    : undefined
  const bounds = control?.getBoundingClientRect()
  return bounds?.width && bounds.height ? bounds : element.getBoundingClientRect()
}

function unionBounds(items: readonly RenderedNode[]): DOMRect {
  const left = Math.min(...items.map(item => item.bounds.left))
  const top = Math.min(...items.map(item => item.bounds.top))
  return new DOMRect(left, top, Math.max(...items.map(item => item.bounds.right)) - left, Math.max(...items.map(item => item.bounds.bottom)) - top)
}

function currentNodes(target: StudioLayerChatTarget): RenderedNode[] {
  const ids = [target.nodeId, ...(target.relatedNodeIds ?? [])]
  return ids.flatMap((id) => {
    const first = nodes.value.find(node => node.surfaceId === target.surfaceId && node.nodeId === id)
    return first ? [first] : []
  })
}

const pins = computed(() => {
  const count = new Map<string, number>()
  return props.markers.flatMap((marker) => {
    const targets = currentNodes(marker.target)
    if (!targets.length)
      return []
    const bounds = unionBounds(targets)
    const key = `${targets[0]!.surfaceId}:${targets[0]!.nodeId}`
    const offset = count.get(key) ?? 0
    count.set(key, offset + 1)
    return [{ marker, style: {
      left: `${Math.max(14 / scale.value, bounds.right - (12 + offset * 25) / scale.value)}px`,
      top: `${Math.max(14 / scale.value, bounds.top + 3 / scale.value)}px`,
      transform: `translate(-50%, -50%) scale(${1 / scale.value})`,
    } }]
  })
})

function measure(): void {
  const document = host.value?.document
  if (!document)
    return
  nodes.value = Array.from(document.querySelectorAll('[data-config-node-id]')).flatMap((element) => {
    const nodeId = element.getAttribute('data-config-node-id')
    const surfaceId = props.preview
      ? element.closest('.runtime-host-experience-instance')?.getAttribute('data-surface-id')
      : props.surfaceId
    if (!nodeId || !surfaceId || (!props.active && !annotatedIds.value.has(nodeId)) || element.closest('[data-config-node-state~="candidate"]'))
      return []
    const bounds = nodeBounds(element)
    return bounds.width > 0 && bounds.height > 0 ? [{ surfaceId, nodeId, element, bounds }] : []
  })
}

function scheduleMeasure(): void {
  if (!measureFrame) {
    measureFrame = requestAnimationFrame(() => {
      measureFrame = 0
      measure()
    })
  }
}

function anchorFor(target: StudioLayerChatTarget): CanvasAnnotationTarget['anchor'] | undefined {
  const frame = host.value?.frame
  const elements = currentNodes(target)
  if (!frame || !elements.length)
    return
  const initial = unionBounds(elements)
  return {
    contextElement: frame,
    focus: options => frame.focus(options),
    getBoundingClientRect() {
      const contents = elements.filter(item => item.element.isConnected).map(item => ({ ...item, bounds: nodeBounds(item.element) }))
      const bounds = contents.length ? unionBounds(contents) : initial
      const frameBounds = frame.getBoundingClientRect()
      const xScale = frameBounds.width / Math.max(1, frame.clientWidth)
      const yScale = frameBounds.height / Math.max(1, frame.clientHeight)
      return new DOMRect(frameBounds.left + bounds.left * xScale, frameBounds.top + bounds.top * yScale, bounds.width * xScale, bounds.height * yScale)
    },
  }
}

function edit(marker: CanvasAnnotationMarker, event: MouseEvent): void {
  const anchor = anchorFor(marker.target)
  const pin = event.currentTarget as HTMLButtonElement
  if (anchor)
    emit('edit', marker.id, { ...anchor, focus: options => pin.focus(options) })
}

function locate(id: string): boolean {
  const marker = props.markers.find(item => item.id === id)
  const first = marker && currentNodes(marker.target)[0]
  if (!first)
    return false
  first.element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  host.value?.document.getElementById(`annotation-${id}`)?.focus({ preventScroll: true })
  return true
}

defineExpose({ locate })

function nodeAt(x: number, y: number): RenderedNode | undefined {
  const direct = host.value?.document.elementFromPoint(x, y)?.closest('[data-config-node-id]')
  const containsPoint = ({ bounds }: RenderedNode) => x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom
  const node = nodes.value.find(item => item.element === direct && containsPoint(item))
  if (props.preview || node)
    return node
  // The design renderer is inert; its geometry still identifies the visible component.
  return nodes.value.findLast(containsPoint)
}

function publish(targets: RenderedNode[]): void {
  const first = targets[0]
  if (!first)
    return
  const relatedNodeIds = [...new Set(targets.slice(1).map(item => item.nodeId))].filter(id => id !== first.nodeId)
  const target: StudioLayerChatTarget = {
    surfaceId: first.surfaceId,
    nodeId: first.nodeId,
    ...(relatedNodeIds.length ? { relatedNodeIds } : {}),
  }
  const anchor = anchorFor(target)
  if (anchor)
    emit('pick', { target, anchor })
}

function inRegion(bounds: DOMRect, surfaceId?: string): RenderedNode[] {
  const hit = nodes.value.filter(({ bounds: node }) => node.left < bounds.right && node.right > bounds.left && node.top < bounds.bottom && node.bottom > bounds.top)
  const scope = surfaceId ?? hit.at(-1)?.surfaceId
  const matching = hit.filter(node => node.surfaceId === scope)
  return matching.filter(node => !matching.some(other => other !== node && node.element.contains(other.element)))
}

function isCanvasInput(event: Event): boolean {
  const target = event.target
  return props.active && !(target && 'closest' in target && typeof target.closest === 'function' && target.closest('.runtime-host-annotation-layer'))
}

function suppress(event: Event): void {
  event.preventDefault()
  event.stopImmediatePropagation()
}

function pointerDown(event: PointerEvent): void {
  if (!isCanvasInput(event) || event.button !== 0 || !event.isPrimary)
    return
  suppress(event)
  measure()
  const { pointerId, clientX: x, clientY: y } = event
  start = { id: pointerId, x, y, surfaceId: nodeAt(x, y)?.surfaceId }
  host.value?.document.documentElement.setPointerCapture(pointerId)
}

function pointerMove(event: PointerEvent): void {
  if (!isCanvasInput(event) || !event.isPrimary)
    return
  event.stopImmediatePropagation()
  const { clientX: x, clientY: y } = event
  if (start?.id === event.pointerId && (region.value || Math.hypot(x - start.x, y - start.y) * scale.value >= 8)) {
    region.value = new DOMRect(Math.min(x, start.x), Math.min(y, start.y), Math.abs(x - start.x), Math.abs(y - start.y))
    highlight.value = undefined
  }
  else {
    highlight.value = nodeAt(x, y)?.bounds
  }
}

function clearPointer(): void {
  start = undefined
  region.value = undefined
  highlight.value = undefined
}

function pointerUp(event: PointerEvent): void {
  if (!isCanvasInput(event))
    return
  suppress(event)
  if (start?.id !== event.pointerId)
    return
  measure()
  const node = nodeAt(event.clientX, event.clientY)
  const targets = region.value ? inRegion(region.value, start.surfaceId) : node ? [node] : []
  clearPointer()
  publish(targets)
}

function connect(): void {
  const selector = props.preview ? '.preview-workspace iframe[data-preview-runtime-host]' : 'iframe[data-design-runtime-variant="canvas"]'
  const frame = props.editor?.querySelector<HTMLIFrameElement>(selector)
  const document = frame?.contentDocument
  if (host.value?.document === document)
    return
  detachRuntime?.()
  if (!frame || !document?.body)
    return
  host.value = { frame, document }
  const controller = new AbortController()
  const eventOptions = { capture: true, signal: controller.signal }
  const runtime = document.querySelector('#runtime-host')
  const observer = new MutationObserver(scheduleMeasure)
  if (runtime)
    observer.observe(runtime, { subtree: true, childList: true, attributes: true })
  const dimensions = new ResizeObserver(scheduleMeasure)
  if (runtime)
    dimensions.observe(runtime)
  document.addEventListener('scroll', scheduleMeasure, eventOptions)
  document.defaultView?.addEventListener('resize', scheduleMeasure, { signal: controller.signal })
  document.addEventListener('pointerdown', pointerDown, eventOptions)
  document.addEventListener('pointermove', pointerMove, eventOptions)
  document.addEventListener('pointerup', pointerUp, eventOptions)
  document.addEventListener('pointercancel', clearPointer, eventOptions)
  document.addEventListener('pointerleave', () => highlight.value = undefined, { signal: controller.signal })
  document.addEventListener('click', (event) => {
    if (isCanvasInput(event)) {
      suppress(event)
      if (event.detail === 0) {
        const target = event.target
        const element = target && 'closest' in target && typeof target.closest === 'function'
          ? target.closest('[data-config-node-id]')
          : undefined
        const node = nodes.value.find(item => item.element === element)
        if (node)
          publish([node])
      }
    }
  }, eventOptions)
  for (const type of ['submit', 'contextmenu'] as const)
    document.addEventListener(type, event => isCanvasInput(event) && suppress(event), eventOptions)
  document.addEventListener('keydown', (event) => {
    if (props.active && event.key === 'Escape' && !event.isComposing) {
      suppress(event)
      clearPointer()
      emit('cancel')
    }
  }, eventOptions)
  detachRuntime = () => {
    controller.abort()
    observer.disconnect()
    dimensions.disconnect()
    cancelAnimationFrame(measureFrame)
    measureFrame = 0
    delete document.documentElement.dataset.runtimeAnnotating
    clearPointer()
    nodes.value = []
    host.value = undefined
  }
  measure()
}

watch([() => props.editor, () => props.preview, () => props.active || props.markers.length > 0], ([editor, , enabled], _, onCleanup) => {
  if (!editor || !enabled)
    return
  const observer = new MutationObserver(connect)
  observer.observe(editor, { childList: true, subtree: true })
  editor.addEventListener('load', connect, true)
  connect()
  onCleanup(() => {
    observer.disconnect()
    editor.removeEventListener('load', connect, true)
    detachRuntime?.()
    detachRuntime = undefined
  })
}, { immediate: true, flush: 'post' })

watch([host, () => props.active], ([value, active]) => {
  if (value)
    value.document.documentElement.toggleAttribute('data-runtime-annotating', active)
  if (!active)
    clearPointer()
})

watch([() => props.surfaceId, () => props.markers, () => props.active], scheduleMeasure)
onBeforeUnmount(() => cancelAnimationFrame(measureFrame))
</script>

<template>
  <Teleport v-if="host?.document.body" :to="host.document.body">
    <div class="runtime-host-annotation-layer">
      <div v-if="props.active && (region || highlight)" class="runtime-host-annotation-outline" :class="{ 'is-region': region }" :style="rectStyle((region ?? highlight)!)" aria-hidden="true" />
      <button
        v-for="pin in pins"
        :id="`annotation-${pin.marker.id}`"
        :key="pin.marker.id"
        type="button"
        class="runtime-host-annotation-pin"
        :style="pin.style"
        :title="`${pin.marker.label} · ${pin.marker.text}`"
        :aria-label="props.chinese ? `编辑批注 ${pin.marker.number} · ${pin.marker.label}` : `Edit annotation ${pin.marker.number} · ${pin.marker.label}`"
        aria-haspopup="dialog"
        @pointerdown.stop
        @click.stop.prevent="edit(pin.marker, $event)"
      >
        {{ pin.marker.number }}
      </button>
    </div>
  </Teleport>
</template>
