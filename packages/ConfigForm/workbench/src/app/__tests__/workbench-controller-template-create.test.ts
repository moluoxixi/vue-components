// @vitest-environment happy-dom

import type { ProjectRepository } from '@moluoxixi/config-form-model'
import type { VueWrapper } from '@vue/test-utils'
import type { WorkbenchController, WorkbenchUiStore } from '..'
import type { StorageAdapter } from '../../storage'
import { createMemoryProjectRepository } from '@moluoxixi/config-form-model'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { createWorkbenchController, createWorkbenchUiStore } from '..'
import { loadWorkbenchAdapter } from '../../adapters'
import {
  buildExportSnapshot,
  builtInTemplateCatalogProvider,
  createMemoryProjectRecoveryDraftStore,
  createProjectTransferDocument,
  createSurfaceTransferDocument,
  createTemplateCatalogService,
} from '../../project'
import { createBuiltInProjectFixture } from '../../project/__tests__/fixtures'
import { createWorkspaceAccess } from '../../storage'

const mocks = vi.hoisted(() => ({
  createDraftStore: vi.fn(),
  externalReloads: new Array<() => unknown>(),
}))

vi.mock('../../project', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../project')>()
  return {
    ...actual,
    createProjectPersistenceSession: (...args: Parameters<typeof actual.createProjectPersistenceSession>) => {
      const [options] = args
      mocks.externalReloads.push(() => options.onExternalRevision?.('reload', {
        committedAt: '2026-09-04T00:00:00.000Z',
        kind: 'revision',
        projectId: options.editor.snapshot.document.id,
        repositoryRevision: options.editor.snapshot.repositoryRevision + 1,
        sequence: 1,
        sourceSessionId: 'stale-session',
        version: 1,
      }))
      return actual.createProjectPersistenceSession(...args)
    },
  }
})

const wrappers: VueWrapper[] = []

async function readNoEmbeddedResource(): Promise<Uint8Array | undefined> {
  return undefined
}

function durableRepository(): ProjectRepository {
  const repository = createMemoryProjectRepository()
  Object.defineProperty(repository, 'persistence', { value: 'durable' })
  return repository
}

function durableDraftStore(openError?: Error) {
  const store = createMemoryProjectRecoveryDraftStore()
  Object.defineProperty(store, 'persistence', { value: 'durable' })
  return Object.assign(store, {
    open: vi.fn(async () => {
      if (openError)
        throw openError
    }),
  })
}

async function setup(repository: ProjectRepository): Promise<{
  controller: WorkbenchController
  ui: WorkbenchUiStore
}> {
  const workspace = createWorkspaceAccess()
  const storage: StorageAdapter = {
    mode: 'local',
    name: 'Test workspace',
    projects: repository,
    records: { get: async () => null, list: async () => ({ records: [] }), write: async () => {} },
    drafts: () => repository.persistence === 'durable' ? mocks.createDraftStore() : createMemoryProjectRecoveryDraftStore(),
    check: async () => {},
    close: () => repository.close(),
    exportArchive: async () => { throw new Error('Archive is outside this fixture.') },
    importArchive: async () => { throw new Error('Archive is outside this fixture.') },
  }
  workspace.adapter.value = storage
  let controller!: WorkbenchController
  let ui!: WorkbenchUiStore
  wrappers.push(mount(defineComponent({
    setup() {
      ui = createWorkbenchUiStore({})
      controller = createWorkbenchController({}, ui, workspace)
      return () => h('div')
    },
  })))
  await flushPromises()
  await vi.waitFor(() => expect(controller.initialized.value).toBe(true), { timeout: 5_000 })
  return { controller, ui }
}

async function elementTemplate() {
  const result = await createTemplateCatalogService([builtInTemplateCatalogProvider]).load()
  return result.templates.find(template => template.manifest.id === 'element-profile')!
}

beforeEach(() => {
  mocks.externalReloads.length = 0
  mocks.createDraftStore.mockImplementation(() => durableDraftStore())
})

afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

describe('workbench version feedback and recovery', () => {
  it('shows the right transient notice after saving, naming and restoring a version', async () => {
    const repository = durableRepository()
    const { controller, ui } = await setup(repository)
    expect(await controller.createProjectFromTemplate(await elementTemplate(), 'Original')).toBe(true)
    await controller.saveProject()
    const revision = controller.repositoryRevision.value
    expect(ui.notice.value?.tone).toBe('success')
    expect(ui.message.value).toBe('')
    await controller.createNamedCheckpoint('Visitor form')
    expect(ui.notice.value?.message).toContain('Visitor form')
    expect(ui.message.value).toBe('')

    const id = controller.currentProject.value!.id
    expect(await controller.renameProject(id, 'Changed')).toBe(true)
    await controller.restoreProjectVersion(revision)
    expect(controller.currentProject.value?.name).toBe('Original')
    expect(controller.repositoryRevision.value).toBeGreaterThan(revision)
    expect(ui.notice.value?.message).toContain(`v${revision}`)
    expect(ui.notice.value?.message).toContain(`v${controller.repositoryRevision.value}`)
    expect(ui.notice.value?.message).not.toContain('Visitor form')
    expect(ui.message.value).toBe('')
    ui.clearNotice()
  })

  it('continues saving edits if the restore commit is rejected', async () => {
    const repository = durableRepository()
    const { controller, ui } = await setup(repository)
    expect(await controller.createProjectFromTemplate(await elementTemplate(), 'Visitor form')).toBe(true)
    const id = controller.currentProject.value!.id
    vi.spyOn(repository, 'commit').mockRejectedValueOnce(new Error('Restore unavailable'))
    await controller.restoreProjectVersion(controller.repositoryRevision.value)
    expect(ui.message.value).toBe('Restore unavailable')
    expect(controller.busy.value).toBe(false)
    expect(await controller.renameProject(id, 'Still editable')).toBe(true)
    expect((await repository.get(id))?.document.name).toBe('Still editable')
    expect(controller.dirty.value).toBe(false)
  })

  it('unlocks the editor after the recovery draft store fails to open', async () => {
    const repository = durableRepository()
    const { controller, ui } = await setup(repository)
    expect(await controller.createProjectFromTemplate(await elementTemplate(), 'Visitor form')).toBe(true)
    mocks.createDraftStore.mockReturnValueOnce(durableDraftStore(new Error('Recovery unavailable')))
    await controller.restoreRecoveryDraft('draft')
    expect(ui.message.value).toBe('Recovery unavailable')
    expect(controller.busy.value).toBe(false)
    expect(await controller.saveProject({ announce: false })).toBe(true)
  })

  it('preserves a pending image in a conflict copy without changing the other tab’s project', async () => {
    const repository = durableRepository()
    const { controller, ui } = await setup(repository)
    expect(await controller.createProjectFromTemplate(await elementTemplate(), 'Original')).toBe(true)
    const id = controller.currentProject.value!.id
    const original = (await repository.get(id))!
    await repository.commit({
      commandId: 'other-tab',
      document: { ...original.document, name: 'Remote' },
      expectedRepositoryRevision: original.repositoryRevision,
      id,
      metadata: { source: 'manual' },
    })
    const bytes = new Uint8Array([2, 4, 6, 8])
    const resourceId = await controller.createEmbeddedResource({
      name: 'Logo',
      fileName: 'logo.png',
      mediaType: 'image/png',
      bytes,
    })
    expect(resourceId).toBeTruthy()
    expect(await controller.saveProject()).toBe(false)
    expect(controller.workspaceRecoveryNotice.value?.secondaryAction).toBe('fork')
    await controller.saveCurrentDraftAsProject()
    const copy = controller.currentProject.value!
    expect(copy.id).not.toBe(id)
    const resource = copy.resources[resourceId!]
    if (resource?.kind !== 'embedded')
      throw new Error('Missing embedded image')
    expect(await repository.readEmbedded({ projectId: copy.id, resourceId: resource.id, contentHash: resource.contentHash })).toEqual(bytes)
    const other = (await repository.get(id))!
    expect(other.document.name).toBe('Remote')
    expect(other.document.resources[resourceId!]).toBeUndefined()
    expect(ui.message.value).toBe('')
    ui.clearNotice()
  })
})

