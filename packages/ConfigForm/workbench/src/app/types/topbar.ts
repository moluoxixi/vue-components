import type { DesignerLocaleOptions, DesignSurfaceToolbarScope } from '@moluoxixi/config-form-designer'
import type { ReadonlyProjectDocument } from '@moluoxixi/config-form-model'
import type { WorkbenchLocaleId } from '../../locale'
import type { WorkspaceStorageMode } from '../../storage'
import type { PreviewViewport } from '../../studio'

export type WorkbenchExportMode = 'source' | 'config'
export type WorkbenchExportCommand = WorkbenchExportMode | 'project-json' | 'surface-json' | 'surface-source'

export interface WorkbenchTopbarProps {
  project?: ReadonlyProjectDocument
  controls?: DesignSurfaceToolbarScope
  busy?: boolean
  configError?: string
  currentSurface?: Pick<ReadonlyProjectDocument['surfacesById'][string], 'name'>
  dirty?: boolean
  locale?: DesignerLocaleOptions
  localeId: WorkbenchLocaleId
  inspectorOpen?: boolean
  inspectorPanelId?: string
  draftPreview?: boolean
  fullscreen?: boolean
  previewOpen?: boolean
  sourceOpen?: boolean
  repositoryRevision?: number
  statusLabel: string
  storageInfo?: { mode: WorkspaceStorageMode, name: string, connected: boolean }
  viewport?: PreviewViewport
  zoom?: number
}
