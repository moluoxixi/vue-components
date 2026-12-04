import type {
  DesignerLocaleOptions,
  DesignerMaterialDefinition,
  DesignerRegistry,
  DesignerSelectionMode,
} from '@moluoxixi/config-form-designer'
import type {
  FormSettings,
  ProjectHistorySummary,
  ReadonlyProjectDocument,
} from '@moluoxixi/config-form-model'
import type { StudioLibraryId } from '@moluoxixi/config-form-studio'
import type { ProjectSurfaceAction } from '../../project'

export type StudioLeftView = 'components' | 'data' | 'history' | 'layers' | 'pages' | 'theme'
export type StudioLayerAction = 'indent' | 'moveAfter' | 'moveBefore' | 'outdent'

export interface StudioLayerEntry {
  canIndent: boolean
  canMoveAfter: boolean
  canMoveBefore: boolean
  canOutdent: boolean
  component: string
  depth: number
  id: string
  label: string
}

export interface StudioLeftPanelProps {
  activeView?: StudioLeftView
  currentSurfaceId: string
  externalNavigation?: boolean
  form: FormSettings
  history?: ProjectHistorySummary
  layers: StudioLayerEntry[]
  locale?: DesignerLocaleOptions
  materials: DesignerMaterialDefinition[]
  project: ReadonlyProjectDocument
  readonly?: boolean
  registry: DesignerRegistry
  selectedIds: string[]
}

export interface StudioLeftPanelEmits {
  'addLibrary': [library: StudioLibraryId, onAdded: () => void]
  'addMaterial': [materialKey: string]
  'arrangeLayer': [action: StudioLayerAction, nodeId: string]
  'createPage': []
  'jumpHistory': [position: number]
  'manageAssets': [kind?: 'dataset' | 'resource', id?: string]
  'openDataManagement': []
  'manageSurfaces': []
  'moveLayer': [nodeId: string, referenceId: string, position: 'after' | 'before']
  'selectLayer': [nodeId: string, mode: DesignerSelectionMode]
  'selectSurface': [surfaceId: string]
  'surfaceAction': [action: ProjectSurfaceAction]
  'update:activeView': [view: StudioLeftView]
}
