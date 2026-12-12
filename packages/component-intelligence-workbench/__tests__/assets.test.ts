import type { ExampleAsset, ExampleDraft, TransferInput } from '../src/shared'
import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import { ExampleAssets } from '../src/assets'
import { canonical, libraryHash, SqliteAssets } from '../src/assets/services/storage'
import * as validation from '../src/assets/services/validation'
import { sha256 } from '../src/local'
import { Projects } from '../src/server/services/projects'
import { ASSET_FORMAT, FILE_LIMIT, TRANSFER_LIMIT, transferInput } from '../src/shared'

const project = randomUUID()
const projects = new Set([project])
const draft: ExampleDraft = {
  name: 'Card',
  description: '',
  files: [{ path: 'Card.vue', encoding: 'utf8', content: '<template>Example</template>' }],
  componentIds: ['card'],
  dependencies: [],
  tags: [],
  category: '',
  favorite: false,
}
function input(...assets: ExampleAsset[]): TransferInput {
  return {
    format: 'json',
    filename: 'batch.json',
    content: Buffer.from(JSON.stringify({ formatVersion: ASSET_FORMAT, assets })).toString('base64'),
  }
}
const open = (directory: string) => new ExampleAssets(directory, join(directory, 'files'), () => undefined)
const last = (asset: ExampleAsset) => asset.versions.at(-1)!.id
function copy(asset: ExampleAsset, description: string, id: string = randomUUID()): ExampleAsset {
  return { ...asset, id, versions: asset.versions.map(version => ({
    ...version,
    draft: { ...version.draft, name: 'ＣＡＲＤ', description },
  })) }
}

function workspace(check: (library: ExampleAssets, directory: string) => void) {
  const directory = mkdtempSync(join(tmpdir(), 'ciw-asset-test-'))
  const library = open(directory)
  try {
    check(library, directory)
  }
  finally {
    library.close()
    rmSync(directory, { recursive: true, force: true })
  }
}

describe('example import matching', () => {
  it('blocks multiple writes to one target and preserves every version when saving as separate examples', () => {
    workspace((library) => {
      const first = library.save(project, draft).asset
      const prior = library.save(project, draft, { id: first.id, expected: last(first) }).asset
      const incoming = [copy(prior, 'one'), copy(prior, 'two')]
      const source = input(...incoming)
      const plan = library.preview(project, source)
      expect(plan.conflicts).toBe(2)
      expect(plan.items.map(item => item.ambiguity)).toEqual(['shared-target', 'shared-target'])
      for (const strategy of ['overwrite', 'version'] as const)
        expect(() => library.import(project, source, plan.fingerprint, strategy)).toThrow(/另存.*逐项/)
      expect(library.import(project, source, plan.fingerprint, 'skip')).toEqual({ added: 0, versioned: 0, overwritten: 0, skipped: 2 })
      expect(library.get(project, prior.id).asset).toEqual(prior)
      expect(library.import(project, source, plan.fingerprint, 'new').added).toBe(2)
      const all = library.list(project)
      expect(all).toHaveLength(3)
      for (const asset of incoming) {
        const imported = all.find(item => item.importedFrom?.originalId === asset.id)!
        expect(library.get(project, imported.id).asset.versions).toEqual(asset.versions)
      }
      expect(library.componentCounts(project).get('card')).toBe(3)
    })
  })

  it('prefers an exact UUID among same-name targets, and refuses ambiguous fallback or mixed writes', () => {
    workspace((library) => {
      const first = library.save(project, draft).asset
      const mixed = input(copy(first, 'by name'), copy(first, 'by id', first.id))
      const collision = library.preview(project, mixed)
      expect(collision.items.every(item => item.ambiguity === 'shared-target')).toBe(true)
      expect(() => library.import(project, mixed, collision.fingerprint, 'overwrite')).toThrow(/一一匹配/)
      const second = library.save(project, draft).asset
      const unknown = input(copy(first, 'unknown'))
      const plan = library.preview(project, unknown)
      expect(plan).toMatchObject({ conflicts: 1, items: [{ ambiguity: 'multiple-targets' }] })
      expect(() => library.import(project, unknown, plan.fingerprint, 'overwrite')).toThrow(/一一匹配/)
      const exact = input(copy(second, 'exact', second.id))
      const matched = library.preview(project, exact)
      expect(matched.items[0].ambiguity).toBeUndefined()
      expect(library.import(project, exact, matched.fingerprint, 'overwrite').overwritten).toBe(1)
      expect(library.get(project, first.id).asset).toEqual(first)
      expect(library.get(project, second.id).asset.versions[0].draft.description).toBe('exact')
    })
  })
})

