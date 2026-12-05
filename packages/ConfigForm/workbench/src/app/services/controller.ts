import type {
  ProjectDocument,
  ProjectEmbeddedResourceRead,
  ProjectRepository,
  ProjectSummary,
  SurfaceGraph,
} from '@moluoxixi/config-form-model'
import type { ComputedRef } from 'vue'
import type { WorkbenchAdapter, WorkbenchAdapterId } from '../../adapters'
import type {
  ProjectEditorSession,
  ProjectEditorSessionSnapshot,
  ProjectPersistenceSnapshot,
  ProjectSourceInputOptions,
} from '../../project'
import type { WorkspaceStorageMode } from '../../storage'
import type { StudioLayerEntry } from '../../studio'
import type {
  WorkbenchController,
  WorkbenchControllerProps,
  WorkbenchRecoveryDraftSummary,
  WorkbenchRecoveryNotice,
  WorkbenchUiStore,
} from '../types'
import {
  createDesignerLocale,
  findDesignNode,
  walkDesignGraph,
} from '@moluoxixi/config-form-designer'
import { isStudioPresetId } from '@moluoxixi/config-form-studio'
import { computed, ref, shallowRef } from 'vue'
import { loadWorkbenchAdapter } from '../../adapters'

import {
  createWorkbenchLocaleOptions,
} from '../../locale'
import {
  createWorkbenchDesignSession,
  createWorkbenchExportService,
  createWorkbenchPreviewSession,
} from '../../session'
import { createWorkspaceAccess } from '../../storage'
import { useWorkbenchControllerLifecycle } from '../composables/use-workbench-controller-lifecycle'
import { createWorkbenchAssetCommands } from './controller-assets'
import { createWorkbenchCreationCommands } from './controller-creation'
import { createWorkbenchSurfaceCommands } from './controller-page-commands'
import { createWorkbenchPersistenceCommands } from './controller-persistence'
import { createWorkbenchProjectBinding } from './controller-project-binding'
import { createWorkbenchProjectCommands } from './controller-project-commands'
import { createWorkbenchThemeCommands } from './controller-theme-commands'

