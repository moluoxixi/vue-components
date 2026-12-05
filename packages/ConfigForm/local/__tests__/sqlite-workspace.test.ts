import { Buffer } from 'node:buffer'
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sha256ContentHash } from '@moluoxixi/config-form-model'
import { createStudioProject } from '@moluoxixi/config-form-studio'
import { mapRepositoryArguments } from '@moluoxixi/config-form-studio/client'
import { describe, expect, it } from 'vitest'
import { openSqliteWorkspace } from '../src/services/sqlite-workspace'
import { cleanup, temporaryWorkspace } from './helpers'

async function open(root: string) {
  const storage = await openSqliteWorkspace(root)
  cleanup(async () => storage.store.close())
  return storage
}

describe('workspace SQLite storage', () => {
  it('preserves revisions, labels, receipts and external binary files across restarts', async () => {
    const root = await temporaryWorkspace()
    const first = await open(root)
    const document = createStudioProject({ id: 'account', name: 'Account', preset: 'element-plus' })
    const bytes = Buffer.from('embedded asset')
    const contentHash = await sha256ContentHash(bytes)
    document.resources.logo = { id: 'logo', name: 'Logo', kind: 'embedded', fileName: 'logo.txt', mediaType: 'text/plain', contentHash, byteLength: bytes.length }
    const created = await first.projects.create({ document, embeddedContents: [{ resourceId: 'logo', contentHash, bytes }] })
    const commit = { id: document.id, commandId: 'rename', expectedRepositoryRevision: 0, document: { ...document, name: 'Renamed' }, metadata: { source: 'manual' as const } }
    const saved = await first.projects.commit(commit)
    await first.projects.setVersionLabel({ projectId: document.id, revision: 1, label: 'Ready', expectedRepositoryRevision: 1 })
    const versions = await first.projects.listVersions(document.id)
    first.store.close()
    const reopened = await open(root)
    expect(await reopened.projects.get(document.id)).toEqual(saved.project)
    expect(await reopened.projects.getVersion(document.id, 0)).toEqual(created)
    expect(await reopened.projects.listVersions(document.id)).toEqual(versions)
    expect(await reopened.projects.readEmbedded({ projectId: document.id, resourceId: 'logo', contentHash })).toEqual(Uint8Array.from(bytes))
    expect(await reopened.projects.commit(commit)).toEqual({ ...saved, replayed: true })
    expect(await readdir(join(root, '.configform', 'resources'))).toEqual([contentHash.slice(7)])
  })

  it('serializes competing publications and retains the prior snapshot if a binary write fails', async () => {
    const root = await temporaryWorkspace()
    const first = await open(root)
    const second = await open(root)
    const document = createStudioProject({ id: 'shared', name: 'Shared', preset: 'antd-vue' })
    await first.projects.create({ document, embeddedContents: [] })
    const edit = (commandId: string) => ({ id: document.id, commandId, expectedRepositoryRevision: 0, document: { ...document, name: commandId }, metadata: { source: 'manual' as const } })
    const results = await Promise.allSettled([first.projects.commit(edit('a')), second.projects.commit(edit('b'))])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.find(result => result.status === 'rejected')).toMatchObject({ reason: { code: 'PROJECT_REVISION_CONFLICT' } })
    const stored = (await first.projects.get(document.id))!
    const directory = join(root, '.configform', 'resources')
    await rename(directory, `${directory}-preserved`)
    const bytes = Buffer.from('unpublished')
    const contentHash = await sha256ContentHash(bytes)
    const edited = structuredClone(stored.document)
    edited.resources.file = { id: 'file', name: 'File', kind: 'embedded', fileName: 'file.txt', mediaType: 'text/plain', contentHash, byteLength: bytes.length }
    await expect(first.projects.commit({
      id: document.id,
      commandId: 'disk failure',
      expectedRepositoryRevision: stored.repositoryRevision,
      document: edited,
      metadata: { source: 'manual' },
      embeddedWrites: [{ resourceId: 'file', contentHash, bytes }],
    })).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' })
    expect(await second.projects.get(document.id)).toEqual(stored)
    expect(await second.projects.listVersions(document.id)).toHaveLength(2)
  })

  it('adopts the current file workspace once, preserving the original and rolling back an invalid journal', async () => {
    const root = await temporaryWorkspace()
    const metadata = join(root, '.configform')
    await mkdir(metadata)
    const file = join(metadata, 'workspace.json')
    const document = createStudioProject({ id: 'original', name: 'Original', preset: 'studio' })
    const timestamp = '2026-01-02T03:04:05.000Z'
    const create = { method: 'create', timestamp, args: mapRepositoryArguments('create', [{ document, embeddedContents: [] }], 'encode') }
    await writeFile(file, JSON.stringify({ version: 1, entries: [create, { ...create, method: 'invalid' }] }))
    await expect(openSqliteWorkspace(root)).rejects.toMatchObject({ code: 'STORAGE_CORRUPT' })
    const original = JSON.stringify({ version: 1, entries: [create] })
    await writeFile(file, original)
    const storage = await open(root)
    expect(await storage.projects.get(document.id)).toMatchObject({ createdAt: timestamp })
    expect(await readFile(file, 'utf8')).toBe(original)
    await storage.projects.delete(document.id)
    storage.store.close()
    expect(await (await open(root)).projects.get(document.id)).toBeUndefined()
  })
})
