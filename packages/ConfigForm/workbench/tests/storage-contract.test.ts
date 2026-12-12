// @vitest-environment node
import type { StorageAdapter, WorkspaceStorageMode } from '../src/storage'
import { mkdtemp, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { countWorkspaceArchive, createWorkspaceBackupParts, sha256ContentHash, validateWorkspaceArchive, workspaceImportBytes } from '@moluoxixi/config-form-model'
import { createStudioNode, createStudioProject } from '@moluoxixi/config-form-studio'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startLocalWorkspace } from '../../local/src/services/server'
import { copyTemplate, createBlankTemplate } from '../src/project'
import { createConversationStorage, createWorkspaceAccess, DatabaseStorageAdapter, executeWorkspaceTransfer, getStorageConfiguration, LocalStorageAdapter, prepareWorkspaceTransfer, restoreWorkspaceTarget, verifyWorkspaceTransfer, WorkspaceTransferError } from '../src/storage'
import 'fake-indexeddb/auto'

const cleanups: Array<() => void | Promise<void>> = []
afterEach(async () => {
  while (cleanups.length)
    await cleanups.pop()!()
})

async function backend(port = 0) {
  const directory = await mkdtemp(join(tmpdir(), 'configform-storage-contract-'))
  cleanups.push(() => rm(directory, { recursive: true, force: true }))
  const service = await startLocalWorkspace({ directory, port })
  let stopped: Promise<unknown> | undefined
  const stop = () => stopped ??= service.close()
  cleanups.push(async () => {
    await stop()
  })
  return { directory, service, stop }
}

async function fixture(mode: WorkspaceStorageMode, endpoint?: string) {
  const dbName = `storage-contract-${crypto.randomUUID()}`
  const url = mode === 'database' ? endpoint ?? (await backend()).service.url : undefined
  const open = async () => {
    const adapter = url ? await DatabaseStorageAdapter.open(url) : await LocalStorageAdapter.open(dbName)
    cleanups.push(() => adapter.close())
    return adapter
  }
  return { adapter: await open(), reopen: open }
}

function chat(text: string) {
  const reference = { id: 'title-reference', label: 'Intake title', target: { surfaceId: 'home', nodeId: 'title' } }
  return {
    activeId: 'session',
    sessions: [{
      id: 'session',
      created: 1,
      draft: {
        text: 'next',
        attachments: [{ id: 'brief', name: 'brief.txt', mediaType: 'text/plain', data: 'Title should describe the intake form.' }],
        references: [reference],
        annotations: [{ ...reference, id: 'check-title', text: 'Check this heading.' }],
      },
      pending: [{ id: 'next-turn', transcript: 'Check the updated title.' }],
      turns: [{
        id: 'turn',
        state: 'done',
        prompt: 'Review the page',
        reply: text,
        tools: [{ id: 'read', name: 'Read page', status: 'done', output: { title: 'Intake page' } }],
        tasks: [{ id: 'review', label: 'Review selected title', status: 'done' }],
      }],
    }],
  }
}

async function populate(adapter: StorageAdapter) {
  const document = createStudioProject({ id: 'intake', name: 'Intake', preset: 'studio' })
  const node = createStudioNode({ id: 'title', component: 'native.title', preset: 'studio', props: { text: 'Intake page' } })
  Object.assign(document.surfacesById.home!.graph.nodesById, node.nodesById)
  document.surfacesById.home!.graph.root.push(...node.root)
  const bytes = new Uint8Array([99, 111, 112, 121])
  const contentHash = await sha256ContentHash(bytes)
  document.resources.cover = { id: 'cover', name: 'Cover', fileName: 'cover.bin', mediaType: 'application/octet-stream', kind: 'embedded', contentHash, byteLength: bytes.length }
  await adapter.projects.create({ document, embeddedContents: [{ resourceId: 'cover', contentHash, bytes }] })
  const template = copyTemplate(createBlankTemplate('studio', 'page'), 'Reusable intake')
  const { providerId: _, ...seed } = template
  await adapter.records.write('templates', [{ key: template.manifest.id, value: seed }])
  await adapter.records.write('conversations', [{ key: document.id, value: chat('Page reviewed') }])
  await adapter.records.write('preferences', [{ key: 'appearance', value: { theme: 'light' } }])
  return { document, bytes, contentHash, template }
}

