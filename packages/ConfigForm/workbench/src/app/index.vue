<script setup lang="ts">
import type { ChatWorkspaceLayout } from '@moluoxixi/ai-chat'
import type { DesignerSelectionMode, DesignSurfaceExpose } from '@moluoxixi/config-form-designer'
import type { DatasetReference, NodeSubgraph, ProjectOperation } from '@moluoxixi/config-form-model'
import type { StudioLayerChatTarget } from '@moluoxixi/config-form-studio/client'
import type { PersistenceDialogMode } from '../features/persistence'
import type { ProjectSurfaceAction } from '../project'
import type { StudioLeftView } from '../studio'
import type { CanvasAnnotationTarget, WorkbenchExportCommand } from './types'
import type { StudioDiagnostic } from './types/editor-session'
import type { RevisionPreviewCapture } from './types/revision-preview'
import { Blocks, CornerUpLeft, Database, Files, Layers3, LayoutTemplate, MessageSquarePlus, Paintbrush, PanelsTopLeft, PencilLine, Plus, RefreshCw, Settings2, Undo2, X } from '@lucide/vue'
import { ConfigFormRenderer } from '@moluoxixi/config-form'
import { createInsertCommand, DesignSurface } from '@moluoxixi/config-form-designer'

import { initializePrototypeProjectSession } from '@moluoxixi/config-form-prototype-runtime/session'
import { computed, defineAsyncComponent, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import StudioMark from '../components/StudioMark.vue'
import { downloadProjectTransfer, downloadSurfaceTransfer } from '../project'
import { provideRuntimeResourceUrls } from '../runtime-host'
import { STUDIO_FRAME_WIDTHS } from '../studio'
import {
  DesignRuntimeHostFrame,
  PreviewWorkspace,
  ProjectThemeEditor,
  StudioLeftPanel,
  WorkbenchCommandHint,
  WorkbenchTopbar,
} from './components'
import { CanvasAnnotationLayer } from './components/CanvasAnnotationLayer'
import StudioCommandPalette from './components/StudioCommandPalette.vue'
import StudioDesignRuntime from './components/StudioDesignRuntime.vue'
import StudioIssuesDock from './components/StudioIssuesDock.vue'
import StudioResponsiveCompare from './components/StudioResponsiveCompare.vue'
import {
  useAssetDraftGuard,
  useWorkbenchController,
  useWorkbenchDesignSession,
  useWorkbenchExportService,
  useWorkbenchPreviewSession,
  useWorkbenchUiStore,
} from './composables'
import { useStudioCommands } from './composables/studio-commands'
import { useWorkbenchViewport } from './composables/use-workbench-viewport'
import { pageDesignPath, projectDataPath, projectPagesPath, projectsPath, templatesPath } from './navigation'
import { evaluateStudioExpression } from './services/expression-preview'
import { normalizeDiagnostics, uniqueDiagnostics } from './state/editor-session'
import '@moluoxixi/config-form-designer/design-surface/style'

const SourceWorkspace = defineAsyncComponent(() => import('../features/export').then(module => module.SourceWorkspace),
)
const AssetManagerDialog = defineAsyncComponent(() => import('../features/assets').then(module => module.AssetManagerDialog),
)
const PersistenceDialog = defineAsyncComponent(() => import('../features/persistence').then(module => module.PersistenceDialog),
)
const SchemaImportDialog = defineAsyncComponent(() =>
  import('./components/SchemaImportDialog/index.vue'),
)
const StudioAssistant = defineAsyncComponent(() => import('./components/StudioAssistant.vue'))

const router = useRouter()
const controller = useWorkbenchController()
const designSession = useWorkbenchDesignSession()
const previewSession = useWorkbenchPreviewSession()
const exportService = useWorkbenchExportService()
const ui = useWorkbenchUiStore()
const { phone, compactComposer, keyboardOpen, viewportStyle } = useWorkbenchViewport(ui.fitPreviewViewport)
const agentLayout = ref<ChatWorkspaceLayout>('bottom')
const agentCollapsed = ref(false)
const assistantPageOpen = computed(() => agentLayout.value === 'page' && !agentCollapsed.value)
const assistantReviewOpen = ref(false)
const {
  busy,
  componentRegistry,
  configError,
  currentProject,
  currentGraph,
  currentSurface,
  currentSurfaceId,
  designerLayers,
  dirty,
  getCurrentAdapterId,
  localeOptions,
  previewState,
  readEmbeddedResource,
  registry,
  repositoryRevision,
  recoveryDrafts,
  reloadCurrentProject,
  materializeOptionsSnapshot,
  saveCurrentDraftAsProject,
  saveOptionsAsDataset,
  selectSurfaceFromDesigner,
  setDatasetBinding,
  setResourceBinding,
  statusLabel,
  workbenchLocale,
  workspaceRecoveryNotice,
  updateProjectTheme,
} = controller
provideRuntimeResourceUrls(() => currentProject.value ? [currentProject.value] : [], readEmbeddedResource, error => ui.notify(error))
const persistenceDialogMode = ref<PersistenceDialogMode>()
const assetManagerOpen = ref(false)
const assetManager = useTemplateRef<{ busy: boolean, hasChanges: boolean }>('assetManager')
useAssetDraftGuard({ editor: () => assetManager.value, locale: workbenchLocale })
const schemaImportOpen = ref(false)
const responsiveCompareOpen = ref(false)
const panelLayout = { reversed: false, companionLabel: 'Inspector', externalControls: true, overlay: true, dockPalette: true }
const fullscreen = ref(false)
const annotationMode = ref(false)
const experienceInspector = ref(false)
const previewZoom = ref<number>()
const assistantDraft = shallowRef<RevisionPreviewCapture>()
const existingFields = computed(() =>
  Object.values(currentGraph.value?.nodesById ?? {}).flatMap(node => (node.kind === 'field' ? [node.field] : [])),
)
const assetSelection = ref<{ id?: string, kind?: 'dataset' | 'resource' }>({})
const {
  candidateDiagnostic,
  commandControl: designerCommandControl,
  getCompilation: getDesignRuntimeCompilation,
  historyControl: designerHistoryControl,
  selectedIds: selectedDesignerIds,
} = designSession
const {
  compilation: previewCompilation,
  handleInstanceState: handlePreviewInstanceState,
  handleRuntimeError: handlePreviewRuntimeError,
  handleRuntimeMounted: handlePreviewRuntimeMounted,
  handleRuntimeReady: handlePreviewRuntimeReady,
  handleSession: handlePreviewSession,
  revision: previewRevision,
  session: previewPrototypeSession,
  sessionId: previewSessionId,
} = previewSession
const { capture: captureExportSnapshotInput, getCompilation: getCurrentExportCompilation } = exportService
const {
  clearNotice,
  closeExportPreview,
  exportPreviewMode,
  localeId,
  message,
  notice,
  openExportPreview,
  openAppearanceDrawer,
  paletteFamily,
  previewOpen,
  previewViewport,
  resolvedTheme,
  setPreviewViewport,
  showNotice,
  studioLeftView,
  toggleLocale,
  togglePreview,
} = ui

const designer = useTemplateRef<DesignSurfaceExpose>('designer')
const leftPanel = useTemplateRef<{ focusMaterials: () => void }>('leftPanel')
const assistant = useTemplateRef<InstanceType<typeof StudioAssistant>>('assistant')
const editorPane = useTemplateRef<HTMLElement>('editorPane')
const assistantReview = useTemplateRef<HTMLElement>('assistantReview')
const previewPane = useTemplateRef<{ scale: () => number }>('previewPane')
const draftPreview = computed(() => previewOpen.value ? assistantDraft.value : undefined)
const assistantSurfaceId = computed(() => {
  const session = previewOpen.value && !draftPreview.value ? previewPrototypeSession.value : undefined
  const instanceId = session?.overlayStack.at(-1) ?? session?.pageHistory.at(-1)
  return (instanceId ? session?.instancesById[instanceId]?.surfaceId : undefined) ?? currentSurfaceId.value
})
const previewTarget = computed(() => previewOpen.value && !draftPreview.value && previewSession.ready.value && assistantSurfaceId.value
  ? currentProject.value?.surfacesById[assistantSurfaceId.value]
  : undefined)
const previewMoved = computed(() => previewTarget.value && (previewTarget.value.id !== currentSurfaceId.value
  || previewTarget.value.id !== currentProject.value?.homeSurfaceId))
const chrome = computed(() => designer.value?.workspaceChrome())
const designTools = computed(() => designer.value?.toolbarControls())
const displayedZoom = computed(() => previewOpen.value
  ? previewPane.value?.scale()
  : designer.value?.cameraControls()?.scale)
const annotationLabel = computed(() => workbenchLocale.value.locale === 'zh-CN' ? '添加批注' : 'Add annotation')
const annotationUnavailable = computed(() => assistant.value
  ? undefined
  : (workbenchLocale.value.locale === 'zh-CN' ? 'Agent 加载后可添加批注。' : 'Wait for Agent to load to add annotations.'))
const annotationModeUnavailable = computed(() => {
  const zh = workbenchLocale.value.locale === 'zh-CN'
  if (!previewOpen.value)
    return annotationUnavailable.value
  if (draftPreview.value)
    return zh ? '应用或放弃提案后可批注。' : 'Apply or discard the proposal to annotate the preview.'
  if (!previewSession.ready.value)
    return zh ? '页面预览就绪后可批注。' : 'Wait for the page preview to load.'
  return annotationUnavailable.value
})
const annotationMarkers = computed(() => draftPreview.value ? [] : assistant.value?.annotationMarkers() ?? [])
const annotationLayer = useTemplateRef<InstanceType<typeof CanvasAnnotationLayer>>('annotationLayer')
const { commandOpen, issuesOpen, designerDiagnostics, exportDiagnostics } = ui.editorSession
const studioDiagnostics = computed(() =>
  uniqueDiagnostics([
    ...designerDiagnostics.value,
    ...normalizeDiagnostics(designSession.diagnostics.value, 'compiler', currentSurfaceId.value),
    ...normalizeDiagnostics(candidateDiagnostic.value ? [candidateDiagnostic.value] : [], 'preview'),
    ...normalizeDiagnostics(previewSession.diagnostics.value, 'preview'),
    ...normalizeDiagnostics(exportService.diagnostics.value, 'export'),
    ...exportDiagnostics.value,
    ...(previewSession.error.value
      ? [
          {
            code: 'PREVIEW_HOST_ERROR',
            message: previewSession.error.value.message,
            severity: 'error' as const,
            origin: 'preview' as const,
          },
        ]
      : []),
  ]),
)
const { studioCommands } = useStudioCommands(designer, {
  showDesign,
  experience: toggleWorkspacePreview,
  handoff: () => {
    void handleExportCommand('source')
  },
  assets: showDataManagement,
  schema: () => {
    showDesign()
    schemaImportOpen.value = true
  },
})

watch(currentSurfaceId, () => {
  designerDiagnostics.value = []
  assistantDraft.value = undefined
})
watch(
  () => currentProject.value?.id,
  (projectId) => {
    exportDiagnostics.value = []
    fullscreen.value = false
    if (projectId && Boolean(currentProject.value?.homeSurfaceId) !== previewOpen.value)
      togglePreview()
  },
  { immediate: true },
)
watch([designer, previewViewport], ([surface, size]) => {
  if (surface && surface.currentBreakpoint() !== size)
    surface.selectBreakpoint(size)
})
watch(previewOpen, (open) => {
  if (open)
    designer.value?.closeDrawer()
  else
    experienceInspector.value = false
})

async function locateDiagnostic(item: StudioDiagnostic): Promise<void> {
  if (item.datasetId || item.resourceId) {
    showAssetManager(item.datasetId ? 'dataset' : 'resource', item.datasetId ?? item.resourceId)
    return
  }
  showDesign()
  if (item.surfaceId && currentProject.value?.surfacesById[item.surfaceId])
    selectSurfaceFromDesigner(item.surfaceId)
  await nextTick()
  if (item.nodeId)
    await designer.value?.inspect(item.nodeId, item.path)
}

async function importSchemaFields(subgraph: NodeSubgraph): Promise<void> {
  if (busy.value || !currentSurfaceId.value)
    return
  const result = designerCommandControl.execute(
    createInsertCommand(
      currentSurfaceId.value,
      subgraph,
      { parentId: null },
      { label: 'Generate fields from JSON Schema' },
    ),
  )
  if (result.changed) {
    schemaImportOpen.value = false
    await nextTick()
    if (subgraph.root[0])
      await designer.value?.inspect(subgraph.root[0].nodeId)
    ui.notify(
      workbenchLocale.value.locale === 'zh-CN'
        ? `已生成 ${subgraph.root.length} 个字段，可整体撤销。`
        : `Generated ${subgraph.root.length} fields. Undo restores the form.`,
    )
  }
  else {
    ui.notify(result.diagnostics[0]?.message ?? 'Schema import was rejected.')
  }
}

function resetExperience(): void {
  const compilation = previewCompilation.value
  if (!compilation)
    return
  const id = crypto.randomUUID()
  const initialized = initializePrototypeProjectSession({
    compilation,
    homeInstanceId: `home-${id}`,
    createRowId: () => crypto.randomUUID(),
  })
  if (initialized.success) {
    previewSession.accept({
      compilation,
      revision: previewRevision.value,
      session: initialized.data,
      sessionId: `experience-${id}`,
    })
  }
  else {
    ui.notify(initialized.diagnostics[0]?.message ?? 'Experience reset failed')
  }
}
const designerDatasets = computed(
  () => currentProject.value?.datasetOrder
    .map(id => currentProject.value?.datasetsById[id])
    .filter(dataset => dataset !== undefined) ?? [],
)
const designerResources = computed(() => Object.values(currentProject.value?.resources ?? {})
  .sort((left, right) => left.name.localeCompare(right.name)),
)
const navigatorViews = computed(() => [
  { icon: Files, id: 'pages' as const, label: workbenchLocale.value.t('designer.view.pages', 'Surfaces') },
  { icon: Blocks, id: 'components' as const, shortLabel: workbenchLocale.value.t('designer.view.blocks', 'Blocks'), label: workbenchLocale.value.t('designer.view.components', 'Components') },
  { icon: Layers3, id: 'layers' as const, label: workbenchLocale.value.t('designer.view.layers', 'Layers') },
  { icon: Database, id: 'data' as const, label: workbenchLocale.value.t('designer.view.data', 'Data') },
  { icon: Paintbrush, id: 'theme' as const, label: workbenchLocale.value.t('designer.view.theme', 'Theme') },
])

function toggleResource(view: StudioLeftView): void {
  resumeCanvas()
  if (studioLeftView.value === view && chrome.value?.resourcesOpen) {
    designer.value?.closeDrawer()
    return
  }
  if (view === 'components' || view === 'layers' || view === 'history')
    showDesign()
  else
    closeExportPreview()
  fullscreen.value = false
  studioLeftView.value = view
  designer.value?.selectWorkspaceView('palette')
}

function selectDesignerLayer(nodeId: string, mode: DesignerSelectionMode): void {
  designer.value?.select(nodeId, mode)
}

function annotateSelection(nodeId: string, event: MouseEvent): void {
  if (event.currentTarget instanceof HTMLElement)
    assistant.value?.openAnnotation({ surfaceId: currentSurfaceId.value, nodeId }, event.currentTarget)
}

function annotateCanvas(selection: CanvasAnnotationTarget): void {
  assistant.value?.openAnnotation(selection.target, selection.anchor)
}

function exitAnnotationMode(): void {
  if (annotationMode.value) {
    annotationMode.value = false
    assistant.value?.dismissAnnotation()
  }
}

async function annotateFromAssistant(): Promise<void> {
  resumeCanvas()
  if (exportPreviewMode.value) {
    closeExportPreview()
    await nextTick()
  }
  if (annotationMode.value)
    exitAnnotationMode()
  else if (!annotationModeUnavailable.value)
    annotationMode.value = true
}

function resumeCanvas(): void {
  agentLayout.value = 'bottom'
}

async function locateAssistantTarget(target: StudioLayerChatTarget, annotationId?: string): Promise<void> {
  resumeCanvas()
  await nextTick()
  if (annotationId && annotationLayer.value?.locate(annotationId))
    return
  const nodes = currentProject.value?.surfacesById[target.surfaceId]?.graph.nodesById
  if (!nodes?.[target.nodeId]) {
    showNotice({ message: workbenchLocale.value.locale === 'zh-CN' ? '这个组件已删除。' : 'This element was deleted.', tone: 'info' })
    return
  }
  showDesign()
  if (target.surfaceId !== currentSurfaceId.value)
    await selectSurfaceFromDesigner(target.surfaceId)
  await nextTick()
  await designer.value?.inspect(target.nodeId)
  for (const id of target.relatedNodeIds ?? []) {
    if (id !== target.nodeId && nodes[id])
      designer.value?.select(id, 'toggle')
  }
}

function jumpDesignerHistory(position: number): void {
  if (designerHistoryControl.value.jump(position))
    clearNotice()
}

function handleDesignerNotice(messageText: string, undo?: () => boolean): void {
  showNotice({
    message: messageText,
    tone: 'success',
    ...(undo
      ? {
          action: {
            label: workbenchLocale.value.t('action.undo', 'Undo'),
            run: () => {
              if (!undo()) {
                ui.notify(
                  workbenchLocale.value.t('history.undoUnavailable', 'This deletion can no longer be undone here.'),
                )
              }
            },
          },
        }
      : {}),
  })
}

function moveDesignerLayer(action: 'moveBefore' | 'moveAfter' | 'indent' | 'outdent', nodeId: string): void {
  designer.value?.performNodeAction(action, nodeId)
}

async function handleExportCommand(command: WorkbenchExportCommand): Promise<void> {
  if (command === 'surface-source') {
    const surfaceId = currentSurface.value?.id
    if (surfaceId)
      await controller.exportSurfaceSource(surfaceId)
    return
  }
  if (command === 'source' || command === 'config') {
    fullscreen.value = false
    openExportPreview(command)
    return
  }

  const project = currentProject.value
  const surface = currentSurface.value
  if (!project || (command === 'surface-json' && !surface)) {
    showNotice({
      message: workbenchLocale.value.t(
        'export.transferUnavailable',
        'The current project or Surface is unavailable for JSON export.',
      ),
      tone: 'error',
    })
    return
  }

  try {
    const filename = command === 'project-json'
      ? await downloadProjectTransfer({ document: project, readEmbedded: readEmbeddedResource })
      : await downloadSurfaceTransfer({
          document: project,
          readEmbedded: readEmbeddedResource,
          surfaceId: surface!.id,
        })
    showNotice({
      message: workbenchLocale.value.t('export.downloaded', 'Downloaded {name}', { name: filename }),
      tone: 'success',
    })
  }
  catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    showNotice({
      message: workbenchLocale.value.t('export.transferFailed', 'Unable to export JSON: {reason}', { reason }),
      tone: 'error',
    })
  }
}