it('counts the entire project but assesses only the five most recent examples in stable order', () => {
  workspace((library) => {
    vi.useFakeTimers()
    const assess = vi.spyOn(validation, 'assess')
    try {
      const generation = { basis: null, prompt: 'Generate', model: null }
      library.save(project, { ...draft, name: 'Z' }, { generation })
      const firstD = library.save(project, { ...draft, name: 'D' }).asset
      for (const name of ['C', 'B', 'A', 'D'])
        library.save(project, { ...draft, name })
      vi.setSystemTime(Date.now() + 1000)
      library.save(project, { ...draft, name: 'Y' })
      library.save(randomUUID(), draft, { generation })
      assess.mockClear()
      const result = library.overview(project, undefined)
      expect(assess).toHaveBeenCalledTimes(5)
      expect(result).toMatchObject({ assetCount: 7, aiAssetCount: 1 })
      expect(result.recentAssets.map(item => item.name)).toEqual(['Y', 'A', 'B', 'C', 'D'])
      expect(result.recentAssets.at(-1)?.id).toBe(firstD.id)
      expect(result.recentAssets).toEqual(library.list(project).slice(0, 5))
    }
    finally {
      assess.mockRestore()
      vi.useRealTimers()
    }
  })
})

it('previews a usage line and keeps supporting files and scripts searchable', () => {
  workspace((library) => {
    const usage = '<Card :title="label" />'
    const files: ExampleDraft['files'] = [
      { path: 'labels.ts', encoding: 'utf8', content: 'export const label = "Review title"' },
      { path: 'Example.vue', encoding: 'utf8', content: `<script setup lang="ts">import { label } from './labels'</script>\n<template>\n  ${usage}\n</template>` },
    ]
    const saved = library.save(project, { ...draft, files }).asset
    expect(library.list(project)[0].preview).toBe(usage)
    expect(library.search(project, new URLSearchParams({ q: 'Card Review import' })).items[0].id).toBe(saved.id)
    expect(library.get(project, saved.id).asset.versions[0].draft.files).toEqual(files)
    library.save(project, draft, { id: saved.id, expected: last(saved) })
    expect(library.search(project, new URLSearchParams({ q: 'Review' })).items).toEqual([])
    expect(library.search(project, new URLSearchParams({ q: 'Example' })).items[0].id).toBe(saved.id)
  })
})

it('filters the whole library but only prepares summaries for the requested page', () => {
  workspace((library) => {
    for (const name of ['B', 'A', 'C'])
      library.save(project, { ...draft, name, tags: ['demo'], category: 'Basic' })
    library.save(project, { ...draft, tags: ['other'], category: 'Advanced' })
    library.save(randomUUID(), { ...draft, tags: ['demo', 'unrelated'] })

    const assess = vi.spyOn(validation, 'assess')
    try {
      const query = new URLSearchParams({ tag: 'demo', sort: 'name', offset: '1', limit: '1' })
      expect(library.search(project, query)).toMatchObject({
        total: 3,
        limit: 1,
        offset: 1,
        items: [{ name: 'B' }],
        tags: ['demo', 'other'],
        categories: ['Advanced', 'Basic'],
      })
      expect(assess).toHaveBeenCalledTimes(1)
      query.set('offset', '3')
      expect(library.search(project, query)).toMatchObject({ total: 3, items: [] })
      expect(assess).toHaveBeenCalledTimes(1)
    }
    finally {
      assess.mockRestore()
    }
  })
})