function updateTitle(document: Awaited<ReturnType<typeof populate>>['document'], text: string) {
  const edited = structuredClone(document)
  edited.surfacesById.home!.graph.nodesById.title!.props.text = text
  return edited
}

describe.each(['local', 'database'] as const)('%s storage contract', (mode) => {
  it('persists and queries projects, pages, resources, templates, chat and preferences', async () => {
    const { adapter, reopen } = await fixture(mode)
    const { document, bytes, contentHash, template } = await populate(adapter)
    const edited = updateTitle(document, 'Saved with both adapters')
    await adapter.projects.commit({ id: document.id, commandId: 'edit-title', expectedRepositoryRevision: 0, document: edited, metadata: { source: 'manual' } })
    expect(await adapter.projects.list({ search: 'intake', limit: 1 })).toMatchObject([{ id: document.id, repositoryRevision: 1 }])
    expect(await adapter.projects.list({ offset: 1, limit: 1 })).toEqual([])
    adapter.close()
    const reopened = await reopen()
    expect((await reopened.projects.get(document.id))?.document).toEqual(edited)
    expect((await reopened.projects.getVersion(document.id, 0))?.document).toEqual(document)
    expect(await reopened.projects.readEmbedded({ projectId: document.id, resourceId: 'cover', contentHash })).toEqual(bytes)
    expect(await reopened.records.get('templates', template.manifest.id)).toHaveProperty('surface', template.surface)
    expect(await reopened.records.get('conversations', document.id)).toEqual(chat('Page reviewed'))
    expect(await reopened.records.get('preferences', 'appearance')).toEqual({ theme: 'light' })
    expect(countWorkspaceArchive(await reopened.exportArchive())).toMatchObject({ projects: 1, pages: 1, templates: 1, conversations: 1, messages: 1, resources: 1 })
    await reopened.projects.delete(document.id)
    await expect(reopened.projects.get(document.id)).resolves.toBeFalsy()
    await expect(reopened.records.get('conversations', document.id)).resolves.toBeNull()
    await expect(reopened.records.get('templates', template.manifest.id)).resolves.toBeTruthy()
  })

  it('preserves concurrent Agent edits and reuses one conflict copy for later autosaves', async () => {
    const { adapter, reopen } = await fixture(mode)
    const { document } = await populate(adapter)
    const second = await reopen()
    const conflicts: string[] = []
    const a = createConversationStorage(async () => adapter, id => conflicts.push(id))
    const b = createConversationStorage(async () => second, id => conflicts.push(id))
    const key = document.id
    const left: ReturnType<typeof chat> = JSON.parse((await a.read(key))!)
    const right: ReturnType<typeof chat> = JSON.parse((await b.read(key))!)
    left.sessions[0]!.draft.text = 'left'
    right.sessions[0]!.draft.text = 'right'
    await a.write(key, JSON.stringify(left))
    await b.write(key, JSON.stringify(right))
    right.sessions[0]!.draft.text = 'right again'
    await b.write(key, JSON.stringify(right))
    left.sessions[0]!.pending = []
    await a.write(key, JSON.stringify(left))
    const data = await adapter.records.get<ReturnType<typeof chat>>('conversations', key)
    expect(data!.sessions.map(item => item.draft.text)).toEqual(['right again', 'left'])
    expect(data!.sessions.map(item => item.pending.length)).toEqual([1, 0])
    expect(data!.sessions[0]!.draft.attachments).toEqual(right.sessions[0]!.draft.attachments)
    expect(conflicts).toEqual([key])
  })

  it('merges independent additions without resurrecting deleted sessions', async () => {
    const { adapter } = await fixture(mode)
    const { document } = await populate(adapter)
    const conflicts: string[] = []
    const open = () => createConversationStorage(async () => adapter, id => conflicts.push(id))
    const a = open()
    const b = open()
    const key = document.id
    const left: ReturnType<typeof chat> = JSON.parse((await a.read(key))!)
    const right: ReturnType<typeof chat> = JSON.parse((await b.read(key))!)
    left.sessions[0]!.id = left.activeId = 'left'
    right.sessions.unshift({ ...right.sessions[0]!, id: 'right' })
    right.activeId = 'right'
    await Promise.all([a.write(key, JSON.stringify(left)), b.write(key, JSON.stringify(right))])
    const data = await adapter.records.get<ReturnType<typeof chat>>('conversations', key)
    expect(data!.sessions.map(item => item.id).sort()).toEqual(['left', 'right'])
    expect(conflicts).toEqual([])
  })

  it('rolls back a committed write on readback failure, including new projects and resources', async () => {
    const { adapter: target } = await fixture(mode)
    const { adapter: source } = await fixture('local')
    await populate(source)
    await target.records.write('preferences', [{ key: 'appearance', value: { theme: 'dark' } }, { key: 'other', value: 'untouched' }])
    const snapshot = await source.exportArchive()
    const plan = await prepareWorkspaceTransfer(snapshot, target)
    const read = target.exportArchive.bind(target)
    let fail = true
    target.exportArchive = async () => {
      if (fail) {
        fail = false
        throw new Error('Lost connection after commit')
      }
      return read()
    }
    await expect(executeWorkspaceTransfer(plan, target, { source, replaceConflicts: true })).rejects.toMatchObject({ state: 'restored' })
    expect((await read()).checksum).toBe(plan.target.checksum)
    expect((await source.exportArchive()).checksum).toBe(snapshot.checksum)
  })

  it('can reconcile a lost acknowledgement without another write', async () => {
    const { adapter: target } = await fixture(mode)
    const { adapter: source } = await fixture('local')
    await populate(source)
    const plan = await prepareWorkspaceTransfer(await source.exportArchive(), target)
    const commit = target.importArchive.bind(target)
    target.importArchive = async (archive, options) => {
      await commit(archive, options)
      throw new Error('Reply lost')
    }
    const error = await executeWorkspaceTransfer(plan, target, { source }).catch(error => error)
    expect(error).toMatchObject({ state: 'unknown', receipt: plan.expected })
    expect(await verifyWorkspaceTransfer(plan, target, error.receipt)).toBe('verified')
    target.importArchive = commit
    await restoreWorkspaceTarget(plan, target, error.receipt)
    expect((await target.exportArchive()).checksum).toBe(plan.target.checksum)
  })

  it('keeps a newer source draft and restores the target when another tab saves during transfer', async () => {
    const { adapter: target } = await fixture(mode)
    const { adapter: source } = await fixture('local')
    await populate(source)
    const plan = await prepareWorkspaceTransfer(await source.exportArchive(), target)
    const read = target.exportArchive.bind(target)
    target.exportArchive = async () => {
      await source.records.write('preferences', [{ key: 'latest', value: 'saved during transfer' }])
      return read()
    }
    await expect(executeWorkspaceTransfer(plan, target, { source })).rejects.toMatchObject({ state: 'restored' })
    expect((await read()).checksum).toBe(plan.target.checksum)
    expect(await source.records.get('preferences', 'latest')).toBe('saved during transfer')
  })

  it('can verify or explicitly restore after a longer outage and refuses to erase concurrent edits', async () => {
    const { adapter: target } = await fixture(mode)
    const { adapter: source } = await fixture('local')
    await populate(source)
    await target.records.write('preferences', [{ key: 'appearance', value: 'dark' }])
    const plan = await prepareWorkspaceTransfer(await source.exportArchive(), target)
    const read = target.exportArchive.bind(target)
    const write = target.importArchive.bind(target)
    target.exportArchive = async () => {
      throw new Error('offline')
    }
    target.importArchive = async (archive, options) => {
      if (options.rollback)
        throw new Error('offline')
      return write(archive, options)
    }
    const error = await executeWorkspaceTransfer(plan, target, { replaceConflicts: true }).catch(error => error)
    expect(error).toBeInstanceOf(WorkspaceTransferError)
    expect(error.state).toBe('unverified')
    target.importArchive = write
    target.exportArchive = read
    expect(await verifyWorkspaceTransfer(plan, target, error.receipt)).toBe('verified')
    await restoreWorkspaceTarget(plan, target, error.receipt)
    expect((await read()).checksum).toBe(plan.target.checksum)

    target.exportArchive = async () => {
      await target.records.write('preferences', [{ key: 'other-tab', value: 'new' }])
      return read()
    }
    const changed = await executeWorkspaceTransfer(plan, target, { replaceConflicts: true }).catch(error => error)
    target.exportArchive = read
    expect(changed.state).toBe('unverified')
    await expect(restoreWorkspaceTarget(plan, target, changed.receipt)).rejects.toMatchObject({ code: 'STORAGE_CONFLICT' })
    expect(await target.records.get('preferences', 'other-tab')).toEqual('new')
  })

  it('reassembles independently verified backup parts and counts the import envelope', async () => {
    const { adapter } = await fixture(mode)
    const { adapter: copy } = await fixture(mode)
    await populate(adapter)
    const original = await adapter.exportArchive()
    const bytes = workspaceImportBytes(original)
    const limits = { bytes, records: original.records.length }
    expect(await createWorkspaceBackupParts(original, limits)).toEqual([original])
    expect(bytes).toBeGreaterThan(new TextEncoder().encode(JSON.stringify(original)).length)
    const parts = await createWorkspaceBackupParts(original, { ...limits, bytes: bytes - 1 })
    expect(parts.length).toBeGreaterThan(1)
    for (const part of parts) {
      await validateWorkspaceArchive(part)
      expect(workspaceImportBytes(part)).toBeLessThan(bytes)
      await executeWorkspaceTransfer(await prepareWorkspaceTransfer(part, copy), copy)
    }
    expect((await copy.exportArchive()).checksum).toBe(original.checksum)
    expect(await createWorkspaceBackupParts(original, { ...limits, records: limits.records - 1 })).toHaveLength(2)
    await expect(createWorkspaceBackupParts(original, { ...limits, records: 1 })).rejects.toMatchObject({ code: 'STORAGE_TOO_LARGE' })
  })

  it('rejects invalid bulk data atomically and keeps credential fields out of preferences', async () => {
    const { adapter } = await fixture(mode)
    await expect(adapter.records.write('preferences', [
      { key: 'theme', value: 'dark' },
      { key: 'model', value: { apiKey: 'test fixture' } },
    ])).rejects.toMatchObject({ code: 'STORAGE_INVALID' })
    expect(await adapter.records.list('preferences')).toEqual({ records: [] })
    await adapter.records.write('preferences', [{ key: 'a', value: 1 }, { key: 'b', value: 2 }])
    expect(await adapter.records.list('preferences', { limit: 1 })).toEqual({ records: [{ key: 'a', value: 1 }], next: 'a' })
    expect(await adapter.records.list('preferences', { after: 'a', limit: 1 })).toEqual({ records: [{ key: 'b', value: 2 }] })
  })
})

