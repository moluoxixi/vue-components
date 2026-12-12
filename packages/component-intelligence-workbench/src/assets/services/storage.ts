import type { AssetLibrary, ExampleAsset, ExampleFile } from '../../shared/index.js'
import { Buffer } from 'node:buffer'
import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { atomicFile, existingDirectory, guardedPath, isMissing, sha256 } from '../../local/index.js'
import { ASSET_FORMAT, assetLibrary, exampleAsset, FILE_LIMIT } from '../../shared/index.js'

type Library = AssetLibrary
type Mutation = 'insert' | 'update' | 'delete'
export interface AssetStore {
  read: () => Library
  replace: (library: Library, expected: string) => void
  writeOne?: (asset: ExampleAsset, action: Mutation) => void
  close?: () => void
}
export const emptyLibrary = (): Library => ({ formatVersion: ASSET_FORMAT, assets: [] })
export const canonical = (library: Library): Library => ({ formatVersion: ASSET_FORMAT, assets: [...library.assets].sort((a, b) => a.id.localeCompare(b.id)) })
// Keep the v1 mirror digest byte-for-byte, without allocating one string for the entire library.
export function libraryHash(library: Library) {
  const hash = createHash('sha256').update(`{"formatVersion":${ASSET_FORMAT},"assets":[`)
  for (const [index, asset] of canonical(library).assets.entries()) {
    if (index)
      hash.update(',')
    hash.update(JSON.stringify(asset))
  }
  return hash.update(']}').digest('hex')
}
const changed = () => new Error('示例库在操作期间发生变化。请重新读取并重试。')
export function bytes(file: ExampleFile) {
  return Buffer.from(file.content, file.encoding)
}

export class SqliteAssets implements AssetStore {
  private readonly db: DatabaseSync
  private revision: number
  constructor(readonly path: string) {
    this.db = new DatabaseSync(path)
    try {
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000; CREATE TABLE IF NOT EXISTS example_assets (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, document TEXT NOT NULL); CREATE INDEX IF NOT EXISTS example_assets_project ON example_assets(project_id);')
      this.revision = this.dataVersion()
    }
    catch (error) {
      this.db.close()
      throw error
    }
  }

  private dataVersion() {
    return Number(this.db.prepare('PRAGMA data_version').get()!.data_version)
  }

  read() {
    const assets = this.db.prepare('SELECT id, project_id, document FROM example_assets ORDER BY id').all().map((row) => {
      const asset = JSON.parse(String(row.document))
      if (asset?.id !== row.id || asset?.projectId !== row.project_id)
        throw new Error('SQLite 示例标识与文档内容不一致。')
      return asset
    })
    return assetLibrary.parse({ formatVersion: ASSET_FORMAT, assets })
  }

  private transaction(write: (revision: number) => void) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      // Only other connections change data_version. Check it after taking the write lock.
      const revision = this.dataVersion()
      write(revision)
      this.db.exec('COMMIT')
      this.revision = revision
    }
    catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  writeOne(asset: ExampleAsset, action: Mutation) {
    const { id, projectId } = asset
    const document = action === 'delete' ? undefined : JSON.stringify(asset)
    this.transaction((revision) => {
      if (revision !== this.revision)
        throw changed()
      const changes = this.db.prepare('SELECT total_changes() AS count')
      const before = Number(changes.get()!.count)
      if (document === undefined)
        this.db.prepare('DELETE FROM example_assets WHERE id = ? AND project_id = ?').run(id, projectId)
      else if (action === 'update')
        this.db.prepare('UPDATE example_assets SET document = ? WHERE id = ? AND project_id = ?').run(document, id, projectId)
      else
        this.db.prepare('INSERT INTO example_assets (id, project_id, document) VALUES (?, ?, ?)').run(id, projectId, document)
      const stored = this.db.prepare('SELECT project_id, document FROM example_assets WHERE id = ?').get(id)
      // Count trigger side effects as well as checking the resulting document.
      if (Number(changes.get()!.count) !== before + 1 || stored?.project_id !== (action === 'delete' ? undefined : projectId) || stored?.document !== document)
        throw new Error('SQLite 单条示例写入后的完整性校验失败。')
    })
  }

  replace(library: Library, expected: string) {
    const next = canonical(assetLibrary.parse(library))
    this.transaction(() => {
      const current = this.read()
      if (libraryHash(current) !== expected)
        throw changed()
      const upsert = this.db.prepare('INSERT INTO example_assets (id, project_id, document) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET project_id = excluded.project_id, document = excluded.document')
      const remove = this.db.prepare('DELETE FROM example_assets WHERE id = ?')
      const before = new Map(current.assets.map(item => [item.id, JSON.stringify(item)]))
      for (const asset of next.assets) {
        const document = JSON.stringify(asset)
        if (before.get(asset.id) !== document)
          upsert.run(asset.id, asset.projectId, document)
        before.delete(asset.id)
      }
      for (const id of before.keys())
        remove.run(id)
      if (libraryHash(this.read()) !== libraryHash(next))
        throw new Error('SQLite 写入后的完整性校验失败。')
    })
  }

  close() { this.db.close() }
}

