import type { createDesignerLocale } from '@moluoxixi/config-form-designer'
import type {
  ProjectDocument,
  ProjectEmbeddedResourceWrite,
  ProjectRecoveryDraftStore,
  ProjectRepository,
  ProjectVersionSummary,
} from '@moluoxixi/config-form-model'
import type { ComputedRef, Ref, ShallowRef } from 'vue'
import type {
  ProjectEditorSession,
  ProjectEditorSessionSnapshot,
  ProjectPersistenceSession,
} from '../../project'
import type { WorkbenchRecoveryDraftSummary, WorkbenchUiStore } from '../types'

async function readEmbeddedSnapshot(
  session: ProjectEditorSession,
  document: ProjectDocument,
): Promise<ProjectEmbeddedResourceWrite[]> {
  const resources = Object.values(document.resources)
    .filter(resource => resource.kind === 'embedded')
    .sort((left, right) => left.id.localeCompare(right.id))
  return await Promise.all(resources.map(async (resource) => {
    const bytes = await session.readEmbedded({
      projectId: document.id,
      resourceId: resource.id,
      contentHash: resource.contentHash,
    })
    if (!bytes)
      throw new Error(`Embedded Resource bytes are unavailable: ${resource.id}`)
    return {
      resourceId: resource.id,
      contentHash: resource.contentHash,
      bytes: new Uint8Array(bytes),
    }
  }))
}

