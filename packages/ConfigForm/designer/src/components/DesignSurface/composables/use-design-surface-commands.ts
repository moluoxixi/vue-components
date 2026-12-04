import type { ProjectCommand, PrototypeInteraction } from '@moluoxixi/config-form-model'
import type { ComputedRef, Ref } from 'vue'
import type { DesignerController } from '../../../composables'
import type { DesignerDropTarget } from '../../../graph'
import type { ConfigFormBreakpoint } from '../../DesignerCanvas/types'
import type { DesignerNodeAction, DesignerWorkspaceMode, DesignSurfaceProps } from '../types'
import { computed, nextTick } from 'vue'
import {
  collectDesignSubtreeIds,
  countDesignerOptionDefaultClears,
  createFormCommand,
  createMoveCommand,
  createNodePathCommand,
  createResizeCommand,
  createSurfaceInteractionsCommand,
  findDesignNode,
} from '../../../graph'

type WorkspaceView = 'canvas' | 'palette' | 'properties'

interface UseDesignSurfaceCommandsOptions {
  activeBreakpoint: Ref<ConfigFormBreakpoint>
  activeWorkspaceView: Ref<WorkspaceView>
  closeMediumPanel: (view: 'palette' | 'properties') => void
  controller: DesignerController
  deletedNotice: () => string
  historyControl: () => DesignSurfaceProps['historyControl']
  lastAcceptedCommandId: () => string | undefined
  mediumPanel: Ref<'palette' | 'properties' | undefined>
  onNotice: (message: string, action: () => boolean) => void
  openDrawer: ComputedRef<'palette' | 'properties' | undefined>
  optionDefaultsClearedNotice: (count: number) => string
  surfaceId: () => string
  readonly: () => boolean
  rootRef: Ref<HTMLElement | undefined>
  selectBreakpoint: (breakpoint: ConfigFormBreakpoint) => void
  showCanvasAfterInsert: () => void
  studio: boolean
  workspaceMode: ComputedRef<DesignerWorkspaceMode>
}

interface MutationUndoTarget {
  entryId?: string
  position?: number
  transitionSequence: number
}