function diskMetadata(library: Library) {
  return { formatVersion: ASSET_FORMAT, assets: library.assets.map(asset => ({
    ...asset,
    versions: asset.versions.map(version => ({
      ...version,
      draft: { ...version.draft, files: version.draft.files.map(file => ({ path: file.path, encoding: file.encoding, hash: sha256(bytes(file)) })) },
    })),
  })) }
}
type FileInventory = ReturnType<typeof diskMetadata>
type FileVersion = FileInventory['assets'][number]['versions'][number]
function folder(id: string, version: FileVersion) {
  return `objects/${id}/${version.id}-${sha256(JSON.stringify(version.draft.files)).slice(0, 20)}`
}

export class FileAssets implements AssetStore {
  readonly path: string
  constructor(path: string) {
    mkdirSync(path, { recursive: true, mode: 0o700 })
    this.path = existingDirectory(path)
  }

  private metadata() {
    try {
      return JSON.parse(readFileSync(guardedPath(this.path, 'library.json', false), 'utf8')) as FileInventory
    }
    catch (error) {
      if (!isMissing(error))
        throw error
      return { formatVersion: ASSET_FORMAT, assets: [] }
    }
  }

  private readInventory(metadata: FileInventory) {
    if (!Array.isArray(metadata.assets) || metadata.formatVersion !== ASSET_FORMAT)
      throw new Error('文件示例库的元数据格式无效。')
    const assets = metadata.assets.map((asset) => {
      const shape = exampleAsset.parse({ ...asset, versions: asset.versions.map(version => ({ ...version, draft: { ...version.draft, files: version.draft.files.map(({ path, encoding }) => ({ path, encoding, content: '' })) } })) })
      return { ...shape, versions: shape.versions.map((version, index) => {
        const saved = asset.versions[index]
        const directory = folder(shape.id, saved)
        const files = version.draft.files.map((file, i) => {
          const path = guardedPath(this.path, `${directory}/${file.path}`, false)
          const stat = lstatSync(path)
          if (!stat.isFile() || stat.size > FILE_LIMIT)
            throw new Error(`无效的示例文件 ${file.path}。`)
          const data = readFileSync(path)
          if (sha256(data) !== saved.draft.files[i].hash)
            throw new Error(`示例文件 ${file.path} 与已保存版本的内容摘要不一致。`)
          return { ...file, content: data.toString(file.encoding) }
        })
        return { ...version, draft: { ...version.draft, files } }
      }) }
    })
    return assetLibrary.parse({ formatVersion: ASSET_FORMAT, assets })
  }

  read() { return this.readInventory(this.metadata()) }

  replace(library: Library, expected: string) {
    const next = canonical(assetLibrary.parse(library))
    const marker = guardedPath(this.path, '.write-lock', false)
    mkdirSync(marker, { mode: 0o700 })
    const pending: string[] = []
    const created: string[] = []
    let published = false
    try {
      const before = this.metadata()
      if (libraryHash(this.readInventory(before)) !== expected)
        throw changed()
      const metadata = diskMetadata(next)
      const prior = new Set(before.assets.flatMap(asset => asset.versions.map(version => folder(asset.id, version))))
      const paths = new Set<string>()
      for (const [assetIndex, asset] of metadata.assets.entries()) {
        for (const [index, version] of asset.versions.entries()) {
          const key = folder(asset.id, version)
          paths.add(key)
          if (prior.has(key))
            continue
          const destination = guardedPath(this.path, key)
          try {
            if (lstatSync(destination).isDirectory())
              continue
          }
          catch (error) {
            if (!isMissing(error))
              throw error
          }
          const temp = resolve(this.path, `.pending-${randomUUID()}`)
          mkdirSync(temp, { mode: 0o700 })
          pending.push(temp)
          for (const file of next.assets[assetIndex].versions[index].draft.files) {
            const output = guardedPath(temp, file.path, false)
            mkdirSync(resolve(output, '..'), { mode: 0o700, recursive: true })
            writeFileSync(output, bytes(file), { flag: 'wx', mode: 0o600 })
          }
          mkdirSync(resolve(destination, '..'), { mode: 0o700, recursive: true })
          renameSync(temp, destination)
          created.push(destination)
        }
      }
      if (libraryHash(this.readInventory(metadata)) !== libraryHash(next))
        throw new Error('文件库写入后的完整性校验失败。')
      atomicFile(guardedPath(this.path, 'library.json', false), `${JSON.stringify(metadata, null, 2)}\n`)
      published = true
      for (const key of prior) {
        if (!paths.has(key))
          rmSync(guardedPath(this.path, key), { recursive: true, force: true })
      }
    }
    finally {
      for (const path of [...pending, ...published ? [] : created])
        rmSync(path, { recursive: true, force: true })
      rmSync(marker, { force: true, recursive: true })
    }
  }
}

export function mergeLibraries(active: Library, other: Library) {
  const map = new Map<string, ExampleAsset>(active.assets.map(item => [item.id, item]))
  for (const asset of other.assets) {
    const prior = map.get(asset.id)
    if (prior && JSON.stringify(prior) !== JSON.stringify(asset))
      throw new Error(`目标保留了不同的示例 ${asset.versions.at(-1)!.draft.name}。请先备份并解决冲突。`)
    map.set(asset.id, asset)
  }
  return canonical({ formatVersion: ASSET_FORMAT, assets: [...map.values()] })
}