it('verifies both migration directions and preserves both sides on a conflict or corrupt backup', async () => {
  const { adapter: local } = await fixture('local')
  const { adapter: database } = await fixture('database')
  const { document, bytes, contentHash, template } = await populate(local)
  const original = await local.exportArchive()
  const outbound = await prepareWorkspaceTransfer(original, database)
  await executeWorkspaceTransfer(outbound, database, { source: local })
  expect((await database.exportArchive()).checksum).toBe(original.checksum)
  expect((await local.exportArchive()).checksum).toBe(original.checksum)

  const edited = updateTitle(document, 'Edited in SQLite')
  await database.projects.commit({ id: document.id, commandId: 'db-edit', expectedRepositoryRevision: 0, document: edited, metadata: { source: 'manual' } })
  await database.records.write('conversations', [{ key: document.id, value: chat('SQLite edit reviewed') }])
  const changed = await database.exportArchive()
  const inbound = await prepareWorkspaceTransfer(changed, local)
  expect(inbound.conflicts).toBe(2)
  const corrupt = structuredClone(changed)
  corrupt.records.find(record => record.binary)!.binary = 'YWFhYQ=='
  await expect(local.importArchive(corrupt, { expectedTarget: original.checksum, replaceConflicts: true })).rejects.toMatchObject({ code: 'STORAGE_CORRUPT' })
  await expect(executeWorkspaceTransfer(inbound, local, { source: database })).rejects.toMatchObject({ code: 'STORAGE_CONFLICT' })
  expect((await local.exportArchive()).checksum).toBe(original.checksum)
  expect((await database.exportArchive()).checksum).toBe(changed.checksum)

  await executeWorkspaceTransfer(inbound, local, { source: database, replaceConflicts: true })
  expect((await local.exportArchive()).checksum).toBe(changed.checksum)
  expect((await local.projects.get(document.id))?.document).toEqual(edited)
  expect(await local.projects.readEmbedded({ projectId: document.id, resourceId: 'cover', contentHash })).toEqual(bytes)
  expect(await local.records.get('templates', template.manifest.id)).toHaveProperty('surface', template.surface)
  expect(await local.records.get('conversations', document.id)).toEqual(chat('SQLite edit reviewed'))
})