export function useDesignSurfaceCommands(options: UseDesignSurfaceCommandsOptions) {
  let historyTransitionSequence = 0

  async function focusNode(nodeId?: string): Promise<void> {
    if (!nodeId)
      return
    await nextTick()
    const target = [...(options.rootRef.value?.querySelectorAll<HTMLElement>('[data-editor-focus-node-id]') ?? [])]
      .find(element => element.dataset.editorFocusNodeId === nodeId)
    target?.focus()
  }

  function dispatch(command: ProjectCommand): boolean {
    const changed = options.controller.dispatch(command)
    void focusNode(options.controller.selectedId.value)
    return changed
  }

  function handleUndo(): boolean {
    const changed = options.historyControl().undo()
    if (changed)
      historyTransitionSequence += 1
    void focusNode(options.controller.selectedId.value)
    return changed
  }

  function handleRedo(): boolean {
    const changed = options.historyControl().redo()
    if (changed)
      historyTransitionSequence += 1
    void focusNode(options.controller.selectedId.value)
    return changed
  }

  function handleMove(nodeId: string, target: DesignerDropTarget): void {
    options.controller.select(nodeId)
    dispatch(createMoveCommand(options.surfaceId(), nodeId, target))
  }

  /**
   * Moves a node right before/after a reference node anywhere in the graph
   * (outline drag reordering). The engine removes the node before inserting,
   * so an earlier same-sequence source shifts the target index by one.
   */
  function moveNodeRelative(nodeId: string, referenceId: string, position: 'after' | 'before'): boolean {
    if (options.readonly() || nodeId === referenceId)
      return false
    const graph = options.controller.graph.value
    if (collectDesignSubtreeIds(graph, nodeId).has(referenceId))
      return false
    const source = findDesignNode(graph, nodeId)
    const reference = findDesignNode(graph, referenceId)
    if (!source || !reference)
      return false
    let index = reference.index + (position === 'after' ? 1 : 0)
    if (source.parentId === reference.parentId && source.slot === reference.slot && source.index < reference.index)
      index -= 1
    const target: DesignerDropTarget = reference.parentId === null
      ? { parentId: null, index }
      : { parentId: reference.parentId, slot: reference.slot!, index }
    options.controller.select(nodeId)
    return dispatch(createMoveCommand(options.surfaceId(), nodeId, target))
  }

  function showCanvasOrProperties(): void {
    if (options.studio)
      options.showCanvasAfterInsert()
    else if (options.workspaceMode.value === 'narrow')
      options.activeWorkspaceView.value = 'canvas'
    else if (options.workspaceMode.value === 'medium')
      options.mediumPanel.value = 'properties'
  }

  function handleAddMaterial(materialKey: string, target: DesignerDropTarget): void {
    if (options.controller.addMaterial(materialKey, target))
      showCanvasOrProperties()
  }

  function addMaterial(materialKey: string, target?: DesignerDropTarget): boolean {
    const changed = options.controller.addMaterial(materialKey, target)
    if (changed)
      showCanvasOrProperties()
    return changed
  }

  function handleCanvasSelect(nodeId?: string, mode: 'range' | 'replace' | 'toggle' = 'replace'): void {
    options.controller.select(nodeId, mode)
    if (!options.studio && nodeId && options.workspaceMode.value === 'medium')
      options.mediumPanel.value = 'properties'
  }

  function handleResize(nodeId: string, span: number): void {
    options.controller.select(nodeId)
    dispatch(createResizeCommand(options.surfaceId(), nodeId, span))
  }

  function handleUpdatePath(nodeId: string, path: string[], value: unknown): void {
    handleUpdatePaths([nodeId], path, value)
  }

  function handleUpdatePaths(nodeIds: string[], path: string[], value: unknown): void {
    const graph = options.controller.graph.value
    const clearedDefaults = countDesignerOptionDefaultClears(graph, nodeIds, path, value)
    const positionBefore = options.historyControl().history?.position
    const changed = dispatch(createNodePathCommand(graph, options.surfaceId(), nodeIds, path, value))
    if (changed && clearedDefaults > 0) {
      announceMutationUndo(
        options.optionDefaultsClearedNotice(clearedDefaults),
        mutationUndoTarget(positionBefore),
      )
    }
  }

  function handleUpdateForm(changes: Record<string, unknown>): void {
    dispatch(createFormCommand(options.controller.graph.value, options.surfaceId(), changes))
  }

  function handleUpdateInteractions(interactions: PrototypeInteraction[]): void {
    dispatch(createSurfaceInteractionsCommand(options.surfaceId(), interactions))
  }

  function mutationUndoTarget(positionBefore?: number): MutationUndoTarget {
    const history = options.historyControl().history
    const position = positionBefore === undefined
      ? undefined
      : Math.min(positionBefore + 1, history?.limit ?? positionBefore + 1)
    const entryId = options.lastAcceptedCommandId()
    return {
      ...(entryId ? { entryId } : {}),
      ...(position === undefined ? {} : { position }),
      transitionSequence: historyTransitionSequence,
    }
  }

  function announceMutationUndo(message: string, target: MutationUndoTarget): void {
    const isCurrentCommand = (): boolean => target.entryId === undefined
      || options.lastAcceptedCommandId() === target.entryId
    void nextTick(() => {
      if (!isCurrentCommand() || target.transitionSequence !== historyTransitionSequence)
        return
      const history = options.historyControl().history
      const acceptedEntry = history && history.position > 0
        ? history.entries[history.position - 1]
        : undefined
      const acceptedEditVersion = acceptedEntry?.editVersion
      const acceptedTarget = acceptedEntry
        ? { ...target, entryId: acceptedEntry.id, position: history?.position }
        : target
      options.onNotice(message, () => {
        if (!isCurrentCommand() || acceptedTarget.transitionSequence !== historyTransitionSequence)
          return false
        const currentHistory = options.historyControl().history
        if (currentHistory && acceptedTarget.entryId) {
          const currentEntry = currentHistory.position > 0
            ? currentHistory.entries[currentHistory.position - 1]
            : undefined
          if (currentEntry?.id !== acceptedTarget.entryId
            || (acceptedEditVersion !== undefined && currentEntry.editVersion !== acceptedEditVersion)) {
            return false
          }
        }
        else if (acceptedTarget.position !== undefined && currentHistory?.position !== acceptedTarget.position) {
          return false
        }
        return handleUndo()
      })
    })
  }

  function handleAction(action: DesignerNodeAction, nodeId: string): void {
    if (!options.controller.selectedIds.value.includes(nodeId))
      options.controller.select(nodeId)
    const positionBefore = options.historyControl().history?.position
    const changed = options.controller.performNodeAction(action, nodeId)
    if (changed && action === 'remove')
      announceMutationUndo(options.deletedNotice(), mutationUndoTarget(positionBefore))
    void focusNode(options.controller.selectedId.value)
  }

  function handleSelectionAction(action: 'copy' | 'copyToClipboard' | 'cut' | 'paste' | 'remove'): boolean {
    const nodeId = options.controller.selectedId.value
    if (!nodeId && action !== 'paste')
      return false
    const positionBefore = options.historyControl().history?.position
    const changed = options.controller.performNodeAction(action, nodeId ?? '')
    if (changed && (action === 'remove' || action === 'cut'))
      announceMutationUndo(options.deletedNotice(), mutationUndoTarget(positionBefore))
    void focusNode(options.controller.selectedId.value)
    return changed
  }

  function isTextEditingTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement))
      return false
    return target.isContentEditable
      || Boolean(target.closest('[contenteditable="true"]'))
      || Boolean(target.closest('[data-workspace-panel="properties"]'))
      || ['INPUT', 'TEXTAREA', 'SELECT', 'OPTION'].includes(target.tagName)
  }

  function handleRootKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.isComposing)
      return
    if (event.key === 'Escape' && options.openDrawer.value) {
      event.preventDefault()
      options.closeMediumPanel(options.openDrawer.value)
      return
    }
    if (options.readonly() || isTextEditingTarget(event.target))
      return
    const modifier = event.ctrlKey || event.metaKey
    if ((event.key === 'Delete' || event.key === 'Backspace') && !modifier && !event.altKey) {
      event.preventDefault()
      handleSelectionAction('remove')
      return
    }
    if (!modifier)
      return
    if (event.key.toLowerCase() === 'z' && !event.altKey) {
      event.preventDefault()
      event.shiftKey ? handleRedo() : handleUndo()
    }
    else if (event.key.toLowerCase() === 'y'
      && event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      event.preventDefault()
      handleRedo()
    }
    else if (event.key.toLowerCase() === 'd' && !event.shiftKey && !event.altKey) {
      event.preventDefault()
      handleSelectionAction('copy')
    }
    else if (event.key.toLowerCase() === 'c' && !event.shiftKey && !event.altKey) {
      // Copying is read-only; leave the event untouched when nothing is
      // selected so the browser copy still works on text selections.
      if (handleSelectionAction('copyToClipboard'))
        event.preventDefault()
    }
    else if (event.key.toLowerCase() === 'x' && !event.shiftKey && !event.altKey) {
      event.preventDefault()
      handleSelectionAction('cut')
    }
    else if (event.key.toLowerCase() === 'v' && !event.shiftKey && !event.altKey) {
      event.preventDefault()
      handleSelectionAction('paste')
    }
  }

  const toolbarScope = computed(() => ({
    breakpoint: options.activeBreakpoint.value,
    canUndo: options.historyControl().canUndo,
    canRedo: options.historyControl().canRedo,
    canEditSelection: !options.readonly() && options.controller.selectedIds.value.length > 0,
    readonly: options.readonly(),
    copySelection: () => handleSelectionAction('copy'),
    removeSelection: () => handleSelectionAction('remove'),
    selectBreakpoint: options.selectBreakpoint,
    undo: handleUndo,
    redo: handleRedo,
  }))

  return {
    addMaterial,
    handleAction,
    handleAddMaterial,
    handleCanvasSelect,
    handleMove,
    handleRedo,
    handleResize,
    handleRootKeydown,
    handleUndo,
    handleUpdateForm,
    handleUpdateInteractions,
    handleUpdatePath,
    handleUpdatePaths,
    moveNodeRelative,
    toolbarScope,
  }
}