export function createWorkbenchController(
  props: Readonly<WorkbenchControllerProps>,
  ui: WorkbenchUiStore,
  workspace = createWorkspaceAccess(),
): WorkbenchController {
  const repository = shallowRef<ProjectRepository>()
  const currentAdapter = shallowRef<WorkbenchAdapter>()
  const projects = ref<ProjectSummary[]>([])
  const projectSession = shallowRef<ProjectEditorSession>()
  const projectSessionSnapshot = shallowRef<ProjectEditorSessionSnapshot>()
  const persistenceSnapshot = shallowRef<ProjectPersistenceSnapshot>()
  const recoveryDrafts = shallowRef<WorkbenchRecoveryDraftSummary[]>([])
  const currentSurfaceId = ref('')
  const configError = ref('')
  const busy = ref(false)
  const initialized = ref(false)
  const storageInfo = ref({ mode: 'local' as WorkspaceStorageMode, name: '', connected: false })
  let disposed = false
  const previewSession = createWorkbenchPreviewSession()
  const designSession = createWorkbenchDesignSession({
    getAdapter: () => currentAdapter.value,
    getSurfaceId: () => currentSurfaceId.value,
    getProjectSession: () => projectSession.value,
    getSnapshot: () => projectSessionSnapshot.value,
    setDiagnostic: message => configError.value = message,
  })
  const exportService = createWorkbenchExportService({
    getAdapter: () => currentAdapter.value,
    getSnapshot: () => projectSessionSnapshot.value,
    readEmbedded: readEmbeddedResource,
  })
  const localeOptions = computed(() => createWorkbenchLocaleOptions(
    ui.localeId.value,
    currentAdapter.value?.locale,
    props.locale,
  ))
  const workbenchLocale = computed(() => createDesignerLocale(localeOptions.value))
  const currentProject: ComputedRef<ProjectEditorSessionSnapshot['document'] | undefined> = computed(() => projectSessionSnapshot.value?.document)
  // The session document is an immutable (deep-frozen) Immer snapshot and
  // every consumer is read-only, so the page is exposed without the previous
  // defensive structuredClone; the cast only relaxes the DeepReadonly view.
  const currentSurface: ComputedRef<ProjectDocument['surfacesById'][string] | undefined> = computed(() => projectSessionSnapshot.value?.document.surfacesById[currentSurfaceId.value] as ProjectDocument['surfacesById'][string] | undefined)
  const currentGraph = computed<SurfaceGraph | undefined>(() => currentSurface.value?.graph)
  const componentRegistry: ComputedRef<WorkbenchAdapter['componentRegistry']> = computed(() => currentAdapter.value!.componentRegistry)
  const registry: ComputedRef<WorkbenchAdapter['designerRegistry']> = computed(() => currentAdapter.value!.designerRegistry)
  const modelRevision = computed(() => projectSessionSnapshot.value?.editVersion ?? 0)
  const repositoryRevision = computed(() => projectSessionSnapshot.value?.repositoryRevision ?? 0)
  const dirty = computed(() => projectSessionSnapshot.value?.dirty ?? false)
  const designerLayers = computed<StudioLayerEntry[]>(() => {
    const entries: StudioLayerEntry[] = []
    const graph = currentGraph.value
    if (!graph)
      return entries
    walkDesignGraph(graph, ({ node, path }) => {
      const location = findDesignNode(graph, node.id)
      const sequence = location?.sequence ?? []
      const previous = sequence[location ? location.index - 1 : -1]
      const previousNode = previous ? graph.nodesById[previous.nodeId] : undefined
      const previousMaterial = previousNode ? registry.value.getMaterial(previousNode.component) : undefined
      const material = registry.value.getMaterial(node.component)
      const parentLocation = location?.parent ? findDesignNode(graph, location.parent.id) : undefined
      const parentMaterial = location?.parent ? registry.value.getMaterial(location.parent.component) : undefined
      const sourceSlot = parentMaterial?.kind === 'layout'
        ? parentMaterial.slots.find(slot => slot.name === location?.slot)
        : undefined
      const canLeaveParent = sequence.length > (sourceSlot?.min ?? 0)
      const indentSlot = previousMaterial?.kind === 'layout'
        ? previousMaterial.slots.find(slot => (!slot.accepts || slot.accepts.includes(node.kind))
          && (!slot.materials || slot.materials.includes(node.component))
          && (slot.max === undefined || slot.max > 0))
        : undefined
      const outdentParent = parentLocation?.parent
      const outdentMaterial = outdentParent ? registry.value.getMaterial(outdentParent.component) : undefined
      const outdentSlot = outdentMaterial?.kind === 'layout'
        ? outdentMaterial.slots.find(slot => slot.name === parentLocation?.slot)
        : undefined
      const content = [node.props.text, node.props.title, node.props.alt]
        .find((value): value is string => typeof value === 'string' && Boolean(value.trim()))
      const label = node.kind === 'field'
        ? node.label?.trim() || node.field
        : content?.trim() || (material ? workbenchLocale.value.materialTitle(material) : node.component)
      entries.push({
        canIndent: canLeaveParent && previousNode?.kind === 'layout' && Boolean(indentSlot
          && (indentSlot.max === undefined || (previousNode.slots[indentSlot.name]?.length ?? 0) < indentSlot.max)
          && (!material?.allowedParents || material.allowedParents.some(parent => parent.material === previousNode.component && parent.slot === indentSlot.name))),
        canMoveAfter: location ? location.index < sequence.length - 1 : false,
        canMoveBefore: location ? location.index > 0 : false,
        canOutdent: canLeaveParent && Boolean(parentLocation)
          && (!material?.allowedParents || material.allowedParents.some(parent => parent.material === outdentParent?.component && parent.slot === parentLocation?.slot))
          && (!outdentParent || Boolean(outdentSlot
            && (!outdentSlot.accepts || outdentSlot.accepts.includes(node.kind))
            && (!outdentSlot.materials || outdentSlot.materials.includes(node.component))
            && (outdentSlot.max === undefined || (outdentParent.slots[outdentSlot.name]?.length ?? 0) < outdentSlot.max))),
        id: node.id,
        label,
        component: node.component,
        depth: path.filter(segment => segment === 'slots').length,
      })
    })
    return entries
  })
  const designerFieldNames = computed<string[]>(() => {
    const fields: string[] = []
    const graph = currentGraph.value
    if (graph) {
      walkDesignGraph(graph, ({ node }) => {
        if (node.kind === 'field')
          fields.push(node.field)
      })
    }
    return [...new Set(fields)]
  })

  function getCurrentAdapterId(): WorkbenchAdapterId {
    const adapter = currentAdapter.value?.registrySnapshot.adapter
    if (isStudioPresetId(adapter))
      return adapter
    throw new TypeError('Workbench adapter is unavailable.')
  }

  async function readEmbeddedResource(
    input: ProjectEmbeddedResourceRead,
  ): Promise<Uint8Array | undefined> {
    return projectSession.value?.readEmbedded(input)
      ?? await repository.value?.readEmbedded(input)
  }

  async function sourceOptionsForProject(
    projectId: string,
    surfaceId?: string,
  ): Promise<ProjectSourceInputOptions> {
    const activeRepository = repository.value
    if (!activeRepository)
      throw new TypeError('Project repository is unavailable.')
    const current = currentProject.value?.id === projectId ? currentProject.value : undefined
    if (current && currentAdapter.value) {
      return {
        document: current,
        editVersion: projectSessionSnapshot.value?.editVersion,
        registry: currentAdapter.value.registrySnapshot,
        componentResolver: currentAdapter.value.sourceComponentResolver,
        surfaceId,
        readEmbedded: async (request) => {
          const bytes = await readEmbeddedResource(request)
          return bytes
            ? { success: true, data: Uint8Array.from(bytes), diagnostics: [] }
            : {
                success: false,
                diagnostics: [{
                  code: 'resource_missing',
                  message: `Embedded Resource "${request.resourceId}" is unavailable.`,
                  resourceId: request.resourceId,
                }],
              }
        },
      }
    }
    const persisted = await activeRepository.get(projectId)
    if (!persisted)
      throw new TypeError(`Project does not exist: ${projectId}`)
    const adapterId = persisted.document.registryLock.adapter
    if (!isStudioPresetId(adapterId))
      throw new TypeError(`Unsupported Workbench adapter: ${adapterId}`)
    const adapter = await loadWorkbenchAdapter(adapterId)
    return {
      document: persisted.document,
      editVersion: persisted.repositoryRevision,
      registry: adapter.registrySnapshot,
      componentResolver: adapter.sourceComponentResolver,
      surfaceId,
      readEmbedded: async (request) => {
        const bytes = await activeRepository.readEmbedded(request)
        return bytes
          ? { success: true, data: Uint8Array.from(bytes), diagnostics: [] }
          : {
              success: false,
              diagnostics: [{
                code: 'resource_missing',
                message: `Embedded Resource "${request.resourceId}" is unavailable.`,
                resourceId: request.resourceId,
              }],
            }
      },
    }
  }

  async function exportSource(
    projectId: string,
    surfaceId?: string,
  ): Promise<string | undefined> {
    const activeRepository = repository.value
    if (!activeRepository || busy.value)
      return undefined
    busy.value = true
    ui.clearMessage()
    try {
      const [options, { createProjectSourceInput, downloadGeneratedSourceArchive }] = await Promise.all([
        sourceOptionsForProject(projectId, surfaceId),
        import('../../project/export'),
      ])
      const source = createProjectSourceInput(options)
      const filename = await downloadGeneratedSourceArchive({
        document: source.document,
        source: source.source,
        ...(surfaceId ? { surfaceId } : {}),
      })
      ui.showNotice({
        message: workbenchLocale.value.t('export.downloaded', 'Downloaded {name}', { name: filename }),
        tone: 'success',
      })
      return filename
    }
    catch (error) {
      ui.notify(error)
      return undefined
    }
    finally {
      busy.value = false
    }
  }

  async function exportProjectSource(projectId: string): Promise<string | undefined> {
    return await exportSource(projectId)
  }

  async function exportSurfaceSource(surfaceId: string): Promise<string | undefined> {
    const projectId = currentProject.value?.id
    return projectId ? await exportSource(projectId, surfaceId) : undefined
  }

  const previewState = computed(() => {
    if (configError.value || previewSession.error.value) {
      return {
        label: configError.value
          || previewSession.error.value?.message
          || workbenchLocale.value.t('preview.blocked', 'Blocked'),
        tone: 'error' as const,
      }
    }
    if (!previewSession.compilation.value || !previewSession.session.value)
      return { label: workbenchLocale.value.t('preview.blocked', 'Blocked'), tone: 'error' as const }
    return {
      label: previewSession.ready.value
        ? dirty.value
          ? workbenchLocale.value.t('preview.liveDraft', 'Live draft')
          : workbenchLocale.value.t('preview.live', 'Live')
        : workbenchLocale.value.t('preview.starting', 'Starting preview'),
      tone: 'live' as const,
    }
  })
  const hasUnsavedChanges = computed(() => dirty.value || !!configError.value)
  const workspaceRecoveryNotice = computed<WorkbenchRecoveryNotice | undefined>(() => {
    if (persistenceSnapshot.value?.status === 'conflict') {
      return {
        action: 'versions',
        actionLabel: workbenchLocale.value.t('recovery.viewLatest', 'View latest'),
        secondaryAction: 'fork',
        secondaryActionLabel: workbenchLocale.value.t('recovery.saveAsProject', 'Save draft as new project'),
        tertiaryAction: 'reload',
        tertiaryActionLabel: workbenchLocale.value.t('recovery.discardAndReload', 'Discard and reload'),
        message: workbenchLocale.value.t(
          'recovery.revisionConflict',
          'This project changed in another session. Your local work is preserved as a recovery draft. Reload the latest revision or save the draft as another project.',
        ),
        tone: 'error',
      }
    }
    if (repository.value?.persistence === 'volatile') {
      return {
        message: workbenchLocale.value.t(
          'recovery.volatile',
          'Persistent browser storage is unavailable. This temporary workspace will be lost when the page is refreshed.',
        ),
        tone: 'warning',
      }
    }
    return undefined
  })
  const statusLabel = computed(() => {
    if (!repository.value)
      return workbenchLocale.value.t('status.loading', 'Loading')
    if (configError.value)
      return workbenchLocale.value.t('status.configError', 'Configuration error')
    switch (persistenceSnapshot.value?.status) {
      case 'saving': return workbenchLocale.value.t('status.saving', 'Autosaving')
      case 'pending': return workbenchLocale.value.t('status.pending', 'Changes pending')
      case 'failed': return workbenchLocale.value.t('status.failed', 'Autosave failed')
      case 'conflict': return workbenchLocale.value.t('status.conflict', 'External revision detected')
      case 'volatile': return workbenchLocale.value.t('status.temporary', 'Temporary session')
      case 'saved': return workbenchLocale.value.t('status.savedAuto', 'Autosaved')
      default: return repository.value.persistence === 'durable'
        ? workbenchLocale.value.t('status.savedAuto', 'Autosaved')
        : workbenchLocale.value.t('status.temporary', 'Temporary session')
    }
  })

  let listRecoveryDraftsPort = async (): Promise<WorkbenchRecoveryDraftSummary[]> => []
  const projectBinding = createWorkbenchProjectBinding({
    workspace,
    storageInfo,
    configError,
    currentAdapter,
    currentSurfaceId,
    currentProject,
    designSession,
    exportService,
    hasUnsavedChanges,
    isDisposed: () => disposed,
    listRecoveryDrafts: () => listRecoveryDraftsPort(),
    persistenceSnapshot,
    previewSession,
    projectSession,
    projectSessionSnapshot,
    projects,
    recoveryDrafts,
    repository,
    ui,
    workbenchLocale,
  })
  const pageCommands = createWorkbenchSurfaceCommands({
    busy,
    currentProject,
    executeProjectActions: projectBinding.executeProjectActions,
    selectCurrentSurface: projectBinding.selectCurrentSurface,
    ui,
  })
  const creationCommands = createWorkbenchCreationCommands({
    addPreparedSurface: pageCommands.addPreparedSurface,
    busy,
    currentProject,
    hasUnsavedChanges,
    isDisposed: () => disposed,
    openProject: projectBinding.openProject,
    projectSessionSnapshot,
    refreshProjects: projectBinding.refreshProjects,
    repository,
    ui,
    workbenchLocale,
  })
  const persistenceCommands = createWorkbenchPersistenceCommands({
    busy,
    configError,
    currentSurfaceId,
    currentProject,
    disposeProjectPersistence: projectBinding.disposeProjectPersistence,
    getPersistenceSession: projectBinding.getPersistenceSession,
    openRecoveryDraftStore: projectBinding.openRecoveryDraftStore,
    openProject: projectBinding.openProject,
    projectSession,
    recoveryDrafts,
    refreshProjects: projectBinding.refreshProjects,
    repository,
    repositoryRevision,
    ui,
    workbenchLocale,
  })
  const projectCommands = createWorkbenchProjectCommands({
    busy,
    closeProject: projectBinding.closeProject,
    currentProject,
    executeProjectActions: projectBinding.executeProjectActions,
    getPersistenceSession: projectBinding.getPersistenceSession,
    hasUnsavedChanges,
    openProject: projectBinding.openProject,
    refreshProjects: projectBinding.refreshProjects,
    repository,
    ui,
    workbenchLocale,
  })
  const assetCommands = createWorkbenchAssetCommands({
    busy,
    currentProject,
    executeProjectActions: projectBinding.executeProjectActions,
    readEmbedded: readEmbeddedResource,
  })
  const themeCommands = createWorkbenchThemeCommands({
    executeProjectActions: projectBinding.executeProjectActions,
  })
  listRecoveryDraftsPort = persistenceCommands.listRecoveryDrafts

  useWorkbenchControllerLifecycle({
    beforeDispose: () => {
      disposed = true
      projectBinding.invalidateOpenRequests()
      projectBinding.disposeProjectSubscription()
      designSession.dispose()
      exportService.clear()
      previewSession.dispose()
    },
    beforeUnloadRequired: () => persistenceSnapshot.value?.beforeUnloadRequired ?? false,
    dispose: async () => {
      await projectBinding.disposeProjectPersistence()
      workspace.adapter.value?.close()
    },
    handleVisibilityHidden: () => projectBinding.getPersistenceSession()?.handleVisibilityHidden(),
    initialize: projectBinding.initializeRepository,
    notify: ui.notify,
    setInitialized: value => initialized.value = value,
  })

  return {
    storageInfo,
    projects,
    busy,
    closeProject: projectBinding.closeProject,
    componentRegistry,
    configError,
    ...assetCommands,
    ...themeCommands,
    addComponentLibrary: projectCommands.addComponentLibrary,
    createFromJsonImport: creationCommands.createFromJsonImport,
    createNamedCheckpoint: persistenceCommands.createNamedCheckpoint,
    createSurfaceFromTemplate: creationCommands.createSurfaceFromTemplate,
    createSurface: creationCommands.createSurface,
    createProject: creationCommands.createProject,
    createProjectFromTemplate: creationCommands.createProjectFromTemplate,
    deleteProject: projectCommands.deleteProject,
    duplicateProject: creationCommands.duplicateProject,
    removeProjectImage: projectCommands.removeProjectImage,
    currentProject,
    currentGraph,
    currentSurface,
    currentSurfaceId,
    modelRevision,
    discardRecoveryDraft: persistenceCommands.discardRecoveryDraft,
    designerFieldNames,
    designerLayers,
    dirty,
    getCurrentAdapterId,
    handleSurfaceAction: pageCommands.handleSurfaceAction,
    inspectProjectVersion: persistenceCommands.inspectProjectVersion,
    initialized,
    listProjectVersions: persistenceCommands.listProjectVersions,
    listRecoveryDrafts: persistenceCommands.listRecoveryDrafts,
    localeOptions,
    previewState,
    readEmbeddedResource,
    async readProjectHome(projectId) {
      const document = (await repository.value?.get(projectId))?.document
      return document?.surfacesById[document.homeSurfaceId]
    },
    prepareJsonImport: creationCommands.prepareJsonImport,
    exportProject: creationCommands.exportProject,
    exportProjectSource,
    exportSurfaceSource,
    registry,
    repositoryRevision,
    recoveryDrafts,
    requestOpenProject: projectBinding.requestOpenProject,
    renameProject: projectCommands.renameProject,
    setProjectImage: projectCommands.setProjectImage,
    restoreProjectVersion: persistenceCommands.restoreProjectVersion,
    restoreRecoveryDraft: persistenceCommands.restoreRecoveryDraft,
    reloadCurrentProject: persistenceCommands.reloadCurrentProject,
    saveProject: persistenceCommands.saveProject,
    saveCurrentDraftAsProject: persistenceCommands.saveCurrentDraftAsProject,
    selectSurfaceFromDesigner: pageCommands.selectSurfaceFromDesigner,
    setProjectVersionLabel: persistenceCommands.setProjectVersionLabel,
    statusLabel,
    workbenchLocale,
    workspaceRecoveryNotice,
    designSession,
    exportService,
    previewSession,
  }
}
