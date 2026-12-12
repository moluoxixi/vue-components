import type { AssetLibrary, ExampleAsset, ExampleFile, TransferInput } from '../../shared/index.js'
import { Buffer } from 'node:buffer'
import { crc32 } from 'node:zlib'
import { unzipSync, zipSync } from 'fflate'
import { z } from 'zod'
import { ASSET_FORMAT, assetLibrary, EXAMPLE_FILE_COUNT_LIMIT, exampleDraft, FILE_LIMIT, filePath, hasUniquePaths, isPortablePath, readExampleText, TRANSFER_LIMIT } from '../../shared/index.js'
import { bytes } from './storage.js'

const entryLimit = 2048
const tooLarge = () => new Error('示例包超过 32 MiB。请分批导出，或在设置中使用本机备份保留完整历史。')
const libraryFile = 'component-intelligence-library.json'
const sourceIndex = 'component-intelligence-sources.json'
const json = (value: unknown) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8')
const text = (data: Uint8Array) => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
const sourceDirectory = z.object({
  formatVersion: z.literal(ASSET_FORMAT),
  entries: z.array(z.object({
    name: z.string(),
    components: z.array(exampleDraft.shape.componentIds.element),
    files: z.array(z.object({
      path: filePath,
      encoding: z.enum(['utf8', 'base64']),
      content: z.string().refine(path => isPortablePath(path, 530), '指向的 ZIP 路径无效。'),
    })).min(1).max(EXAMPLE_FILE_COUNT_LIMIT),
  })).max(entryLimit),
})

function parse(data: Uint8Array): unknown {
  try {
    return JSON.parse(text(data).replace(/^\uFEFF/, ''))
  }
  catch (cause) {
    throw new Error('示例元数据必须是有效的 UTF-8 JSON。', { cause })
  }
}

export function sourceFileFromBytes(path: string, data: Uint8Array): ExampleFile {
  const content = readExampleText(path, data)
  return content === undefined ? { path, encoding: 'base64', content: Buffer.from(data).toString('base64') } : { path, encoding: 'utf8', content }
}

function versionFile(asset: ExampleAsset, version: ExampleAsset['versions'][number], path: string) {
  return `assets/${asset.id}/v${version.number}/${path}`
}

function encodingFile(file: Pick<ExampleFile, 'path' | 'encoding'>, data: Uint8Array): ExampleFile {
  return { path: file.path, encoding: file.encoding, content: file.encoding === 'utf8' ? text(data) : Buffer.from(data).toString('base64') }
}

function zipFiles(files: Record<string, Uint8Array>) {
  let size = 0
  const paths = Object.keys(files)
  if (paths.length > entryLimit || !hasUniquePaths(paths))
    throw new Error('ZIP 的条目过多或路径重复。请减少导出的示例数量。')
  for (const [path, data] of Object.entries(files)) {
    size += data.length
    if (data.length > (path === libraryFile ? TRANSFER_LIMIT : FILE_LIMIT) || size > TRANSFER_LIMIT)
      throw new Error('示例包解压后超过 32 MiB，或单个源码文件超过 2 MiB。请减少导出数量，或在设置中使用本机备份。')
  }
  const data = zipSync(files, { level: 6 })
  if (data.length > TRANSFER_LIMIT)
    throw tooLarge()
  return data
}

