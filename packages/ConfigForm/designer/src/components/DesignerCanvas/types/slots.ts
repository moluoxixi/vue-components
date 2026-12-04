import type { DesignerDragVisualSlotScope, DesignerRuntimeSlotScope } from './runtime'

export interface DesignerCanvasSlots {
  empty?: () => unknown
  runtime: (scope: DesignerRuntimeSlotScope) => unknown
  dragVisual: (scope: DesignerDragVisualSlotScope) => unknown
}