describe('incremental SQLite asset changes', () => {
  it('writes only the affected row, adjusts latest-version counts and retains v1 migration digests', () => {
    workspace((library, directory) => {
      const read = vi.spyOn(SqliteAssets.prototype, 'read')
      try {
        const first = library.save(project, draft).asset
        const other = library.save(project, draft).asset
        library.save(randomUUID(), draft)
        const second = library.save(project, { ...draft, componentIds: ['form'] }, { id: first.id, expected: last(first) }).asset
        expect(library.componentCounts(project)).toEqual(new Map([['card', 1], ['form', 1]]))
        expect(() => library.save(project, draft, { id: first.id, expected: last(first) })).toThrow(/其他页面修改/)
        const restored = library.restore(project, first.id, last(first), last(second)).asset
        library.validate(project, first.id, last(restored))
        library.delete(project, other.id, last(other))
        expect(library.componentCounts(project)).toEqual(new Map([['card', 1]]))
        expect(read).not.toHaveBeenCalled()
        const current = JSON.parse(library.backup().data.toString())
        expect(libraryHash(current)).toBe(sha256(JSON.stringify(canonical(current))))
        library.switch('files')
        expect(read).toHaveBeenCalled()
        library.switch('sqlite', join(directory, 'alternate'))
        expect(library.fileDirectories().sort()).toEqual([join(directory, 'alternate'), join(directory, 'files')])
        expect(JSON.parse(library.backup().data.toString())).toEqual(current)
        expect(library.componentCounts(project)).toEqual(new Map([['card', 1]]))
      }
      finally {
        read.mockRestore()
      }
    })
  })

  it('detects writes by another connection even when they affect a different example', () => {
    workspace((library, directory) => {
      const first = library.save(project, draft).asset
      const second = open(directory)
      try {
        second.save(project, { ...draft, name: 'Another' })
        expect(() => library.save(project, draft, { id: first.id, expected: last(first) })).toThrow(/发生变化/)
        expect(() => library.delete(project, first.id, last(first))).toThrow(/发生变化/)
        expect(library.get(project, first.id).asset).toEqual(first)
        expect(second.list(project)).toHaveLength(2)
      }
      finally {
        second.close()
      }
    })
  })

  it('rolls back unexpected side effects before changing the in-memory view', () => {
    workspace((library, directory) => {
      const first = library.save(project, draft).asset
      const second = library.save(project, draft).asset
      const db = new DatabaseSync(library.storage().sqlitePath)
      try {
        db.exec('CREATE TRIGGER invalid_update AFTER UPDATE ON example_assets BEGIN DELETE FROM example_assets WHERE id != NEW.id; END')
        const writer = open(directory)
        try {
          expect(() => writer.save(project, { ...draft, componentIds: [] }, { id: first.id, expected: last(first) })).toThrow(/完整性校验失败/)
          expect(writer.componentCounts(project).get('card')).toBe(2)
          expect(writer.get(project, first.id).asset).toEqual(first)
          const all = db.prepare('SELECT document FROM example_assets').all().map(row => JSON.parse(String(row.document)))
          expect(all).toEqual(expect.arrayContaining([first, second]))
        }
        finally {
          writer.close()
        }
      }
      finally {
        db.close()
      }
    })
  })
})