function handleDatasetBinding(nodeId: string, bindingKey: string, reference: DatasetReference | undefined): void {
  const changed = setDatasetBinding(currentSurfaceId.value, nodeId, bindingKey, reference)
  showNotice({
    message: changed
      ? workbenchLocale.value.t('data.dataset.saved', 'Dataset binding saved.')
      : workbenchLocale.value.t(
          'data.dataset.rejected',
          'Dataset binding was rejected. Check its projection and query.',
        ),
    tone: changed ? 'success' : 'error',
  })
}

function handleResourceBinding(nodeId: string, bindingKey: string, resourceId: string | undefined): void {
  const changed = setResourceBinding(currentSurfaceId.value, nodeId, bindingKey, resourceId)
  showNotice({
    message: changed
      ? workbenchLocale.value.t('data.resource.saved', 'Resource binding saved.')
      : workbenchLocale.value.t('data.resource.rejected', 'Resource binding was rejected.'),
    tone: changed ? 'success' : 'error',
  })
}

function handleSaveOptionsAsDataset(nodeId: string, bindingKey: string, name: string): void {
  const datasetId = saveOptionsAsDataset(currentSurfaceId.value, nodeId, bindingKey, name)
  showNotice({
    message: datasetId
      ? workbenchLocale.value.t(
          'data.options.saved',
          'Inline options were saved as a Dataset and bound to this component.',
        )
      : workbenchLocale.value.t('data.options.rejected', 'Inline options could not be saved as a Dataset.'),
    tone: datasetId ? 'success' : 'error',
  })
}

