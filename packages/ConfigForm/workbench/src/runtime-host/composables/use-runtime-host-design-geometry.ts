import type {
  ConfigFormRuntimeEditorBridge,
  ConfigFormRuntimeNodeMetadata,
} from '@moluoxixi/config-form'
import type { ModelJsonObject } from '@moluoxixi/config-form-model'
import type { CSSProperties, Ref } from 'vue'
import type { RuntimeHostGeometryPayload, RuntimeHostPayloadV7, RuntimeHostToParentMessageV7 } from '../types'
import { hitTestDesignNodes } from '@moluoxixi/config-form-model'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'

interface RuntimeHostDesignGeometryState {
  candidateId?: string
  candidateUsesFallback?: boolean
  canvasWidth?: number
  variant: 'canvas' | 'drag-visual'
}

export function useRuntimeHostDesignGeometry(options: {
  design: Readonly<Ref<RuntimeHostDesignGeometryState | undefined>>
  postMessage: (message: RuntimeHostPayloadV7<RuntimeHostToParentMessageV7>) => void
  runtimeMode: Ref<'design' | 'experience'>
  surfaceId: Ref<string>
}) {
  const { design, postMessage, runtimeMode, surfaceId } = options
  const stage = useTemplateRef<HTMLElement>('stage')
  const ghostOffset = ref<{ x: number, y: number }>()
  const registeredNodes = new Map<string, {
    depth: number
    element: HTMLElement
    metadata: ConfigFormRuntimeNodeMetadata<ModelJsonObject>
    order: number
  }>()
  let nodeGeometry: RuntimeHostGeometryPayload['nodes'] | undefined
  let geometryFrame: number | undefined
  let nodeOrder = 0
  let geometryObserver: ResizeObserver | undefined
  let touchPress: { event: PointerEvent, timer: ReturnType<typeof setTimeout> } | undefined
  let multiTouch = false

  function rectPayload(rect: DOMRect) {
    return {
      bottom: rect.bottom,
      height: rect.height,
      left: rect.left,
      right: rect.right,
      top: rect.top,
      width: rect.width,
    }
  }

  function scheduleGeometry(): void {
    nodeGeometry = undefined
    if (runtimeMode.value !== 'design' || design.value?.variant !== 'canvas' || geometryFrame !== undefined)
      return
    geometryFrame = window.requestAnimationFrame(emitGeometry)
  }

  function flushGeometry(): void {
    nodeGeometry = undefined
    if (geometryFrame !== undefined)
      window.cancelAnimationFrame(geometryFrame)
    geometryFrame = undefined
    emitGeometry()
  }

  function readNodeGeometry(): RuntimeHostGeometryPayload['nodes'] {
    return nodeGeometry ??= Array.from(registeredNodes.values(), registration => ({
      depth: registration.depth,
      nodeId: registration.metadata.nodeId,
      order: registration.order,
      path: registration.metadata.path,
      rect: rectPayload(registration.element.getBoundingClientRect()),
      ...(registration.metadata.slot ? { slot: registration.metadata.slot } : {}),
    }))
  }

  function emitGeometry(): void {
    geometryFrame = undefined
    const stageElement = stage.value
    if (!stageElement || runtimeMode.value !== 'design')
      return
    const form = stageElement.querySelector<HTMLElement>('form') ?? stageElement
    const layout = stageElement.querySelector<HTMLElement>('[data-config-form-responsive-layout]')
    const surfaceRect = rectPayload(form.getBoundingClientRect())
    postMessage({
      type: 'design.geometry',
      surfaceId: surfaceId.value,
      payload: {
        ...(layout ? { layoutRect: rectPayload(layout.getBoundingClientRect()) } : {}),
        nodes: readNodeGeometry(),
        surfaceRect,
        viewport: {
          height: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight, surfaceRect.bottom),
          width: document.documentElement.clientWidth,
        },
      },
    })
  }

  function registerDesignNode(
    metadata: ConfigFormRuntimeNodeMetadata<ModelJsonObject>,
    element: HTMLElement,
  ): () => void {
    const key = metadata.nodeId
    const current = registeredNodes.get(key)
    if (current && current.element !== element)
      geometryObserver?.unobserve(current.element)
    const registration = {
      depth: metadata.path.split('.').filter(Boolean).length,
      element,
      metadata,
      order: current?.order ?? nodeOrder++,
    }
    registeredNodes.set(key, registration)
    geometryObserver?.observe(element)
    scheduleGeometry()
    return () => {
      if (registeredNodes.get(key) !== registration)
        return
      geometryObserver?.unobserve(element)
      registeredNodes.delete(key)
      scheduleGeometry()
    }
  }

  const designEditor: ConfigFormRuntimeEditorBridge<ModelJsonObject> = {
    registerNode: registerDesignNode,
    getNodeAttrs: (metadata) => {
      const candidate = design.value?.candidateId === metadata.nodeId
      const states = [
        candidate ? 'candidate' : '',
        candidate && design.value?.candidateUsesFallback ? 'visual-source' : '',
      ].filter(Boolean).join(' ')
      return {
        'data-config-node-state': states || undefined,
        'role': 'presentation',
      }
    },
  }

  const stageStyle = computed<CSSProperties | undefined>(() => {
    if (runtimeMode.value !== 'design' || design.value?.variant !== 'drag-visual')
      return undefined
    return {
      position: 'absolute',
      top: '0',
      left: '0',
      width: `${Math.max(1, design.value.canvasWidth ?? 1)}px`,
      transform: ghostOffset.value
        ? `translate(${-ghostOffset.value.x}px, ${-ghostOffset.value.y}px)`
        : undefined,
      transformOrigin: 'top left',
    }
  })

  function updateGhostOffset(): void {
    if (runtimeMode.value !== 'design' || design.value?.variant !== 'drag-visual' || !design.value.candidateId)
      return
    const stageElement = stage.value
    const candidate = registeredNodes.get(design.value.candidateId)?.element
    if (!stageElement || !candidate)
      return
    const stageRect = stageElement.getBoundingClientRect()
    const candidateRect = candidate.getBoundingClientRect()
    ghostOffset.value = {
      x: candidateRect.left - stageRect.left,
      y: candidateRect.top - stageRect.top,
    }
  }

  function deepestDesignNode(clientX: number, clientY: number): string | undefined {
    const nodes = readNodeGeometry()
    const candidate = design.value?.candidateId
    const hits = candidate ? nodes.filter(node => node.nodeId !== candidate) : nodes
    return hitTestDesignNodes({ x: clientX, y: clientY }, hits)[0]?.nodeId
  }

  function postDesignPointer(type: 'design.pointerDown' | 'design.pointerMove' | 'design.pointerUp' | 'design.pointerCancel', event: PointerEvent): void {
    if (runtimeMode.value !== 'design' || design.value?.variant !== 'canvas')
      return
    if (event.pointerType === 'touch' && (!event.isPrimary || multiTouch))
      return
    if (touchPress?.event.pointerId === event.pointerId && type !== 'design.pointerDown') {
      const initial = touchPress.event
      if (type !== 'design.pointerMove' || Math.hypot(event.clientX - initial.clientX, event.clientY - initial.clientY) > 8)
        clearTouchPress()
    }
    postMessage({
      type,
      surfaceId: surfaceId.value,
      payload: {
        button: event.button,
        clientX: event.clientX,
        clientY: event.clientY,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        nodeId: deepestDesignNode(event.clientX, event.clientY),
        pointerId: event.pointerId,
        shiftKey: event.shiftKey,
      },
    })
  }

  function handleDesignPointerDown(event: PointerEvent): void {
    if (runtimeMode.value !== 'design' || design.value?.variant !== 'canvas')
      return
    event.preventDefault()
    postDesignPointer('design.pointerDown', event)
    if (event.pointerType === 'touch' && event.isPrimary && !multiTouch) {
      clearTouchPress()
      touchPress = {
        event,
        timer: setTimeout(() => {
          postDesignPointer('design.pointerCancel', event)
          handleDesignContextMenu(event)
        }, 480),
      }
    }
  }

  function clearTouchPress(): void {
    if (touchPress)
      clearTimeout(touchPress.timer)
    touchPress = undefined
  }

  function handleDesignTouchChange(event: TouchEvent): void {
    if (runtimeMode.value !== 'design' || design.value?.variant !== 'canvas')
      return
    if (event.touches.length > 1 && !multiTouch) {
      if (touchPress)
        postDesignPointer('design.pointerCancel', touchPress.event)
      multiTouch = true
    }
    else if (!event.touches.length) {
      multiTouch = false
    }
  }

  // Context menus are surfaced by the parent designer; the iframe only
  // forwards the hit and suppresses the native menu.
  function handleDesignContextMenu(event: MouseEvent): void {
    if (runtimeMode.value !== 'design' || design.value?.variant !== 'canvas')
      return
    event.preventDefault()
    postMessage({
      type: 'design.contextMenu',
      surfaceId: surfaceId.value,
      payload: {
        button: 2,
        clientX: event.clientX,
        clientY: event.clientY,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        nodeId: deepestDesignNode(event.clientX, event.clientY),
        pointerId: 0,
        shiftKey: event.shiftKey,
      },
    })
  }

  async function sync(): Promise<void> {
    if (runtimeMode.value === 'design' && design.value?.variant === 'drag-visual') {
      updateGhostOffset()
      return
    }
    if (stage.value)
      geometryObserver?.observe(stage.value)
    await nextTick()
    flushGeometry()
  }

  function reset(): void {
    ghostOffset.value = undefined
  }

  onMounted(() => {
    window.addEventListener('resize', scheduleGeometry)
    window.addEventListener('scroll', scheduleGeometry, true)
    if (typeof ResizeObserver !== 'undefined') {
      geometryObserver = new ResizeObserver(() => {
        if (design.value?.variant === 'drag-visual')
          updateGhostOffset()
        else
          scheduleGeometry()
      })
      if (stage.value)
        geometryObserver.observe(stage.value)
      registeredNodes.forEach(registration => geometryObserver?.observe(registration.element))
    }
  })
  onBeforeUnmount(() => {
    clearTouchPress()
    window.removeEventListener('resize', scheduleGeometry)
    window.removeEventListener('scroll', scheduleGeometry, true)
    if (geometryFrame !== undefined)
      window.cancelAnimationFrame(geometryFrame)
    geometryObserver?.disconnect()
    registeredNodes.clear()
  })

  return {
    designEditor,
    handleDesignContextMenu,
    handleDesignPointerDown,
    handleDesignTouchChange,
    postDesignPointer,
    reset,
    stage,
    stageStyle,
    sync,
  }
}
