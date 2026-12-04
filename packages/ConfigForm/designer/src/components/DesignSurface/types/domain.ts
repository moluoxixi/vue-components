import type { ComponentContract, FormSettings, ModelDiagnostic, ProjectCommand, ProjectHistorySummary, SurfaceGraph, SurfaceNode } from '@moluoxixi/config-form-model'
import type { DesignCommandPreview, DesignerDiagnostic, DesignerDropTarget } from '../../../graph'
import type { DesignerMaterialDefinition } from '../../../registry'

export interface DesignerCommandResult {
  changed: boolean
  diagnostics: readonly ModelDiagnostic[]
}

export interface DesignerCommandControl {
  execute: (command: ProjectCommand) => DesignerCommandResult
  preview: (command: ProjectCommand) => DesignCommandPreview | undefined
}

export interface DesignerHistoryControl {
  canUndo: boolean
  canRedo: boolean
  history?: ProjectHistorySummary
  undo: () => boolean
  redo: () => boolean
}

export type DesignerNodeAction = 'moveBefore' | 'moveAfter' | 'indent' | 'outdent' | 'copy' | 'copyToClipboard' | 'cut' | 'paste' | 'remove'

export type DesignerWorkspaceMode = 'desktop' | 'dock' | 'medium' | 'narrow'

export interface DesignerPaletteScope {
  materials: DesignerMaterialDefinition[]
  addMaterial: (component: string, target?: DesignerDropTarget) => void
  readonly: boolean
  form: FormSettings
}

export interface DesignerPropertiesScope {
  graph: SurfaceGraph
  node: SurfaceNode | undefined
  nodes: SurfaceNode[]
  material: DesignerMaterialDefinition | undefined
  diagnostics: DesignerDiagnostic[]
  componentDefinition: ComponentContract | undefined
}