function handleMaterializeOptions(nodeId: string, bindingKey: string): void {
  const changed = materializeOptionsSnapshot(currentSurfaceId.value, nodeId, bindingKey)
  showNotice({
    message: changed
      ? workbenchLocale.value.t('data.options.materialized', 'Dataset options were detached as an inline snapshot.')
      : workbenchLocale.value.t('data.options.materializeRejected', 'Dataset options could not be materialized.'),
    tone: changed ? 'success' : 'error',
  })
}

function showSurfaceManager(): void {
  const projectId = currentProject.value?.id
  if (projectId)
    void router.push(projectPagesPath(projectId))
}

async function createPageFromNavigator(): Promise<void> {
  const projectId = currentProject.value?.id
  if (!projectId || busy.value || !await controller.createSurface('page'))
    return
  const surfaceId = currentSurfaceId.value
  if (surfaceId) {
    await router.push(pageDesignPath(projectId, surfaceId))
    showNotice({ message: workbenchLocale.value.locale === 'zh-CN' ? '已创建页面。' : 'Page created.', tone: 'success' })
  }
}

async function handleNavigatorPageAction(action: ProjectSurfaceAction): Promise<void> {
  const oldSurface = currentSurfaceId.value
  await controller.handleSurfaceAction(action)
  if (action.type === 'surface.remove' && oldSurface !== currentSurfaceId.value && currentProject.value && currentSurfaceId.value)
    await router.replace(pageDesignPath(currentProject.value.id, currentSurfaceId.value))
}

