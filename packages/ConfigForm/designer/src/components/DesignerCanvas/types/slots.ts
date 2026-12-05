import type { DesignerDragVisualSlotScope, DesignerRuntimeSlotScope } from './runtime'

export interface DesignerCanvasSlots {
  empty?: () => unknown
  nodeActions?: (scope: { nodeId: string }) => unknown
  runtime: (scope: DesignerRuntimeSlotScope) => unknown
  dragVisual: (scope: DesignerDragVisualSlotScope) => unknown
}
