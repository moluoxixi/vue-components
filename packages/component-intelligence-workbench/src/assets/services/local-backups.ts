import type { AssetLibrary } from '../../shared/index.js'
import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { z } from 'zod'
import { atomicFile, guardedPath, isMissing } from '../../local/index.js'
import { emptyLibrary, FileAssets, libraryHash } from './storage.js'

const folder = '.component-intelligence-backups'
const backup = z.strictObject({
  id: z.uuid(),
  createdAt: z.iso.datetime(),
  count: z.int().nonnegative(),
  hash: z.string().regex(/^[a-f0-9]{64}$/),
})

function backupRoot(directory: string) {
  if (!lstatSync(directory).isDirectory())
    throw new Error('备份需要本地服务授权的导出目录。')
  return guardedPath(directory, folder)
}

function metadata(root: string, id: string) {
  const path = guardedPath(root, z.uuid().parse(id))
  const file = guardedPath(path, 'backup.json', false)
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.size > 4096)
    throw new Error('本机备份信息无效。')
  const record = backup.parse(JSON.parse(readFileSync(file, 'utf8')))
  if (record.id !== id)
    throw new Error('备份标识与目录不一致。')
  return { ...record, path }
}

export function listLocalBackups(directory: string) {
  const root = backupRoot(directory)
  let entries: string[]
  try {
    entries = readdirSync(root)
  }
  catch (error) {
    if (isMissing(error))
      return []
    throw error
  }
  return entries.flatMap((entry) => {
    try {
      const { id, path, count, createdAt } = metadata(root, entry)
      return [{ id, path, count, createdAt }]
    }
    catch {
      // Incomplete, invalid and linked directories must not be offered for recovery.
      return []
    }
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export function createLocalBackup(directory: string, library: AssetLibrary) {
  const root = backupRoot(directory)
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const id = randomUUID()
  const path = guardedPath(root, id)
  mkdirSync(path, { mode: 0o700 })
  try {
    const record = { id, count: library.assets.length, createdAt: new Date().toISOString() }
    new FileAssets(path).replace(library, libraryHash(emptyLibrary()))
    // Publish the marker only after all files and versions have passed the file store's read-back check.
    atomicFile(guardedPath(path, 'backup.json', false), JSON.stringify({ ...record, hash: libraryHash(library) }), true)
    return { ...record, path }
  }
  catch (error) {
    rmSync(path, { recursive: true, force: true })
    throw error
  }
}

export function readLocalBackup(directory: string, id: string) {
  const { path, hash, count } = metadata(backupRoot(directory), id)
  if (!lstatSync(guardedPath(path, 'library.json', false)).isFile())
    throw new Error('本机备份缺少示例库清单。')
  const library = new FileAssets(path).read()
  if (library.assets.length !== count || libraryHash(library) !== hash)
    throw new Error('本机备份的内容或版本与备份摘要不一致。')
  return { library, hash }
}