function showDesign(): void {
  resumeCanvas()
  closeExportPreview()
  if (previewOpen.value)
    togglePreview()
}

async function editVisibleSurface(): Promise<void> {
  const surfaceId = previewTarget.value?.id
  const projectId = currentProject.value?.id
  showDesign()
  if (surfaceId && projectId && surfaceId !== currentSurfaceId.value) {
    await selectSurfaceFromDesigner(surfaceId)
    await router.replace(pageDesignPath(projectId, surfaceId))
  }
}

function toggleInspector(): void {
  showDesign()
  if (fullscreen.value) {
    fullscreen.value = false
    designer.value?.selectWorkspaceView('properties')
    return
  }
  designer.value?.toggleWorkspacePanel('properties')
}

function toggleFullscreen(): void {
  fullscreen.value = !fullscreen.value
}

function closeWithEscape(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.isComposing)
    return
  if (annotationMode.value) {
    event.preventDefault()
    exitAnnotationMode()
  }
  else if (assistantPageOpen.value) {
    event.preventDefault()
    resumeCanvas()
  }
  else if (fullscreen.value) {
    event.preventDefault()
    toggleFullscreen()
  }
  else if (designer.value?.visibleDrawer()) {
    event.preventDefault()
    designer.value.closeDrawer()
  }
}

function changeZoom(scale: number | undefined): void {
  if (previewOpen.value) {
    previewZoom.value = scale
    return
  }
  const camera = designer.value?.cameraControls()
  if (scale === undefined)
    camera?.fitCanvas()
  else
    camera?.setScale(scale)
}

function showIssues(): void {
  showDesign()
  issuesOpen.value = true
}

async function findComponent(): Promise<void> {
  if (previewOpen.value)
    await editVisibleSurface()
  if (!chrome.value?.resourcesOpen || studioLeftView.value !== 'components')
    toggleResource('components')
  await nextTick()
  leftPanel.value?.focusMaterials()
}

function applyAssistantProposal(operations: ProjectOperation[], version: number, targetSurfaceId: string): string | undefined {
  const zh = workbenchLocale.value.locale === 'zh-CN'
  if (version !== controller.modelRevision.value || busy.value)
    return zh ? '页面已发生变化。请重新生成提议。' : 'The page changed. Regenerate the proposal.'
  const result = designerCommandControl.execute({
    id: `ai-${crypto.randomUUID()}`,
    label: zh ? '应用 AI 修改' : 'Apply AI edit',
    actions: [{ type: 'operation.apply', operations }],
  })
  if (!result.changed)
    return result.diagnostics[0]?.message ?? (zh ? '没有可应用的修改。' : 'There are no changes to apply.')
  if (targetSurfaceId !== currentSurfaceId.value && currentProject.value) {
    void selectSurfaceFromDesigner(targetSurfaceId)
    void router.replace(pageDesignPath(currentProject.value.id, targetSurfaceId))
  }
  showNotice({ message: zh ? '已应用，可用撤销恢复。' : 'Changes applied. Undo restores the previous design.', tone: 'success' })
}