export function createWorkbenchPersistenceCommands(options: {
  busy: Ref<boolean>
  configError: Ref<string>
  currentSurfaceId: Ref<string>
  currentProject: ComputedRef<ProjectEditorSessionSnapshot['document'] | undefined>
  getPersistenceSession: () => ProjectPersistenceSession | undefined
  openProject: (id: string, surfaceId?: string, externalBase?: ProjectEditorSession) => Promise<void>
  openRecoveryDraftStore: () => Promise<ProjectRecoveryDraftStore | undefined>
  projectSession: ShallowRef<ProjectEditorSession | undefined>
  recoveryDrafts: ShallowRef<WorkbenchRecoveryDraftSummary[]>
  refreshProjects: () => Promise<void>
  repository: ShallowRef<ProjectRepository | undefined>
  repositoryRevision: ComputedRef<number>
  ui: WorkbenchUiStore
  workbenchLocale: ComputedRef<ReturnType<typeof createDesignerLocale>>
}) {
  const {
    busy,
    configError,
    currentSurfaceId,
    currentProject,
    getPersistenceSession,
    openProject,
    projectSession,
    recoveryDrafts,
    refreshProjects,
    repository,
    repositoryRevision,
    ui,
    workbenchLocale,
  } = options

  async function saveProject({ announce = true }: { announce?: boolean } = {}): Promise<boolean> {
    const activePersistence = getPersistenceSession()
    if (!activePersistence || !repository.value || busy.value)
      return false
    if (configError.value) {
      ui.notify(configError.value)
      return false
    }
    busy.value = true
    ui.clearMessage()
    try {
      const result = await activePersistence.flush()
      if (!result)
        return false
      if (!result.success) {
        ui.notify(result.error.message)
        return false
      }
      await refreshProjects()
      if (announce) {
        ui.showNotice({
          tone: result.newerEdits ? 'info' : 'success',
          message: result.newerEdits
            ? workbenchLocale.value.t(
                'workbench.savedWithNewer',
                'Saved revision {revision}. Newer edits remain unsaved.',
                { revision: result.repositoryRevision },
              )
            : workbenchLocale.value.t('workbench.saved', 'Saved revision {revision}', { revision: result.repositoryRevision }),
        })
      }
      return !result.newerEdits
    }
    catch (error) {
      ui.notify(error)
      return false
    }
    finally {
      busy.value = false
    }
  }

  async function createNamedCheckpoint(label: string): Promise<void> {
    const activePersistence = getPersistenceSession()
    if (!activePersistence || configError.value || busy.value)
      return
    busy.value = true
    ui.clearMessage()
    try {
      const result = await activePersistence.createNamedCheckpoint(label)
      if (!result)
        return
      if (!result.success) {
        ui.notify(result.error.message)
        return
      }
      await refreshProjects()
      ui.showNotice({
        tone: 'success',
        message: workbenchLocale.value.t(
          'workbench.checkpointCreated',
          'Created checkpoint “{label}” at v{revision}',
          { label: label.trim(), revision: result.repositoryRevision },
        ),
      })
    }
    catch (error) {
      ui.notify(error)
    }
    finally {
      busy.value = false
    }
  }

  async function listProjectVersions(): Promise<ProjectVersionSummary[]> {
    const projectId = currentProject.value?.id
    return projectId && repository.value
      ? await repository.value.listVersions(projectId)
      : []
  }

  async function setProjectVersionLabel(revision: number, label?: string): Promise<void> {
    const projectId = currentProject.value?.id
    const activeRepository = repository.value
    if (!projectId || !activeRepository)
      return
    await activeRepository.setVersionLabel({
      projectId,
      revision,
      ...(label !== undefined ? { label } : {}),
      expectedRepositoryRevision: repositoryRevision.value,
    })
  }

  async function inspectProjectVersion(revision: number) {
    const projectId = currentProject.value?.id
    return projectId && repository.value
      ? await repository.value.getVersion(projectId, revision)
      : undefined
  }

  async function restoreProjectVersion(revision: number): Promise<void> {
    const session = projectSession.value
    const activeRepository = repository.value
    const activePersistence = getPersistenceSession()
    if (!session || !activeRepository || !activePersistence || busy.value)
      return
    const projectId = session.snapshot.document.id
    busy.value = true
    ui.clearMessage()
    ui.clearNotice()
    try {
      const flushed = await activePersistence.flush()
      if (!flushed)
        return
      if (!flushed.success)
        throw new Error(flushed.error.message)
      const version = await activeRepository.getVersion(projectId, revision)
      if (!version)
        throw new Error(`Project version does not exist: ${projectId}@${revision}`)
      if (projectSession.value !== session)
        return
      if (flushed.newerEdits || session.snapshot.dirty)
        throw new Error(workbenchLocale.value.t('workbench.restorePending', 'Save the latest changes before restoring.'))
      // Binding the restored project closes the previous session. A rejected commit must leave autosave active.
      const result = await activeRepository.commit({
        commandId: `${projectId}:restore:${revision}:${Date.now().toString(36)}`,
        document: version.document,
        expectedRepositoryRevision: flushed.repositoryRevision,
        id: projectId,
        metadata: { source: 'restore', restoredFromRevision: revision },
      })
      await openProject(projectId, currentSurfaceId.value, session)
      await refreshProjects()
      if (currentProject.value?.id === projectId && repositoryRevision.value === result.project.repositoryRevision) {
        ui.showNotice({
          tone: 'success',
          message: workbenchLocale.value.t('workbench.versionRestored', 'Restored v{source} as v{revision}', {
            source: revision,
            revision: result.project.repositoryRevision,
          }),
        })
      }
    }
    catch (error) {
      ui.notify(error)
    }
    finally {
      busy.value = false
    }
  }

  const { openRecoveryDraftStore } = options

  async function listRecoveryDrafts(): Promise<WorkbenchRecoveryDraftSummary[]> {
    const store = await openRecoveryDraftStore()
    if (!store)
      return []
    try {
      const drafts = await store.list(currentProject.value?.id)
      return await Promise.all(drafts
        .filter(draft => draft.draftId !== getPersistenceSession()?.draftId)
        .map(async draft => ({
          ...draft,
          presence: await (getPersistenceSession()?.querySessionPresence(draft.sessionId)
            ?? Promise.resolve('unknown' as const)),
        })))
    }
    finally {
      store.close()
    }
  }

  async function discardRecoveryDraft(draftId: string): Promise<void> {
    const store = await openRecoveryDraftStore()
    if (!store)
      return
    try {
      await store.delete(draftId)
      recoveryDrafts.value = recoveryDrafts.value.filter(draft => draft.draftId !== draftId)
    }
    finally {
      store.close()
    }
  }

  async function restoreRecoveryDraft(draftId: string): Promise<void> {
    const activeRepository = repository.value
    const session = projectSession.value
    if (!activeRepository || !session || busy.value)
      return
    const projectId = session.snapshot.document.id
    busy.value = true
    ui.clearMessage()
    ui.clearNotice()
    let store: ProjectRecoveryDraftStore | undefined
    try {
      store = await openRecoveryDraftStore()
      const draft = await store?.get(draftId)
      const latest = await activeRepository.get(projectId)
      if (projectSession.value !== session)
        return
      if (session.snapshot.dirty)
        throw new Error(workbenchLocale.value.t('workbench.restorePending', 'Save the latest changes before restoring.'))
      if (!draft || !latest)
        throw new Error('Recovery draft is no longer available.')
      if (draft.projectId !== projectId
        || draft.baseRepositoryRevision !== latest.repositoryRevision) {
        throw new Error('Recovery draft is based on another project revision and cannot be applied automatically.')
      }
      await activeRepository.commit({
        commandId: `${projectId}:recover:${draft.editVersion}:${Date.now().toString(36)}`,
        document: draft.document,
        embeddedWrites: draft.embeddedContents,
        expectedRepositoryRevision: latest.repositoryRevision,
        id: projectId,
        metadata: { source: 'manual', label: 'Recovered draft' },
      })
      await openProject(projectId, currentSurfaceId.value, session)
      await store?.delete(draftId)
      await refreshProjects()
      recoveryDrafts.value = recoveryDrafts.value.filter(draft => draft.draftId !== draftId)
    }
    catch (error) {
      ui.notify(error)
    }
    finally {
      store?.close()
      busy.value = false
    }
  }

  async function reloadCurrentProject(): Promise<void> {
    const projectId = currentProject.value?.id
    const surfaceId = currentSurfaceId.value
    if (!projectId || busy.value)
      return
    busy.value = true
    ui.clearMessage()
    try {
      const discardedDraftId = getPersistenceSession()?.draftId
      await openProject(projectId, surfaceId)
      if (discardedDraftId)
        await discardRecoveryDraft(discardedDraftId)
      ui.showNotice({ tone: 'success', message: workbenchLocale.value.t('recovery.reloaded', 'Reloaded the latest saved revision') })
    }
    catch (error) {
      ui.notify(error)
    }
    finally {
      busy.value = false
    }
  }

  async function saveCurrentDraftAsProject(): Promise<void> {
    const activeRepository = repository.value
    const session = projectSession.value
    const surfaceId = currentSurfaceId.value
    if (!activeRepository || !session || busy.value)
      return
    busy.value = true
    ui.clearMessage()
    try {
      await getPersistenceSession()?.handleVisibilityHidden()
      const oldDraftId = getPersistenceSession()?.draftId
      const { document, editVersion } = session.snapshot
      // The editor also owns new or replaced files that never reached the repository.
      const fork = structuredClone(document) as ProjectDocument
      const embeddedContents = await readEmbeddedSnapshot(session, fork)
      const id = `${document.id}-recovered-${Date.now().toString(36)}`
      fork.id = id
      fork.name = `${document.name} recovered`
      await activeRepository.create({ document: fork, embeddedContents })
      await refreshProjects()
      if (session !== projectSession.value || editVersion !== session.snapshot.editVersion)
        return
      await openProject(id, surfaceId)
      if (currentProject.value?.id !== id)
        return
      if (oldDraftId && editVersion === session.snapshot.editVersion)
        await discardRecoveryDraft(oldDraftId)
      ui.showNotice({
        tone: 'success',
        message: workbenchLocale.value.t(
          'recovery.savedAsProject',
          'Saved local draft as “{name}”',
          { name: fork.name },
        ),
      })
    }
    catch (error) {
      ui.notify(error)
    }
    finally {
      busy.value = false
    }
  }

  return {
    createNamedCheckpoint,
    discardRecoveryDraft,
    inspectProjectVersion,
    listProjectVersions,
    listRecoveryDrafts,
    reloadCurrentProject,
    restoreProjectVersion,
    restoreRecoveryDraft,
    saveCurrentDraftAsProject,
    saveProject,
    setProjectVersionLabel,
  }
}
