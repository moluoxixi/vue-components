import type { DesignerSelectionMode } from '../../../composables'
import type { ConfigFormBreakpoint } from '../../DesignerCanvas/types'
import type { DesignerNodeAction } from './domain'
import type { DesignSurfaceToolbarScope } from './slots'

export interface DesignSurfaceExpose {
  addMaterial: (key: string) => boolean
  cameraControls: () => { scale: number, fit: boolean, setScale: (scale: number) => void, fitCanvas: () => void } | undefined
  closeCompanion: () => void
  closeDrawer: () => void
  companionVisible: () => boolean
  currentBreakpoint: () => ConfigFormBreakpoint
  inspect: (nodeId: string, path?: readonly (string | number)[]) => Promise<void>
  moveNodeRelative: (nodeId: string, referenceId: string, position: 'after' | 'before') => boolean
  performNodeAction: (action: DesignerNodeAction, nodeId: string) => boolean
  redo: () => boolean
  select: (nodeId?: string, mode?: DesignerSelectionMode) => void
  selectBreakpoint: (breakpoint: ConfigFormBreakpoint) => void
  selectWorkspaceView: (view: 'canvas' | 'palette' | 'properties') => void
  toggleCanvasFocus: () => void
  toggleWorkspacePanel: (view: 'palette' | 'properties') => void
  toolbarControls: () => DesignSurfaceToolbarScope
  visibleDrawer: () => 'palette' | 'properties' | undefined
  undo: () => boolean
  workspaceChrome: () => { id: string, resourcesOpen: boolean, companionOpen: boolean, canvasFocused: boolean }
}