export function exportLibrary(library: AssetLibrary, format: 'json' | 'zip' | 'source') {
  // Reject an oversized history before allocating all file buffers or serializing the full library.
  let size = 0
  for (const asset of library.assets) {
    const versions = format === 'source' ? asset.versions.slice(-1) : asset.versions
    for (const version of versions) {
      for (const file of version.draft.files) {
        size += Buffer.byteLength(file.content, format === 'json' ? 'utf8' : file.encoding)
        if (size > TRANSFER_LIMIT)
          throw tooLarge()
      }
    }
  }
  if (format === 'json') {
    const data = json(library)
    if (data.length > TRANSFER_LIMIT)
      throw tooLarge()
    return { filename: 'component-intelligence-examples.json', type: 'application/json', data }
  }
  const files: Record<string, Uint8Array> = Object.create(null)
  if (format === 'source') {
    const entries = library.assets.map((asset) => {
      const { draft } = asset.versions.at(-1)!
      const atRoot = library.assets.length === 1 && hasUniquePaths([libraryFile, sourceIndex, ...draft.files.map(file => file.path)])
      const group = atRoot ? '' : `asset-${asset.id}/`
      for (const file of draft.files)
        files[group + file.path] = bytes(file)
      return { name: draft.name, files: draft.files.map(file => ({ ...file, content: group + file.path })), components: draft.componentIds }
    })
    files[sourceIndex] = json({ formatVersion: ASSET_FORMAT, entries })
    return { filename: 'component-intelligence-source.zip', type: 'application/zip', data: zipFiles(files) }
  }
  const metadata = { ...library, assets: library.assets.map(asset => ({
    ...asset,
    versions: asset.versions.map(version => ({
      ...version,
      draft: { ...version.draft, files: version.draft.files.map((file) => {
        const entry = versionFile(asset, version, file.path)
        files[entry] = bytes(file)
        return { ...file, content: '' }
      }) },
    })),
  })) }
  files[libraryFile] = json(metadata)
  files['DEPENDENCIES.md'] = Buffer.from(['# 示例依赖', '', ...library.assets.flatMap(asset => asset.versions.map(version => `- ${version.draft.name} v${version.number}: ${version.draft.dependencies.join(', ') || '无已记录的依赖'}`)), ''].join('\n'))
  return { filename: 'component-intelligence-examples.zip', type: 'application/zip', data: zipFiles(files) }
}

export function safeUnzip(data: Buffer) {
  if (data.length > TRANSFER_LIMIT)
    throw new Error('ZIP 超过 32 MiB 上传限制。')
  let end = data.length - 22
  const minimum = Math.max(0, end - 65535)
  for (; end >= minimum; end--) {
    if (data.readUInt32LE(end) === 0x06054B50 && end + 22 + data.readUInt16LE(end + 20) === data.length)
      break
  }
  if (end < minimum || data.readUInt32LE(end + 4) !== 0)
    throw new Error('ZIP 无效或为多卷归档。')
  const count = data.readUInt16LE(end + 10)
  const start = data.readUInt32LE(end + 16)
  if (count > entryLimit || count !== data.readUInt16LE(end + 8) || start + data.readUInt32LE(end + 12) !== end)
    throw new Error('ZIP 目录无效、条目过多或使用了 ZIP64。')

  const files = new Map<string, { size: number, checksum: number }>()
  const directoryPaths = new Set<string>()
  const ranges: [number, number][] = []
  let total = 0
  let cursor = start
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > end || data.readUInt32LE(cursor) !== 0x02014B50)
      throw new Error('ZIP 中央目录损坏。')
    const flags = data.readUInt16LE(cursor + 8)
    const method = data.readUInt16LE(cursor + 10)
    const compressed = data.readUInt32LE(cursor + 20)
    const size = data.readUInt32LE(cursor + 24)
    const length = data.readUInt16LE(cursor + 28)
    const nameStart = cursor + 46
    const rawName = data.subarray(nameStart, nameStart + length)
    const path = text(rawName)
    const local = data.readUInt32LE(cursor + 42)
    const next = nameStart + length + data.readUInt16LE(cursor + 30) + data.readUInt16LE(cursor + 32)
    if (next > end || (flags & 1) || (method !== 0 && method !== 8) || (method === 0 && compressed !== size) || local + 30 > start || data.readUInt32LE(local) !== 0x04034B50)
      throw new Error('ZIP 条目损坏、加密或使用了不支持的压缩方式。')
    const localLength = data.readUInt16LE(local + 26)
    const payload = local + 30 + localLength + data.readUInt16LE(local + 28)
    if (payload + compressed > start || localLength !== length || !rawName.equals(data.subarray(local + 30, local + 30 + localLength)))
      throw new Error('ZIP 条目路径或数据范围不一致。')
    ranges.push([local, payload + compressed])
    const directory = path.endsWith('/')
    const normalized = directory ? path.slice(0, -1) : path
    if (!isPortablePath(normalized, 530) || files.has(normalized) || directoryPaths.has(normalized))
      throw new Error(`ZIP 的文件路径不安全或重复。${path.slice(0, 120)}`)
    total += size
    if (total > TRANSFER_LIMIT || size > (path === libraryFile ? TRANSFER_LIMIT : FILE_LIMIT))
      throw new Error('ZIP 解压后的内容超过大小限制。')
    if (directory) {
      if (size)
        throw new Error('ZIP 目录条目不能包含文件内容。')
      directoryPaths.add(normalized)
    }
    else {
      files.set(path, { size, checksum: data.readUInt32LE(cursor + 16) })
    }
    cursor = next
  }
  ranges.sort((a, b) => a[0] - b[0])
  if (cursor !== end || ranges.some((range, i) => i > 0 && range[0] < ranges[i - 1][1])
    || !hasUniquePaths([...files.keys()]) || [...directoryPaths].some(path => files.has(path) || path.split('/').some((_, index, parts) => index > 0 && files.has(parts.slice(0, index).join('/'))))) {
    throw new Error('ZIP 的文件目录或数据范围冲突。')
  }
  const archive = unzipSync(data, { filter: entry => files.has(entry.name) })
  const result = new Map<string, Uint8Array>()
  for (const [path, info] of files) {
    const body = Object.hasOwn(archive, path) ? archive[path] : undefined
    if (!body || body.length !== info.size || crc32(body) !== info.checksum)
      throw new Error(`ZIP 条目 ${path} 的长度或校验值不正确。`)
    result.set(path, body)
  }
  return result
}