describe('complete local backups', () => {
  it('checks all backup project IDs against registration without opening project indices', () => {
    workspace((library, directory) => {
      const registry = new Projects(directory, directory)
      const registered = registry.upsert({ directory: '.' })
      const info = vi.spyOn(registry, 'info')
      const known = library.save(registered.id, draft).asset
      const unknown = library.save(project, draft).asset
      expect(library.restoreBackup(input(known), registry.registeredIds(), '', false).incoming).toBe(1)
      expect(() => library.restoreBackup(input(known, unknown), registry.registeredIds(), '', false)).toThrow(/未登记/)
      expect(info).not.toHaveBeenCalled()
    })
  })

  it('restores one example with over 32 MiB of history and migrates both stores without changing versions', () => {
    workspace((library, directory) => {
      const large: ExampleDraft = {
        ...draft,
        files: Array.from({ length: 6 }, (_, index) => ({ path: `data/${index}.txt`, encoding: 'utf8' as const, content: String(index).repeat(FILE_LIMIT) })),
      }
      const first = library.save(project, large).asset
      const second = library.save(project, { ...large, description: 'revision' }, { id: first.id, expected: last(first) }).asset
      const third = library.restore(project, first.id, last(first), last(second)).asset
      const digest = sha256(JSON.stringify(third))
      expect(() => library.backup()).toThrow(/32 MiB.*本机备份/)
      expect(() => library.export(project, 'zip')).toThrow(/32 MiB/)
      expect(library.export(project, 'source').filename).toBe('component-intelligence-source.zip')
      expect(library.localBackups(directory)).toEqual([])
      const backup = library.backupLocal(directory)
      expect(library.localBackups(directory)).toEqual([backup])
      library.delete(project, first.id, last(third))
      const preview = library.restoreLocal(directory, backup.id, projects, '', false)
      expect(preview).toMatchObject({ incoming: 1, added: 1, total: 1 })
      expect(library.storage().count).toBe(0)
      library.restoreLocal(directory, backup.id, projects, preview.fingerprint, true)
      for (const mode of ['files', 'sqlite'] as const) {
        library.switch(mode)
        const restored = library.get(project, first.id).asset
        expect(sha256(JSON.stringify(restored))).toBe(digest)
        expect(restored.versions[2].restoredFrom).toBe(last(first))
      }
    })
  }, 30_000)

  it('binds restore confirmation to both the current library and the selected backup', () => {
    workspace((library, directory) => {
      const first = library.save(project, draft).asset
      const initial = library.backupLocal(directory)
      const sameContents = library.backupLocal(directory)
      const second = library.save(project, { ...draft, name: 'Second' }).asset
      const full = library.backupLocal(directory)
      library.delete(project, first.id, last(first))
      library.delete(project, second.id, last(second))
      expect(() => library.restoreLocal(directory, initial.id, new Set(), '', false)).toThrow(/未登记/)
      const local = library.restoreLocal(directory, initial.id, projects, '', false)
      expect(() => library.restoreLocal(directory, sameContents.id, projects, local.fingerprint, true)).toThrow(/重新预检/)
      expect(() => library.restoreLocal(directory, full.id, projects, local.fingerprint, true)).toThrow(/重新预检/)
      const upload = library.restoreBackup(input(first), projects, '', false)
      expect(() => library.restoreBackup(input(second), projects, upload.fingerprint, true)).toThrow(/重新预检/)
      expect(library.storage().count).toBe(0)
      library.save(project, { ...draft, name: 'New' })
      expect(() => library.restoreLocal(directory, initial.id, projects, local.fingerprint, true)).toThrow(/重新预检/)
      expect(library.storage().count).toBe(1)
    })
  })

  it('rejects linked backup directories, linked source files, traversal and altered metadata', () => {
    workspace((library, directory) => {
      const asset = library.save(project, draft).asset
      const backup = library.backupLocal(directory)
      const linked = randomUUID()
      symlinkSync(backup.path, join(directory, '.component-intelligence-backups', linked), 'dir')
      expect(library.localBackups(directory)).toEqual([backup])
      const restore = (id: string) => library.restoreLocal(directory, id, projects, '', false)
      expect(() => restore(linked)).toThrow(/符号链接/)
      expect(() => restore('../outside')).toThrow()
      const folder = join(backup.path, 'objects', asset.id)
      const source = join(folder, readdirSync(folder)[0], 'Card.vue')
      const external = join(directory, 'other.vue')
      renameSync(source, external)
      symlinkSync(external, source)
      expect(() => restore(backup.id)).toThrow(/符号链接/)
      const clean = library.backupLocal(directory)
      const metadata = join(clean.path, 'library.json')
      const original = readFileSync(metadata, 'utf8')
      writeFileSync(metadata, original.replace('Card.vue', '../other.vue'))
      expect(() => restore(clean.id)).toThrow(/安全的相对路径/)
      writeFileSync(metadata, original.replace('"description": ""', '"description": "changed"'))
      expect(() => restore(clean.id)).toThrow(/备份摘要不一致/)
      const root = join(directory, '.component-intelligence-backups')
      const moved = join(directory, 'moved')
      renameSync(root, moved)
      symlinkSync(moved, root, 'dir')
      expect(() => library.localBackups(directory)).toThrow(/符号链接/)
      expect(() => restore(clean.id)).toThrow(/符号链接/)
      expect(library.get(project, asset.id).asset).toEqual(asset)
    })
  })

  it('validates canonical Base64 near the transfer boundary without overflowing the stack', () => {
    const check = (content: string) => transferInput.safeParse({ format: 'json', filename: 'large.json', content }).success
    const prefix = 'A'.repeat(Math.floor(TRANSFER_LIMIT / 3) * 4)
    expect(check(`${prefix}AAA=`)).toBe(true)
    expect(check(`${prefix}AAAA`)).toBe(false)
    for (const invalid of ['AB==', 'AAB=', 'A!AA', 'abc', '===='])
      expect(check(invalid)).toBe(false)
    workspace((library) => {
      const files = Array.from({ length: 17 }, (_, i) => ({ path: `${i}.txt`, encoding: 'utf8' as const, content: 'a'.repeat(FILE_LIMIT) }))
      expect(() => library.preview(project, { format: 'source', filename: 'big', files })).toThrow(/32 MiB/)
    })
  })
})