function toggleWorkspacePreview(): void {
  const returnToPreview = assistantPageOpen.value && previewOpen.value
  resumeCanvas()
  if (returnToPreview)
    return
  if (previewOpen.value && previewMoved.value) {
    void editVisibleSurface()
    return
  }
  if (!previewOpen.value && !currentProject.value?.homeSurfaceId) {
    showNotice({ message: workbenchLocale.value.t('preview.needsPage', 'Add a page to preview the project experience. Dialogs and drawers can already be designed and saved.'), tone: 'info' })
    return
  }
  togglePreview()
}

function showDataManagement(): void {
  const projectId = currentProject.value?.id
  if (projectId)
    void router.push(projectDataPath(projectId))
}

function showAssetManager(kind?: 'dataset' | 'resource', id?: string): void {
  assetSelection.value = { ...(kind ? { kind } : {}), ...(id ? { id } : {}) }
  assetManagerOpen.value = true
}

function exitToProjects(): void {
  void router.push(projectsPath())
}

/**
 * Creation is a routed workspace, so the command records where it came from and
 * navigates; the creation screen returns here and restores trigger focus.
 */
function showPersistenceDialog(mode: PersistenceDialogMode): void {
  persistenceDialogMode.value = mode
}

function handleRecoveryAction(action: 'fork' | 'reload' | 'versions'): void {
  if (action === 'reload') {
    void reloadCurrentProject()
    return
  }
  if (action === 'fork') {
    void saveCurrentDraftAsProject()
    return
  }
  showPersistenceDialog('versions')
}

watch(
  recoveryDrafts,
  (drafts) => {
    if (drafts.length > 0 && !persistenceDialogMode.value)
      persistenceDialogMode.value = 'recovery'
  },
  { immediate: true },
)
watch([previewOpen, currentSurfaceId, exportPreviewMode], exitAnnotationMode)
watch(annotationModeUnavailable, reason => reason && exitAnnotationMode())
watch(assistantPageOpen, open => open && exitAnnotationMode())
watch(agentCollapsed, collapsed => collapsed && exitAnnotationMode())
// The source viewer needs the whole viewport. Keep the canvas preference and the mounted conversation.
let collapsedBeforeExport = false
watch(() => Boolean(exportPreviewMode.value), (open) => {
  if (open) {
    resumeCanvas()
    collapsedBeforeExport = agentCollapsed.value
    agentCollapsed.value = true
  }
  else {
    agentCollapsed.value = collapsedBeforeExport
  }
})
</script>

