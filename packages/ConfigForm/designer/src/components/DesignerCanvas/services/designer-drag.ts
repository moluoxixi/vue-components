import type { NodeSubgraph, SurfaceNode } from '@moluoxixi/config-form-model'
import type { DesignerDropTarget } from '../../../graph'
import type { DesignerRegistry } from '../../../registry'
import type {
  CreateDesignerDragControllerOptions,
  DesignerDragAnnouncement,
  DesignerDragController,
  DesignerDragInput,
  DesignerDragOverlaySize,
  DesignerDragSession,
  DesignerDragSource,
  DesignerDropGeometryCandidate,
  DesignerDropTargetResolver,
  DesignerFlowAxis,
  DesignerFlowRect,
  DesignerKeyboardDropTargetsResolver,
  DesignerKeyboardDropTargetValidator,
  DesignerPointerPosition,
} from '../types'
import { shallowRef } from 'vue'

export function resolveDesignerDragOverlayPosition(
  pointer: DesignerPointerPosition,
  pointerOffset: DesignerPointerPosition,
  size: DesignerDragOverlaySize,
): DesignerPointerPosition {
  const clampOffset = (offset: number, extent: number): number => {
    const safeExtent = Math.max(1, extent)
    const edge = Math.min(8, safeExtent / 2)
    return Math.min(Math.max(edge, offset), Math.max(edge, safeExtent - edge))
  }
  return {
    x: pointer.x - clampOffset(pointerOffset.x, size.width),
    y: pointer.y - clampOffset(pointerOffset.y, size.height),
  }
}

/**
 * setPointerCapture throws NotFoundError once the pointer is already released
 * (fast clicks, synthetic events). Capture only backs the lostpointercapture
 * safety net, so a failed capture must not abort the drag start.
 */
export function captureDesignerPointer(target: HTMLElement | undefined, pointerId: number): void {
  try {
    target?.setPointerCapture?.(pointerId)
  }
  catch {}
}

export function resolveDesignerDragVisualHeight(
  measuredHeight: number,
  kind?: 'field' | 'layout' | 'element',
): number {
  return measuredHeight <= 0 && kind === 'layout'
    ? 36
    : Math.max(measuredHeight, 1)
}

export function resolveDesignerAutoScrollDelta(
  point: DesignerPointerPosition,
  rect: Pick<DOMRect, 'bottom' | 'left' | 'right' | 'top'>,
  edgeSize = 48,
  maxSpeed = 18,
): DesignerPointerPosition {
  const axisDelta = (coordinate: number, start: number, end: number): number => {
    if (coordinate < start || coordinate > end)
      return 0
    if (coordinate < start + edgeSize)
      return -Math.ceil(maxSpeed * (1 - (coordinate - start) / edgeSize))
    if (coordinate > end - edgeSize)
      return Math.ceil(maxSpeed * (1 - (end - coordinate) / edgeSize))
    return 0
  }
  return {
    x: axisDelta(point.x, rect.left, rect.right),
    y: axisDelta(point.y, rect.top, rect.bottom),
  }
}

/**
 * Detects whether siblings flow horizontally (flex row / multi-column grid)
 * by looking for a pair of rects that share a row and sit side by side.
 */
export function resolveDesignerFlowAxis(
  rects: readonly (DesignerFlowRect | undefined)[],
): DesignerFlowAxis {
  const measured = rects.filter(
    (rect): rect is DesignerFlowRect => !!rect && rect.width > 0 && rect.height > 0,
  ).sort((left, right) => left.top - right.top)
  for (const [index, left] of measured.entries()) {
    for (let next = index + 1; next < measured.length; next++) {
      const right = measured[next]!
      if (right.top >= left.bottom)
        break
      const overlap = Math.min(left.bottom, right.bottom) - Math.max(left.top, right.top)
      if (overlap < Math.min(left.height, right.height) * 0.5)
        continue
      if (right.left >= left.right - 1 || left.left >= right.right - 1)
        return 'row'
    }
  }
  return 'column'
}

