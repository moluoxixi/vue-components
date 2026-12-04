import type { ConfigFormBreakpoint } from '@moluoxixi/config-form-core'
import type { ModelJsonObject, ProjectCommand, SurfaceGraph } from '@moluoxixi/config-form-model'

export type { ConfigFormBreakpoint } from '@moluoxixi/config-form-core'

export interface DesignerRuntimeRect {
  bottom: number
  height: number
  left: number
  right: number
  top: number
  width: number
}

export interface DesignerRuntimeNodeGeometry {
  depth: number
  nodeId: string
  order: number
  path: string
  rect: DesignerRuntimeRect
  slot?: string
}

export interface DesignerRuntimeGeometrySnapshot {
  layoutRect?: DesignerRuntimeRect
  nodes: DesignerRuntimeNodeGeometry[]
  revision: string
  surfaceRect: DesignerRuntimeRect
  viewport: { height: number, width: number }
}

export type DesignerCanvasCameraMode = 'fit' | 'manual'

export interface DesignerCanvasCamera {
  mode: DesignerCanvasCameraMode
  pan: { x: number, y: number }
  scale: number
}

export interface DesignerRuntimePointerPayload {
  button: number
  clientX: number
  clientY: number
  ctrlKey: boolean
  metaKey: boolean
  nodeId?: string
  pointerId: number
  shiftKey: boolean
}

export interface DesignerRuntimePointerHandlers {
  cancel?: (payload: DesignerRuntimePointerPayload) => void
  move?: (payload: DesignerRuntimePointerPayload) => void
  up?: (payload: DesignerRuntimePointerPayload) => void
}

export interface DesignerRuntimeHostBridge {
  contextMenu: (payload: DesignerRuntimePointerPayload) => void
  pointerCancel: (payload: DesignerRuntimePointerPayload) => void
  pointerDown: (payload: DesignerRuntimePointerPayload) => void
  pointerMove: (payload: DesignerRuntimePointerPayload) => void
  pointerUp: (payload: DesignerRuntimePointerPayload) => void
  updateGeometry: (snapshot: DesignerRuntimeGeometrySnapshot) => void
  touchCamera?: (point?: { x: number, y: number, distance: number }) => void
  zoom?: (delta: number, point: { x: number, y: number }) => void
}

export interface DesignerRuntimeSlotScope {
  breakpoint: ConfigFormBreakpoint
  bridge: DesignerRuntimeHostBridge
  cameraScale: number
  candidateId?: string
  candidateUsesFallback: boolean
  command?: ProjectCommand
  graph: SurfaceGraph
  interactive: boolean
  model: ModelJsonObject
}

export interface DesignerDragVisualSlotScope extends DesignerRuntimeSlotScope {
  canvasWidth: number
  height: number
  width: number
}
