import type { ConfigFormBreakpoint } from '@moluoxixi/config-form'
import type { SurfaceCompilation } from '@moluoxixi/config-form-compiler'
import type {
  DesignerRuntimeGeometrySnapshot,
  DesignerRuntimePointerPayload,
} from '@moluoxixi/config-form-designer'
import type { ModelJsonObject, ProjectCommand } from '@moluoxixi/config-form-model'

import type { WorkbenchAdapterId } from '../../adapters'

export interface DesignRuntimeHostFrameProps {
  adapter: WorkbenchAdapterId
  breakpoint: ConfigFormBreakpoint
  cameraScale: number
  candidateId?: string
  candidateUsesFallback?: boolean
  canvasWidth?: number
  command?: ProjectCommand
  locale: string
  modelValue: ModelJsonObject
  namespace?: string
  resolveCompilation: (command?: ProjectCommand) => SurfaceCompilation | undefined
  title: string
  variant: 'canvas' | 'drag-visual'
}

export interface DesignRuntimeHostFrameEmits {
  contextMenu: [payload: DesignerRuntimePointerPayload]
  error: [error: Error]
  geometry: [snapshot: DesignerRuntimeGeometrySnapshot]
  pointerCancel: [payload: DesignerRuntimePointerPayload]
  pointerDown: [payload: DesignerRuntimePointerPayload]
  pointerMove: [payload: DesignerRuntimePointerPayload]
  pointerUp: [payload: DesignerRuntimePointerPayload]
  touchCamera: [point?: { x: number, y: number, distance: number }]
  zoom: [delta: number, point: { x: number, y: number }]
}