it('remembers the initial workspace across reloads without forcing database mode for other URLs', async () => {
  const { service, stop } = await backend()
  const entries = new Map<string, string>()
  const location = new URL('http://localhost:16474')
  location.searchParams.set('workspace', service.url)
  vi.stubGlobal('window', {
    location,
    localStorage: {
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => entries.set(key, value),
    },
  })
  vi.stubGlobal('document', { querySelector: () => null })
  cleanups.push(() => {
    vi.unstubAllGlobals()
  })

  const access = createWorkspaceAccess()
  const first = await access.ensureStorage()
  cleanups.push(() => first.close())
  expect(getStorageConfiguration()).toEqual({ mode: 'database', endpoint: service.url, workspaceId: first.workspaceId })
  expect(access.configuration.value.workspaceId).toBe(first.workspaceId)
  await stop()
  await backend(Number(new URL(service.url).port))
  const reopened = createWorkspaceAccess()
  await expect(reopened.ensureStorage()).rejects.toMatchObject({ code: 'STORAGE_CONFLICT' })
  expect(reopened.adapter.value).toBeUndefined()
  location.search = ''
  expect(getStorageConfiguration().mode).toBe('local')
})

it('does not write to a different workspace that takes over the same service address', async () => {
  const { service, stop } = await backend()
  const { adapter } = await fixture('database', service.url)
  const document = createStudioProject({ id: 'first', name: 'Original', preset: 'studio' })
  await stop()
  const { service: replacement } = await backend(Number(new URL(service.url).port))
  const { adapter: current } = await fixture('database', replacement.url)
  const before = await current.exportArchive()
  await expect(adapter.projects.create({ document, embeddedContents: [] })).rejects.toMatchObject({ code: 'STORAGE_CONFLICT' })
  await expect(adapter.records.write('preferences', [{ key: 'appearance', value: { theme: 'dark' } }])).rejects.toMatchObject({ code: 'STORAGE_CONFLICT' })
  await expect(adapter.exportArchive()).rejects.toMatchObject({ code: 'STORAGE_CONFLICT' })
  expect((await current.exportArchive()).checksum).toBe(before.checksum)
})