export function resolveDesignerFlowRatio(
  point: DesignerPointerPosition,
  rect: DesignerFlowRect,
  axis: DesignerFlowAxis,
): number {
  if (axis === 'row')
    return rect.width > 0 ? (point.x - rect.left) / rect.width : 0.5
  return rect.height > 0 ? (point.y - rect.top) / rect.height : 0.5
}

export function resolveDesignerCollapsedDropTarget(
  point: DesignerPointerPosition,
  candidates: readonly DesignerDropGeometryCandidate[],
  minimumHeight = 36,
  isValid?: (target: DesignerDropTarget) => boolean,
): DesignerDropTarget | undefined {
  return candidates
    .filter(({ rect }) => {
      if (rect.width <= 0 || rect.height >= minimumHeight)
        return false
      const verticalInset = (minimumHeight - rect.height) / 2
      return point.x >= rect.left
        && point.x <= rect.right
        && point.y >= rect.top - verticalInset
        && point.y <= rect.bottom + verticalInset
    })
    .sort((left, right) => right.specificity - left.specificity || right.depth - left.depth)
    .find(candidate => !isValid || isValid(candidate.target))
    ?.target
}

export function resolveStickyDesignerDropTarget(
  previous: DesignerDropTarget | undefined,
  hitNodeIds: readonly string[],
  isValid: (target: DesignerDropTarget) => boolean,
): DesignerDropTarget | undefined {
  if (previous?.parentId === null || !previous?.slot || !hitNodeIds.includes(previous.parentId))
    return undefined
  return isValid(previous) ? previous : undefined
}

function sameTarget(left?: DesignerDropTarget, right?: DesignerDropTarget): boolean {
  const leftSlot = left?.parentId === null ? undefined : left?.slot
  const rightSlot = right?.parentId === null ? undefined : right?.slot
  return left?.parentId === right?.parentId
    && leftSlot === rightSlot
    && left?.index === right?.index
}