describe('workbench template project creation transaction', () => {
  it('creates and saves a dialog before the project has any pages', async () => {
    const repository = durableRepository()
    const { controller, ui } = await setup(repository)
    expect(await controller.createProject('Overlay first', 'element-plus')).toBe(true)
    expect(await controller.createSurface('dialog')).toBe(true)
    expect(controller.currentSurface.value?.kind).toBe('dialog')
    expect(controller.currentProject.value?.homeSurfaceId).toBe('')
    expect(controller.configError.value).toBe('')
    expect(controller.designSession.compilation.value).toBeDefined()
    await controller.saveProject()
    expect(controller.dirty.value).toBe(false)
    const persisted = await repository.get(controller.currentProject.value!.id)
    expect(persisted?.document.surfaceOrder).toHaveLength(1)
    expect(await controller.createSurface('page')).toBe(true)
    expect(controller.currentProject.value?.homeSurfaceId).toBe(controller.currentSurfaceId.value)
    expect(controller.previewSession.compilation.value).toBeUndefined()
    ui.togglePreview()
    await flushPromises()
    expect(controller.previewSession.compilation.value).toBeDefined()
  })
  it('exports staged resource bytes before autosave and after replacing a saved file', async () => {
    const repository = durableRepository()
    const { controller } = await setup(repository)
    expect(await controller.createProjectFromTemplate(await elementTemplate(), 'Draft assets')).toBe(true)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const resourceId = await controller.createEmbeddedResource({
        name: 'Logo',
        fileName: 'logo.png',
        mediaType: 'image/png',
        bytes: new Uint8Array([1, 2, 3]),
      })
      expect(resourceId).toBeTruthy()
      const projectId = controller.currentProject.value!.id
      expect((await repository.get(projectId))?.document.resources[resourceId!]).toBeUndefined()

      async function expectExportedBytes(contentBase64: string): Promise<void> {
        const captured = controller.exportService.capture()
        expect(captured).toBeDefined()
        const exported = await buildExportSnapshot(captured!)
        for (const artifact of [exported.rawSource, exported.configBindings]) {
          expect(artifact.status, artifact.status === 'failed' ? JSON.stringify(artifact.diagnostics) : '').toBe('ready')
          if (artifact.status === 'ready') {
            expect(artifact.fileSet.files).toContainEqual(expect.objectContaining({
              kind: 'binary',
              contentBase64,
            }))
          }
        }
      }

      await expectExportedBytes('AQID')
      await controller.saveProject()
      expect(controller.dirty.value).toBe(false)
      expect(await controller.replaceEmbeddedResource(resourceId!, {
        name: 'Updated logo',
        fileName: 'logo.png',
        mediaType: 'image/png',
        bytes: new Uint8Array([4, 5, 6, 7]),
      })).toBe(true)
      expect((await repository.get(projectId))?.document.resources[resourceId!]).toMatchObject({ byteLength: 3 })
      await expectExportedBytes('BAUGBw==')
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('renames current and inactive projects through Model commands before persistence', async () => {
    const repository = durableRepository()
    const adapter = await loadWorkbenchAdapter('element-plus')
    for (const [id, name] of [['project-a', 'Project A'], ['project-b', 'Project B']] as const) {
      await repository.create({
        document: createBuiltInProjectFixture('element-profile', { id, name }, adapter.componentRegistry.lock),
        embeddedContents: [],
      })
    }
    const { controller } = await setup(repository)
    expect(controller.currentProject.value).toBeUndefined()
    const currentId = 'project-a'
    const inactiveId = 'project-b'
    await controller.requestOpenProject(currentId)

    expect(await controller.renameProject(currentId, 'Current renamed')).toBe(true)
    expect(controller.currentProject.value?.name).toBe('Current renamed')
    expect((await repository.get(currentId))?.document.name).toBe('Current renamed')

    expect(await controller.renameProject(inactiveId, 'Inactive renamed')).toBe(true)
    expect((await repository.get(inactiveId))?.document.name).toBe('Inactive renamed')
    expect(controller.currentProject.value?.id).toBe(currentId)
  })

  it('deletes an inactive project without disturbing the active editor session', async () => {
    const repository = durableRepository()
    const adapter = await loadWorkbenchAdapter('element-plus')
    for (const [id, name] of [['delete-a', 'Delete A'], ['delete-b', 'Delete B']] as const) {
      await repository.create({
        document: createBuiltInProjectFixture('element-profile', { id, name }, adapter.componentRegistry.lock),
        embeddedContents: [],
      })
    }
    const { controller } = await setup(repository)
    const activeId = 'delete-a'
    const inactiveId = 'delete-b'
    await controller.requestOpenProject(activeId)

    expect(await controller.deleteProject(inactiveId)).toBe(true)
    expect(await repository.get(inactiveId)).toBeUndefined()
    expect(controller.currentProject.value?.id).toBe(activeId)
    expect(controller.projects.value.map(project => project.id)).toEqual([activeId])
  })

  it('deletes a persisted project when persistence preparation prevents activation', async () => {
    const repository = durableRepository()
    const deleteProject = vi.spyOn(repository, 'delete')
    const draftStore = durableDraftStore(new Error('recovery store unavailable'))
    const closeDraftStore = vi.spyOn(draftStore, 'close')
    mocks.createDraftStore.mockImplementation(() => draftStore)
    const { controller, ui } = await setup(repository)
    const notify = vi.spyOn(ui, 'notify')

    const created = await controller.createProjectFromTemplate(await elementTemplate(), 'Failed activation')
    const projectId = deleteProject.mock.calls[0]?.[0]

    expect(created).toBe(false)
    expect(projectId).toBeTypeOf('string')
    expect(controller.currentProject.value).toBeUndefined()
    expect(await repository.get(projectId!)).toBeUndefined()
    expect(closeDraftStore).toHaveBeenCalledOnce()
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ message: 'recovery store unavailable' }))
  })

  it('reports rollback failure and leaves the unactivated project recoverable', async () => {
    const repository = durableRepository()
    const createProject = vi.spyOn(repository, 'create')
    vi.spyOn(repository, 'delete').mockRejectedValue(new Error('delete failed'))
    mocks.createDraftStore.mockImplementation(() => durableDraftStore(new Error('recovery store unavailable')))
    const { controller, ui } = await setup(repository)
    const notify = vi.spyOn(ui, 'notify')

    const created = await controller.createProjectFromTemplate(await elementTemplate(), 'Rollback failure')
    const projectId = createProject.mock.calls[0]!.at(0)!.document.id

    expect(created).toBe(false)
    expect(controller.currentProject.value).toBeUndefined()
    expect(await repository.get(projectId)).toBeDefined()
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({
      message: expect.stringContaining('Repository compensation failed: delete failed'),
    }))
  })

  it('preserves the active project and adapter when the replacement cannot activate', async () => {
    const repository = durableRepository()
    const adapter = await loadWorkbenchAdapter('element-plus')
    await repository.create({
      document: createBuiltInProjectFixture('element-profile', {
        id: 'existing-project',
        name: 'Existing project',
      }, adapter.componentRegistry.lock),
      embeddedContents: [],
    })
    const createReplacement = vi.spyOn(repository, 'create')
    const deleteProject = vi.spyOn(repository, 'delete')
    const { controller } = await setup(repository)
    await controller.requestOpenProject('existing-project')
    expect(controller.currentProject.value?.id).toBe('existing-project')
    expect(controller.getCurrentAdapterId()).toBe('element-plus')
    expect(controller.configError.value).toBe('')
    mocks.createDraftStore.mockImplementation(() => durableDraftStore(new Error('replacement unavailable')))
    const templates = await createTemplateCatalogService([builtInTemplateCatalogProvider]).load()
    const replacement = templates.templates.find(template => template.manifest.id === 'antd-profile')!

    const created = await controller.createProjectFromTemplate(replacement, 'Replacement')

    expect(created).toBe(false)
    expect(createReplacement).toHaveBeenCalledOnce()
    expect(deleteProject).toHaveBeenCalledOnce()
    expect(controller.currentProject.value?.id).toBe('existing-project')
    expect(controller.getCurrentAdapterId()).toBe('element-plus')
  }, 20_000)

  it('keeps an activated project when the post-open catalog refresh fails', async () => {
    const repository = durableRepository()
    const listProjects = vi.spyOn(repository, 'list')
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error('catalog refresh failed'))
    const deleteProject = vi.spyOn(repository, 'delete')
    const { controller, ui } = await setup(repository)
    const notify = vi.spyOn(ui, 'notify')

    const created = await controller.createProjectFromTemplate(await elementTemplate(), 'Refresh failure')
    const projectId = controller.currentProject.value?.id

    expect(created).toBe(true)
    expect(projectId).toBeTypeOf('string')
    expect(await repository.get(projectId!)).toBeDefined()
    expect(deleteProject).not.toHaveBeenCalled()
    expect(listProjects).toHaveBeenCalledTimes(2)
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ message: 'catalog refresh failed' }))
  })

  it('imports a prepared Surface as one undoable command and autosaves it', async () => {
    const repository = durableRepository()
    const commit = vi.spyOn(repository, 'commit')
    const adapter = await loadWorkbenchAdapter('element-plus')
    await repository.create({
      document: createBuiltInProjectFixture('element-profile', {
        id: 'import-host',
        name: 'Import host',
      }, adapter.componentRegistry.lock),
      embeddedContents: [],
    })
    const { controller } = await setup(repository)
    await controller.requestOpenProject('import-host')
    const project = controller.currentProject.value!
    const transferProject = structuredClone(project)
    const transferSurface = transferProject.surfacesById[transferProject.homeSurfaceId]!
    if (transferSurface.kind !== 'page')
      throw new TypeError('Expected the transfer fixture home Surface to be a Page.')
    const transferDocument = {
      ...transferProject,
      surfacesById: {
        ...transferProject.surfacesById,
        [transferSurface.id]: { ...transferSurface, route: '/imported-surface' },
      },
    }
    const source = await createSurfaceTransferDocument(
      transferDocument,
      transferDocument.homeSurfaceId,
      request => repository.readEmbedded(request),
    )
    expect(source).toBeDefined()
    const analyzed = await controller.prepareJsonImport(JSON.stringify(source), 'surface')
    expect(analyzed.success).toBe(true)
    if (!analyzed.success || analyzed.prepared.target !== 'surface')
      return
    const beforeDocument = structuredClone(controller.currentProject.value!)
    const beforeCount = controller.currentProject.value!.surfaceOrder.length
    const beforeHistoryPosition = controller.designSession.historyControl.value.history!.position

    expect(await controller.createFromJsonImport(analyzed.prepared)).toBe(true)
    expect(controller.currentProject.value!.surfaceOrder).toHaveLength(beforeCount + 1)
    expect(controller.currentSurfaceId.value).toBe(analyzed.prepared.surface.id)
    expect(controller.designSession.historyControl.value).toMatchObject({ canUndo: true })
    expect(controller.designSession.historyControl.value.history?.position).toBe(beforeHistoryPosition + 1)
    await vi.waitFor(() => expect(commit).toHaveBeenCalledOnce(), { timeout: 5_000 })
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      document: analyzed.prepared.document,
      embeddedWrites: [],
    }))
    expect((await repository.get(project.id))?.document.surfaceOrder).toHaveLength(beforeCount + 1)

    expect(controller.designSession.historyControl.value.undo()).toBe(true)
    expect(controller.currentProject.value).toEqual(beforeDocument)
    expect(controller.designSession.historyControl.value.history?.position).toBe(beforeHistoryPosition)
    await vi.waitFor(async () => {
      expect((await repository.get(project.id))?.document).toEqual(beforeDocument)
    }, { timeout: 5_000 })
  })

  it('rejects a prepared Surface after the host project changes', async () => {
    const repository = durableRepository()
    const adapter = await loadWorkbenchAdapter('element-plus')
    await repository.create({
      document: createBuiltInProjectFixture('element-profile', {
        id: 'stale-import-host',
        name: 'Stale import host',
      }, adapter.componentRegistry.lock),
      embeddedContents: [],
    })
    const { controller } = await setup(repository)
    await controller.requestOpenProject('stale-import-host')
    const project = controller.currentProject.value!
    const sourceSurface = project.surfacesById[project.homeSurfaceId]!
    const transferProject = structuredClone(project)
    const transferSurface = transferProject.surfacesById[transferProject.homeSurfaceId]!
    if (transferSurface.kind !== 'page')
      throw new TypeError('Expected the transfer fixture home Surface to be a Page.')
    const transferDocument = {
      ...transferProject,
      surfacesById: {
        ...transferProject.surfacesById,
        [transferSurface.id]: { ...transferSurface, route: '/stale-import-surface' },
      },
    }
    const source = await createSurfaceTransferDocument(
      transferDocument,
      transferSurface.id,
      request => repository.readEmbedded(request),
    )
    expect(source).toBeDefined()
    const analyzed = await controller.prepareJsonImport(JSON.stringify(source), 'surface')
    expect(analyzed.success).toBe(true)
    if (!analyzed.success)
      return
    await controller.handleSurfaceAction({ type: 'surface.rename', surfaceId: sourceSurface.id, name: 'Changed after analysis' })
    const historyPosition = controller.designSession.historyControl.value.history?.position
    const surfaceId = controller.currentSurfaceId.value

    expect(await controller.createFromJsonImport(analyzed.prepared)).toBe(false)
    expect(controller.currentProject.value!.surfaceOrder).toHaveLength(1)
    expect(controller.designSession.historyControl.value.history?.position).toBe(historyPosition)
    expect(controller.currentSurfaceId.value).toBe(surfaceId)
  })

  it('compensates an imported project when activation preparation fails', async () => {
    const repository = durableRepository()
    const adapter = await loadWorkbenchAdapter('element-plus')
    const sourceDocument = createBuiltInProjectFixture('element-profile', {
      id: 'imported-project-source',
      name: 'Imported project source',
    }, adapter.componentRegistry.lock)
    const source = await createProjectTransferDocument(sourceDocument, readNoEmbeddedResource)
    const deleteProject = vi.spyOn(repository, 'delete')
    mocks.createDraftStore.mockImplementation(() => durableDraftStore(new Error('import activation unavailable')))
    const { controller } = await setup(repository)
    const analyzed = await controller.prepareJsonImport(JSON.stringify(source), 'project')
    expect(analyzed.success).toBe(true)
    if (!analyzed.success)
      return

    expect(await controller.createFromJsonImport(analyzed.prepared)).toBe(false)
    expect(deleteProject).toHaveBeenCalledOnce()
    expect(controller.currentProject.value).toBeUndefined()
    expect(await repository.get(deleteProject.mock.calls[0]![0])).toBeUndefined()
  })

  it('rejects a prepared project when a secondary Surface fails final compilation', async () => {
    const repository = durableRepository()
    const createProject = vi.spyOn(repository, 'create')
    const adapter = await loadWorkbenchAdapter('element-plus')
    const source = createBuiltInProjectFixture('element-profile', {
      id: 'multi-page-source',
      name: 'Multi-page source',
    }, adapter.componentRegistry.lock)
    const home = source.surfacesById[source.homeSurfaceId]!
    const secondary = {
      ...structuredClone(home),
      id: 'secondary',
      name: 'Secondary',
      route: '/secondary',
    }
    source.surfaceOrder.push(secondary.id)
    source.surfacesById[secondary.id] = secondary
    const { controller } = await setup(repository)
    const transfer = await createProjectTransferDocument(source, readNoEmbeddedResource)
    const analyzed = await controller.prepareJsonImport(JSON.stringify(transfer), 'project')
    expect(analyzed.success).toBe(true)
    if (!analyzed.success || analyzed.prepared.target !== 'project')
      return

    const candidate = structuredClone(analyzed.prepared.document)
    const candidateSecondary = candidate.surfacesById[candidate.surfaceOrder[1]!]!
    const nodeId = candidateSecondary.graph.root[0]!.nodeId
    const node = candidateSecondary.graph.nodesById[nodeId]!
    candidateSecondary.graph.nodesById[nodeId] = {
      id: node.id,
      component: node.component,
      kind: 'layout',
      props: structuredClone(node.props),
      slots: {},
    }

    expect(await controller.createFromJsonImport({
      ...analyzed.prepared,
      document: candidate,
    })).toBe(false)
    expect(createProject).not.toHaveBeenCalled()
    expect(controller.currentProject.value).toBeUndefined()
  })

  it('preserves edits made while an external reload is waiting for its draft store', async () => {
    const repository = durableRepository()
    const { controller } = await setup(repository)
    expect(await controller.createProjectFromTemplate(await elementTemplate(), 'Original')).toBe(true)
    await controller.saveProject()
    const original = (await repository.get(controller.currentProject.value!.id))!
    await repository.commit({ id: original.document.id, commandId: 'external-edit', expectedRepositoryRevision: original.repositoryRevision, document: { ...original.document, name: 'Other client' }, metadata: { source: 'manual' } })
    let release!: () => void
    let opened!: () => void
    const gate = new Promise<void>(accept => release = accept)
    const waiting = new Promise<void>(accept => opened = accept)
    const store = durableDraftStore()
    store.open.mockImplementation(async () => {
      opened()
      await gate
    })
    mocks.createDraftStore.mockReturnValueOnce(store)
    const reload = mocks.externalReloads.at(-1)!()
    await waiting
    await controller.renameProject(original.document.id, 'My draft')
    release()
    await reload
    expect(controller.currentProject.value!.name).toBe('My draft')
    expect(controller.dirty.value).toBe(true)
    expect(controller.workspaceRecoveryNotice.value).toBeDefined()
    expect((await repository.get(original.document.id))!.document.name).toBe('Other client')
  })

  it('ignores an external reload callback from a superseded project session', async () => {
    const repository = durableRepository()
    const adapter = await loadWorkbenchAdapter('element-plus')
    await repository.create({
      document: createBuiltInProjectFixture('element-profile', {
        id: 'project-a',
        name: 'Project A',
      }, adapter.componentRegistry.lock),
      embeddedContents: [],
    })
    await repository.create({
      document: createBuiltInProjectFixture('element-profile', {
        id: 'project-b',
        name: 'Project B',
      }, adapter.componentRegistry.lock),
      embeddedContents: [],
    })
    const { controller } = await setup(repository)
    await controller.requestOpenProject('project-a')
    const reloadSupersededProject = mocks.externalReloads[0]!
    const targetProjectId = 'project-b'

    await controller.requestOpenProject(targetProjectId)
    expect(controller.currentProject.value?.id).toBe(targetProjectId)
    await reloadSupersededProject()
    await flushPromises()

    expect(controller.currentProject.value?.id).toBe(targetProjectId)
  })
})