export interface SourceGroup { name: string, files: ExampleFile[], componentIds: string[] }
type TransferContents = { files: number, unknown: string[] } & (
  { format: 'json' | 'zip', library: AssetLibrary, sources?: never }
  | { format: 'source', sources: SourceGroup[], library?: never }
)
export function readTransfer(input: TransferInput): TransferContents {
  if (input.format === 'source') {
    if (input.files.reduce((size, file) => size + Buffer.byteLength(file.content, file.encoding), 0) > TRANSFER_LIMIT)
      throw new Error('源码文件总大小超过 32 MiB。')
    return { format: input.format, files: input.files.length, sources: [{ name: input.filename || '源码示例', files: input.files, componentIds: [] }], unknown: [] }
  }
  const data = Buffer.from(input.content, 'base64')
  if (data.length > TRANSFER_LIMIT)
    throw new Error('文件大于 32 MiB。')
  if (input.format === 'json') {
    const library = assetLibrary.parse(parse(data))
    return { format: input.format, library, files: library.assets.reduce((total, asset) => total + asset.versions.reduce((n, version) => n + version.draft.files.length, 0), 0), unknown: [] }
  }
  const archive = safeUnzip(data)
  const metadata = archive.get(libraryFile)
  if (metadata) {
    const header = assetLibrary.parse(parse(metadata))
    const used = new Set([libraryFile, 'DEPENDENCIES.md'])
    const assets = header.assets.map(asset => ({ ...asset, versions: asset.versions.map(version => ({
      ...version,
      draft: { ...version.draft, files: version.draft.files.map((file) => {
        const entry = versionFile(asset, version, file.path)
        const content = archive.get(entry)
        if (!content)
          throw new Error(`示例包缺少文件 ${entry}。`)
        used.add(entry)
        return encodingFile(file, content)
      }) },
    })) }))
    return { format: input.format, library: assetLibrary.parse({ formatVersion: ASSET_FORMAT, assets }), files: used.size - 2, unknown: [...archive.keys()].filter(path => !used.has(path)) }
  }
  const sourceMetadata = archive.get(sourceIndex)
  if (sourceMetadata) {
    const directory = sourceDirectory.parse(parse(sourceMetadata))
    const used = new Set([sourceIndex])
    const sources = directory.entries.map(entry => ({
      name: entry.name,
      files: entry.files.map((file) => {
        const content = archive.get(file.content)
        if (!content || used.has(file.content))
          throw new Error('源码包目录指向无效或重复的文件。')
        used.add(file.content)
        return encodingFile(file, content)
      }),
      componentIds: entry.components,
    }))
    return { format: 'source', sources, files: used.size - 1, unknown: [...archive.keys()].filter(path => !used.has(path)) }
  }
  return { format: 'source', files: archive.size, sources: [{ name: input.filename.replace(/\.zip$/i, ''), files: [...archive].map(([path, data]) => sourceFileFromBytes(path, data)), componentIds: [] }], unknown: [] }
}