it('reports a database outage and keeps the local store available without changing it', async () => {
  const { service, stop } = await backend()
  const database = await DatabaseStorageAdapter.open(service.url)
  cleanups.push(() => database.close())
  const { adapter: local } = await fixture('local')
  const snapshot = await local.exportArchive()
  await stop()
  await expect(database.check()).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' })
  await expect(DatabaseStorageAdapter.open(service.url)).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' })
  expect((await local.exportArchive()).checksum).toBe(snapshot.checksum)
})

it('rolls back a database transfer when the resource directory cannot be written', async () => {
  const { directory, service } = await backend()
  const { adapter: database } = await fixture('database', service.url)
  const { adapter: local } = await fixture('local')
  await populate(local)
  await database.records.write('preferences', [{ key: 'target-only', value: 'Keep this preference' }])
  const source = await local.exportArchive()
  const target = await database.exportArchive()
  const plan = await prepareWorkspaceTransfer(source, database)

  const resourceDirectory = join(directory, '.configform', 'resources')
  await rename(resourceDirectory, `${resourceDirectory}-unavailable`)
  await expect(executeWorkspaceTransfer(plan, database, { source: local })).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' })
  expect((await database.exportArchive()).checksum).toBe(target.checksum)
  expect((await local.exportArchive()).checksum).toBe(source.checksum)
})
