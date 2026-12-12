import type {
  ComponentContractRegistry,
  DeepReadonly,
  ProjectDataset,
  ProjectResource,
  ProjectSurface,
  SurfaceGraph,
} from '@moluoxixi/config-form-model'
import type { Component } from 'vue'
import type { DesignerExpressionEvaluator } from '../../../expression'
import type { DesignerLocaleOptions } from '../../../locale'
import type { DesignerRegistry } from '../../../registry'
import type { ConfigFormBreakpoint } from '../../DesignerCanvas/types'
import type { DesignerInteractionSurfaceOption } from '../../DesignerPropertyPanel/types'
import type { DesignerCommandControl, DesignerHistoryControl } from './domain'

export interface DesignSurfaceProps {
  compactPanels?: boolean
  panelLayout?: {
    reversed: boolean
    companionLabel: string
    externalControls?: boolean
    overlay?: boolean
    /** Reserve space beside the canvas for repeated drops when the workspace is wide enough. */
    dockPalette?: boolean
  }
  panelsHidden?: boolean
  previewMode?: 'inline' | 'full'
  showInspector?: boolean
  frameWidths?: Readonly<Record<ConfigFormBreakpoint, number>>
  commandHint?: Component
  expressionEvaluator?: DesignerExpressionEvaluator
  commandControl: DesignerCommandControl
  componentRegistry: ComponentContractRegistry
  datasets?: readonly DeepReadonly<ProjectDataset>[]
  graph: SurfaceGraph
  historyControl: DesignerHistoryControl
  locale?: DesignerLocaleOptions
  surfaceId: string
  surface?: ProjectSurface
  surfaces?: readonly DesignerInteractionSurfaceOption[]
  readonly?: boolean
  registry: DesignerRegistry
  renderer: Component
  resources?: readonly DeepReadonly<ProjectResource>[]
  workspaceNavigation?: 'external' | 'internal'
}