export function createDesignerDragController(
  options: CreateDesignerDragControllerOptions,
): DesignerDragController {
  const session = shallowRef<DesignerDragSession>()
  const announcement = shallowRef<DesignerDragAnnouncement>()
  let resolver: DesignerDropTargetResolver | undefined
  let keyboardTargetsResolver: DesignerKeyboardDropTargetsResolver | undefined
  let keyboardTargetValidator: DesignerKeyboardDropTargetValidator | undefined

  function applyResolvedTarget(current: DesignerDragSession, point: DesignerPointerPosition): boolean {
    const target = resolver?.(point, current.source, current.target)
    if (current.active && sameTarget(current.target, target)) {
      session.value = { ...current, position: point }
      return true
    }
    session.value = { ...current, active: true, position: point, target }
    return true
  }

  function begin(
    source: DesignerDragSource,
    point: DesignerPointerPosition,
    input: DesignerDragInput,
    pointerOffset: DesignerPointerPosition = { x: 16, y: 16 },
  ): void {
    session.value = { source, origin: point, position: point, pointerOffset, input, active: input === 'keyboard' }
  }

  function beginKeyboard(source: DesignerDragSource): boolean {
    const targets = keyboardTargetsResolver?.(source) ?? []
    const target = targets.find(target => !keyboardTargetValidator || keyboardTargetValidator(target, source))
    if (!target)
      return false
    begin(source, { x: 0, y: 0 }, 'keyboard')
    session.value = { ...session.value!, target }
    announcement.value = { type: 'picked-up', source, target }
    return true
  }

  function move(point: DesignerPointerPosition): boolean {
    const current = session.value
    if (!current)
      return false

    const active = current.active
      || Math.hypot(point.x - current.origin.x, point.y - current.origin.y) >= 4
    if (!active) {
      session.value = { ...current, position: point }
      return false
    }

    // Resolve synchronously on every move: candidate compilation is memoized
    // upstream, and a deferred resolution lets the drag visual lag one frame
    // behind the committed candidate placement.
    return applyResolvedTarget(current, point)
  }

  function moveKeyboard(direction: 'next' | 'previous'): boolean {
    const current = session.value
    if (!current?.active || current.input !== 'keyboard')
      return false
    const targets = keyboardTargetsResolver?.(current.source) ?? []
    if (targets.length === 0)
      return false
    const currentIndex = targets.findIndex(target => sameTarget(target, current.target))
    const delta = direction === 'next' ? 1 : -1
    const nextIndex = currentIndex < 0
      ? 0
      : (currentIndex + delta + targets.length) % targets.length
    // Validate in navigation order and stop at the first legal destination.
    // Eager filtering compiles every candidate on every arrow key press.
    for (let attempt = 0; attempt < targets.length; attempt += 1) {
      const target = targets[(nextIndex + attempt * delta + targets.length) % targets.length]!
      if (keyboardTargetValidator && !keyboardTargetValidator(target, current.source))
        continue
      session.value = { ...current, target }
      announcement.value = { type: 'target', source: current.source, target }
      return true
    }
    return false
  }

  function commitCurrent(): boolean {
    const completed = session.value
    session.value = undefined
    if (!completed?.active || !completed.target)
      return false
    if (completed.source.type === 'material')
      options.commitMaterial(completed.source, completed.target)
    else
      options.commitNode(completed.source.nodeId, completed.target)
    announcement.value = { type: 'dropped', source: completed.source, target: completed.target }
    return true
  }

  function finish(point: DesignerPointerPosition): void {
    const current = session.value
    if (!current)
      return
    const active = current.active
      || Math.hypot(point.x - current.origin.x, point.y - current.origin.y) >= 4
    if (active)
      applyResolvedTarget(current, point)
    else
      session.value = { ...current, position: point }
    commitCurrent()
  }

  return {
    session,
    announcement,
    beginMaterial: (materialKey, candidateId, point, pointerOffset) => begin({ type: 'material', materialKey, candidateId }, point, 'pointer', pointerOffset),
    beginNode: (nodeId, point, pointerOffset) => begin({ type: 'node', nodeId, candidateId: nodeId }, point, 'pointer', pointerOffset),
    beginMaterialKeyboard: (materialKey, candidateId) => beginKeyboard({ type: 'material', materialKey, candidateId }),
    beginNodeKeyboard: nodeId => beginKeyboard({ type: 'node', nodeId, candidateId: nodeId }),
    move,
    moveKeyboard,
    finish,
    finishKeyboard: commitCurrent,
    cancel: () => {
      const current = session.value
      session.value = undefined
      if (current)
        announcement.value = { type: 'cancelled', source: current.source, target: current.target }
    },
    registerResolver: (nextResolver) => {
      resolver = nextResolver
      return () => {
        if (resolver === nextResolver)
          resolver = undefined
      }
    },
    registerKeyboardTargets: (nextResolver, isValid) => {
      keyboardTargetsResolver = nextResolver
      keyboardTargetValidator = isValid
      return () => {
        if (keyboardTargetsResolver === nextResolver && keyboardTargetValidator === isValid) {
          keyboardTargetsResolver = undefined
          keyboardTargetValidator = undefined
        }
      }
    },
  }
}

export function createDesignerMaterialCandidate(
  registry: DesignerRegistry,
  materialKey: string,
  candidateId: string,
): { node: SurfaceNode, subgraph: NodeSubgraph } | undefined {
  const material = registry.getMaterial(materialKey)
  if (!material)
    return undefined
  const field = `candidate_${candidateId.replace(/\W+/g, '_')}`
  try {
    const subgraph = registry.createSubgraph(materialKey, {
      id: candidateId,
      ...(material.kind === 'field' ? { field } : {}),
    })
    const root = subgraph.root[0]
    const node = root ? subgraph.nodesById[root.nodeId] : undefined
    return node ? { node, subgraph } : undefined
  }
  catch {
    return undefined
  }
}
