// @vitest-environment node
import type { StorageAdapter, WorkspaceStorageMode } from '../src/storage'
import { mkdtemp, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { countWorkspaceArchive, sha256ContentHash } from '@moluoxixi/config-form-model'
import { createStudioNode, createStudioProject } from '@moluoxixi/config-form-studio'
import { afterEach, describe, expect, it } from 'vitest'
import { startLocalWorkspace } from '../../local/src/services/server'
import { copyTemplate, createBlankTemplate } from '../src/project'
import { DatabaseStorageAdapter, executeWorkspaceTransfer, LocalStorageAdapter, prepareWorkspaceTransfer } from '../src/storage'
import 'fake-indexeddb/auto'

const cleanups: Array<() => void | Promise<void>> = []
afterEach(async () => {
  while (cleanups.length)
    await cleanups.pop()!()
})

async function backend() {
  const directory = await mkdtemp(join(tmpdir(), 'configform-storage-contract-'))
  cleanups.push(() => rm(directory, { recursive: true, force: true }))
  const service = await startLocalWorkspace({ directory, port: 0 })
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