<template>
  <main
    class="workbench-app workbench-app--design"
    :class="{ 'is-studio-project': currentProject?.registryLock.adapter === 'studio' }"
    :data-theme="resolvedTheme"
    :data-palette="paletteFamily"
    :data-fullscreen="fullscreen"
    :data-phone="phone"
    :data-keyboard-open="keyboardOpen"
    :style="viewportStyle"
    data-designer-entry
    tabindex="-1"
    @keydown.esc="closeWithEscape"
  >
    <WorkbenchTopbar
      :project="currentProject"
      :controls="designTools"
      :inspector-open="chrome?.companionOpen"
      :inspector-panel-id="chrome ? `${chrome.id}-properties-panel` : undefined"
      :draft-preview="Boolean(draftPreview)"
      :fullscreen="fullscreen"
      :viewport="previewOpen || designer ? previewViewport : undefined"
      :zoom="displayedZoom"
      :busy="busy"
      :config-error="configError"
      :current-surface="previewTarget ?? currentSurface"
      :dirty="dirty"
      :locale="localeOptions"
      :locale-id="localeId"
      :preview-open="previewOpen"
      :conversation-open="assistantPageOpen"
      :source-open="Boolean(exportPreviewMode)"
      :repository-revision="repositoryRevision"
      :status-label="statusLabel"
      :storage-info="controller.storageInfo.value"
      @export="handleExportCommand"
      @create-checkpoint="showPersistenceDialog('checkpoint')"
      @open-projects="exitToProjects"
      @open-appearance="openAppearanceDrawer"
      @open-surfaces="showSurfaceManager"
      @open-versions="showPersistenceDialog('versions')"
      @toggle-locale="toggleLocale"
      @toggle-preview="toggleWorkspacePreview"
      @show-design="editVisibleSurface"
      @open-commands="commandOpen = true"
      @toggle-fullscreen="toggleFullscreen"
      @toggle-inspector="toggleInspector"
      @viewport="setPreviewViewport"
      @zoom="changeZoom"
      @compare="responsiveCompareOpen = true"
      @show-history="toggleResource('history')"
      @show-issues="showIssues"
      @reset-preview="resetExperience"
      @inspect-preview="experienceInspector = !experienceInspector"
    />

    <nav v-if="currentProject && !fullscreen" class="workbench-rail" :lang="workbenchLocale.locale" :aria-label="workbenchLocale.t('designer.navigation', 'Designer navigation')">
      <WorkbenchCommandHint :label="workbenchLocale.t('projects.back', 'Back to projects')">
        <button type="button" class="workbench-rail__button workbench-rail__brand" :aria-label="workbenchLocale.t('projects.back', 'Back to projects')" @click="exitToProjects">
          <StudioMark />
        </button>
      </WorkbenchCommandHint>
      <div class="workbench-rail__views">
        <WorkbenchCommandHint v-for="view in navigatorViews" :key="view.id" detached :label="view.label">
          <button
            type="button"
            class="workbench-rail__button"
            data-sidebar-trigger="palette"
            :data-resource-view="view.id"
            :aria-controls="chrome ? `${chrome.id}-palette-panel` : undefined"
            :aria-expanded="Boolean(chrome?.resourcesOpen && !exportPreviewMode && studioLeftView === view.id)"
            :aria-label="view.label"
            @click="toggleResource(view.id)"
          >
            <component :is="view.icon" :size="19" aria-hidden="true" />
            <span class="workbench-rail__label" aria-hidden="true">{{ view.shortLabel ?? view.label }}</span>
          </button>
        </WorkbenchCommandHint>
      </div>
      <div class="workbench-rail__footer">
        <WorkbenchCommandHint :label="workbenchLocale.t('settings.title', 'Workbench settings')">
          <button type="button" class="workbench-rail__button" :aria-label="workbenchLocale.t('settings.title', 'Workbench settings')" @click="openAppearanceDrawer">
            <Settings2 :size="19" aria-hidden="true" />
          </button>
        </WorkbenchCommandHint>
        <span class="workbench-rail__avatar" role="img" :aria-label="workbenchLocale.locale === 'zh-CN' ? '本地用户' : 'Local user'" :title="workbenchLocale.locale === 'zh-CN' ? '本地用户' : 'Local user'">U</span>
      </div>
    </nav>

    <section
      v-if="currentProject"
      id="workspace-panel"
      class="workbench-layout"
      :data-agent-page="assistantPageOpen"
      :data-source-open="Boolean(exportPreviewMode)"
      :data-drawer-open="!exportPreviewMode && !fullscreen && (chrome?.resourcesOpen || chrome?.companionOpen)"
    >
      <section
        v-show="!exportPreviewMode"
        id="page-editor-panel"
        ref="editorPane"
        class="editor-pane"
        :inert="assistantPageOpen || assistantReviewOpen"
        :data-annotation-mode="annotationMode && !previewOpen"
        :aria-label="!previewOpen ? workbenchLocale.t('workbench.designEditor', 'Design editor') : undefined"
      >
        <div class="provider-surface">
          <DesignSurface
            v-if="currentGraph"
            ref="designer"
            :key="`${currentProject.registryLock.adapter}-${currentSurfaceId}`"
            class="embedded-designer"
            :graph="currentGraph"
            :frame-widths="STUDIO_FRAME_WIDTHS"
            compact-panels
            :panel-layout="panelLayout"
            :panels-hidden="fullscreen"
            :preview-mode="previewOpen ? (fullscreen ? 'full' : 'inline') : undefined"
            show-inspector
            :surface-id="currentSurfaceId"
            :component-registry="componentRegistry"
            :datasets="designerDatasets"
            :expression-evaluator="evaluateStudioExpression"
            :command-hint="WorkbenchCommandHint"
            :command-control="designerCommandControl"
            :history-control="designerHistoryControl"
            :locale="localeOptions"
            :readonly="busy"
            :renderer="ConfigFormRenderer"
            :resources="designerResources"
            :registry="registry"
            :surface="currentSurface"
            workspace-navigation="external"
            :surfaces="Object.values(currentProject.surfacesById)"
            @inspect="fullscreen = false"
            @notice="handleDesignerNotice"
            @diagnostics="designerDiagnostics = normalizeDiagnostics($event, 'model', currentSurfaceId)"
            @selection-set-change="selectedDesignerIds = $event"
            @update-dataset-binding="handleDatasetBinding"
            @update-resource-binding="handleResourceBinding"
            @save-options-as-dataset="handleSaveOptionsAsDataset"
            @materialize-options-snapshot="handleMaterializeOptions"
          >
            <template #palette="{ materials, addMaterial, readonly, form }">
              <StudioLeftPanel
                ref="leftPanel"
                v-model:active-view="studioLeftView"
                :project="currentProject"
                :current-surface-id="currentSurfaceId"
                :form="form"
                :history="designerHistoryControl.history"
                :layers="designerLayers"
                :locale="localeOptions"
                :materials="materials"
                :readonly="readonly"
                :registry="registry"
                :selected-ids="selectedDesignerIds"
                @add-library="(id, onAdded) => controller.addComponentLibrary(id) && onAdded()"
                @add-material="addMaterial"
                @arrange-layer="moveDesignerLayer"
                @move-layer="
                  (nodeId, referenceId, position) => designer?.moveNodeRelative(nodeId, referenceId, position)
                "
                @jump-history="jumpDesignerHistory"
                @manage-assets="showAssetManager"
                @open-data-management="showDataManagement"
                @manage-surfaces="showSurfaceManager"
                @create-page="createPageFromNavigator"
                @surface-action="handleNavigatorPageAction"
                @select-layer="selectDesignerLayer"
                @select-surface="selectSurfaceFromDesigner"
              >
                <template #header-actions>
                  <WorkbenchCommandHint :label="workbenchLocale.locale === 'zh-CN' ? '关闭资源' : 'Close resources'">
                    <button type="button" class="studio-chrome-icon studio-drawer-close" :aria-label="workbenchLocale.locale === 'zh-CN' ? '关闭资源' : 'Close resources'" @click="designer?.closeDrawer()">
                      <X :size="16" aria-hidden="true" />
                    </button>
                  </WorkbenchCommandHint>
                </template>
                <template #theme>
                  <ProjectThemeEditor
                    :locale="localeOptions"
                    :model-value="currentProject.theme"
                    :readonly="busy"
                    @apply="updateProjectTheme"
                  />
                </template>
              </StudioLeftPanel>
            </template>
            <template #emptyCanvas>
              <div class="studio-canvas-start" :style="{ '--studio-canvas-scale': displayedZoom ?? 1 }">
                <Blocks :size="27" aria-hidden="true" />
                <strong>{{ workbenchLocale.t('canvas.emptyTitle', 'Start with a component') }}</strong>
                <p>{{ workbenchLocale.t('canvas.emptyGuide', 'Drag a component onto the canvas, or click a component to add it.') }}</p>
                <button type="button" @pointerdown.stop @click.stop="findComponent">
                  <Plus :size="16" aria-hidden="true" />
                  {{ workbenchLocale.locale === 'zh-CN' ? '查找组件' : 'Find a component' }}
                </button>
              </div>
            </template>
            <template #nodeActions="{ nodeId }">
              <WorkbenchCommandHint :label="annotationLabel" :disabled-reason="annotationUnavailable" :detached="Boolean(annotationUnavailable)">
                <button
                  type="button"
                  class="mx-config-form-designer__icon-button"
                  data-node-toolbar-button
                  :aria-label="annotationLabel"
                  :disabled="Boolean(annotationUnavailable)"
                  aria-haspopup="dialog"
                  @pointerdown.stop
                  @click.stop="annotateSelection(nodeId, $event)"
                >
                  <MessageSquarePlus :size="15" aria-hidden="true" />
                </button>
              </WorkbenchCommandHint>
            </template>
            <template #canvasOverlay>
              <PreviewWorkspace
                v-if="previewOpen || previewCompilation"
                ref="previewPane"
                :viewport="previewViewport"
                :zoom="previewZoom"
                :inspect="experienceInspector"
                :adapter="draftPreview?.preset ?? getCurrentAdapterId()"
                :annotating="annotationMode && previewOpen"
                :compilation="draftPreview?.compilation ?? previewCompilation"
                :locale="localeOptions"
                :namespace="registry.rendererNamespace"
                :open="previewOpen"
                :revision="draftPreview?.revision ?? previewRevision"
                :session="draftPreview?.session ?? previewPrototypeSession"
                :session-id="draftPreview?.sessionId ?? previewSessionId"
                :state="previewState"
                :full="fullscreen"
                :draft="Boolean(draftPreview)"
                :instance-states="previewSession.instanceStates.value"
                @cancel-annotation="exitAnnotationMode"
                @toggle-fullscreen="toggleFullscreen"
                @close="toggleWorkspacePreview"
                @error="!draftPreview && handlePreviewRuntimeError($event)"
                @instance-state="!draftPreview && handlePreviewInstanceState($event)"
                @mounted="!draftPreview && handlePreviewRuntimeMounted($event)"
                @ready="!draftPreview && handlePreviewRuntimeReady($event)"
                @session="!draftPreview && handlePreviewSession($event)"
              >
                <template v-if="previewTarget && !fullscreen && !annotationMode && !experienceInspector && previewState.tone !== 'error'" #navigation>
                  <div v-if="previewMoved" class="studio-preview-navigation" data-preview-location>
                    <span class="studio-preview-navigation__location">
                      <PanelsTopLeft :size="15" aria-hidden="true" />
                      <strong :title="previewTarget.name">{{ previewTarget.name }}</strong>
                    </span>
                    <button v-if="previewTarget.id !== currentProject?.homeSurfaceId" type="button" @click="resetExperience">
                      <CornerUpLeft :size="14" aria-hidden="true" />
                      {{ localeId === 'zh-CN' ? '返回起始页' : 'Back to start' }}
                    </button>
                    <button type="button" @click="editVisibleSurface">
                      <PencilLine :size="14" aria-hidden="true" />
                      {{ previewTarget.kind === 'dialog' ? (localeId === 'zh-CN' ? '编辑弹窗' : 'Edit dialog') : previewTarget.kind === 'drawer' ? (localeId === 'zh-CN' ? '编辑抽屉' : 'Edit drawer') : (localeId === 'zh-CN' ? '编辑此页' : 'Edit this page') }}
                    </button>
                  </div>
                </template>
                <template v-if="previewTarget?.kind === 'page' && !previewTarget.graph.root.length && !fullscreen && !annotationMode && !experienceInspector && previewState.tone !== 'error'" #empty>
                  <div class="studio-canvas-start studio-preview-start" data-preview-start>
                    <svg class="studio-preview-start__sketch" viewBox="0 0 114 78" aria-hidden="true">
                      <rect x="16" y="14" width="72" height="53" rx="7" fill="var(--wb-accent-soft)" transform="rotate(-10 52 40)" />
                      <rect x="25" y="7" width="72" height="54" rx="7" stroke="var(--wb-separator)" fill="var(--wb-surface)" />
                      <rect x="34" y="16" width="24" height="4" rx="2" fill="currentColor" />
                      <rect x="34" y="26" width="53" height="11" rx="3" stroke="var(--wb-separator)" fill="var(--wb-workspace-bg)" />
                      <path d="M39 29v5" stroke="currentColor" />
                      <rect x="34" y="43" width="21" height="9" rx="3" fill="currentColor" opacity=".8" />
                      <path d="m77 43 19 8-8 3-3 9Z" stroke="var(--wb-surface)" stroke-width="2" stroke-linejoin="round" fill="currentColor" />
                    </svg>
                    <strong>{{ localeId === 'zh-CN' ? '从这个空白页开始' : 'Start with this blank page' }}</strong>
                    <p>{{ localeId === 'zh-CN' ? '添加输入框或按钮，也可以用模板新建项目。' : 'Add an input or a button, or create a new project from a template.' }}</p>
                    <div class="studio-preview-start__actions flex flex-wrap justify-center gap-2">
                      <button type="button" @click="findComponent">
                        <Plus :size="16" aria-hidden="true" />
                        {{ localeId === 'zh-CN' ? '添加第一个组件' : 'Add your first component' }}
                      </button>
                      <button type="button" @click="router.push(templatesPath())">
                        <LayoutTemplate :size="16" aria-hidden="true" />
                        {{ localeId === 'zh-CN' ? '从模板开始' : 'Start from a template' }}
                      </button>
                    </div>
                  </div>
                </template>
              </PreviewWorkspace>
            </template>
            <template #runtime="scope">
              <StudioDesignRuntime
                :surface="currentSurface"
                :scope="scope"
                :adapter="getCurrentAdapterId()"
                :locale="workbenchLocale.locale"
                :namespace="registry.rendererNamespace"
                :resolve-compilation="getDesignRuntimeCompilation"
                :title="workbenchLocale.t('canvas.runtimeFrame', 'Design runtime')"
                @error="message = $event.message"
              />
            </template>

            <template #dragVisual="scope">
              <DesignRuntimeHostFrame
                :adapter="getCurrentAdapterId()"
                :breakpoint="scope.breakpoint"
                :camera-scale="scope.cameraScale"
                :candidate-id="scope.candidateId"
                :candidate-uses-fallback="scope.candidateUsesFallback"
                :canvas-width="scope.canvasWidth"
                :command="scope.command"
                :locale="workbenchLocale.locale"
                :model-value="scope.model"
                :namespace="registry.rendererNamespace"
                :resolve-compilation="getDesignRuntimeCompilation"
                :title="workbenchLocale.t('canvas.dragVisualFrame', 'Drag preview runtime')"
                variant="drag-visual"
                @error="message = $event.message"
              />
            </template>
          </DesignSurface>
        </div>
        <p v-if="annotationMode && !previewOpen" class="studio-annotation-mode-hint" role="status">
          {{ localeId === 'zh-CN' ? '点击元素或拖框选择多个组件。按 Esc 退出。' : 'Click an element or drag to annotate a group. Press Esc to exit.' }}
        </p>
        <CanvasAnnotationLayer
          v-if="currentSurface && !exportPreviewMode && (annotationMode || annotationMarkers.length)"
          ref="annotationLayer"
          :editor="editorPane ?? undefined"
          :surface-id="assistantSurfaceId"
          :preview="previewOpen"
          :active="annotationMode"
          :markers="annotationMarkers"
          :scale="displayedZoom"
          :chinese="localeId === 'zh-CN'"
          @pick="annotateCanvas"
          @edit="(id, anchor) => assistant?.editCanvasAnnotation(id, anchor)"
          @cancel="exitAnnotationMode"
        />
        <StudioIssuesDock
          v-if="issuesOpen && !previewOpen"
          v-model:open="issuesOpen"
          :diagnostics="studioDiagnostics"
          :locale="localeId"
          @locate="locateDiagnostic"
        />
      </section>

      <section v-show="exportPreviewMode" class="source-pane" :aria-label="workbenchLocale.t('workbench.code', 'Source')">
        <KeepAlive :key="`${currentProject.id}:${currentSurfaceId}`">
          <SourceWorkspace
            v-if="exportPreviewMode"
            :capture="captureExportSnapshotInput"
            :current-compilation="getCurrentExportCompilation()"
            :locale="localeOptions"
            :mode="exportPreviewMode"
            :surface-id="currentSurfaceId"
            :theme="resolvedTheme"
            @notice="showNotice($event)"
            @diagnostics="exportDiagnostics = normalizeDiagnostics($event, 'export')"
            @update:mode="openExportPreview"
          />
        </KeepAlive>
      </section>
      <ElAlert
        v-if="notice"
        class="workbench-toast"
        :type="notice.tone"
        :closable="false"
        show-icon
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        <template #title>
          <span>{{ notice.message }}</span>
          <ElButton v-if="notice.action" native-type="button" text size="small" @click="notice.action.run()">
            <Undo2 :size="14" aria-hidden="true" />
            {{ notice.action.label }}
          </ElButton>
        </template>
      </ElAlert>
      <div ref="assistantReview" class="studio-review-outlet" />
      <StudioAssistant
        v-if="currentSurface"
        ref="assistant"
        v-model:layout="agentLayout"
        v-model:collapsed="agentCollapsed"
        :document="currentProject"
        :surface-id="assistantSurfaceId"
        :selected-ids="assistantSurfaceId === currentSurfaceId ? selectedDesignerIds : []"
        :edit-version="controller.modelRevision.value"
        :busy="busy"
        :approval-mode="ui.agentApprovalMode.value"
        :locale="localeOptions"
        :read-embedded="readEmbeddedResource"
        :review-target="assistantReview ?? undefined"
        :comparison-cover="assistantReviewOpen"
        :annotating="annotationMode"
        :annotation-reason="annotationModeUnavailable"
        :apply="applyAssistantProposal"
        :undo="() => designer?.undo() ?? false"
        :mode="previewOpen ? (fullscreen ? 'fullscreen' : 'preview') : 'edit'"
        :phone="phone"
        :compact="compactComposer"
        :breakpoint="previewViewport"
        @annotate="annotateFromAssistant"
        @draft="assistantDraft = $event"
        @locate="locateAssistantTarget"
        @review="closeExportPreview(); designer?.closeDrawer()"
        @review-open="assistantReviewOpen = $event"
        @request="designer?.closeDrawer()"
        @update:approval-mode="ui.setAgentApprovalMode"
      />
    </section>

    <AssetManagerDialog
      v-if="currentProject"
      ref="assetManager"
      v-model="assetManagerOpen"
      :commands="controller"
      :initial-id="assetSelection.id"
      :initial-kind="assetSelection.kind"
      :locale="localeOptions"
      :project="currentProject"
      :save-status="controller.statusLabel.value"
    />
    <StudioCommandPalette v-model:open="commandOpen" :commands="studioCommands" :locale="localeId" />

    <PersistenceDialog
      :controller="controller"
      :mode="persistenceDialogMode"
      @close="persistenceDialogMode = undefined"
    />

    <Teleport to="#workbench-overlays">
      <StudioResponsiveCompare
        v-if="currentProject && responsiveCompareOpen"
        v-model="responsiveCompareOpen"
        :locale="localeOptions"
      />
      <SchemaImportDialog
        v-if="currentProject && schemaImportOpen"
        v-model="schemaImportOpen"
        :adapter="getCurrentAdapterId()"
        :existing-fields="existingFields"
        :locale="localeOptions"
        @apply="importSchemaFields"
      />
      <ElAlert
        v-if="workspaceRecoveryNotice"
        class="workspace-recovery-notice"
        :type="workspaceRecoveryNotice.tone === 'error' ? 'error' : 'warning'"
        :data-tone="workspaceRecoveryNotice.tone"
        :closable="false"
        show-icon
        :role="workspaceRecoveryNotice.tone === 'error' ? 'alert' : 'status'"
        aria-live="polite"
      >
        <template #title>
          <span class="workspace-recovery-notice__message">{{ workspaceRecoveryNotice.message }}</span>
          <span class="workspace-recovery-notice__actions">
            <ElButton
              v-if="workspaceRecoveryNotice.action"
              native-type="button"
              size="small"
              :disabled="busy"
              @click="handleRecoveryAction(workspaceRecoveryNotice.action)"
            >
              <RefreshCw :size="14" aria-hidden="true" />
              {{ workspaceRecoveryNotice.actionLabel }}
            </ElButton>
            <ElButton
              v-if="workspaceRecoveryNotice.secondaryAction"
              native-type="button"
              size="small"
              :disabled="busy"
              @click="handleRecoveryAction(workspaceRecoveryNotice.secondaryAction)"
            >
              {{ workspaceRecoveryNotice.secondaryActionLabel }}
            </ElButton>
            <ElButton
              v-if="workspaceRecoveryNotice.tertiaryAction"
              native-type="button"
              size="small"
              :disabled="busy"
              @click="handleRecoveryAction(workspaceRecoveryNotice.tertiaryAction)"
            >
              {{ workspaceRecoveryNotice.tertiaryActionLabel }}
            </ElButton>
          </span>
        </template>
      </ElAlert>

      <ElAlert
        v-if="candidateDiagnostic || message"
        class="workbench-message"
        :type="candidateDiagnostic ? 'warning' : 'info'"
        :closable="false"
        :title="
          candidateDiagnostic
            ? workbenchLocale.t(
              'canvas.candidateFailed',
              'Preview could not be calculated. Try again; your project can still be saved.',
            )
            : message
        "
        :description="candidateDiagnostic?.message"
        role="status"
        aria-live="polite"
      />
    </Teleport>
  </main>
</template>
