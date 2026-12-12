import { z } from 'zod'

export const FILE_LIMIT = 2 * 1024 * 1024
export const TRANSFER_LIMIT = 32 * 1024 * 1024
export const EXAMPLE_FILE_COUNT_LIMIT = 64
export const EXAMPLE_COMPONENT_LIMIT = 120
export const ASSET_FORMAT = 1
const id = z.uuid()
const key = z.string().min(1).max(1200)
const instant = z.iso.datetime()
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/)
// Repeating a four-character regex group can exhaust the JS stack on valid multi-MiB uploads.
function base64(limit: number) {
  return z.string().max(Math.ceil(limit / 3) * 4).regex(/^[\dA-Za-z+/]*(?:[AQgw]==|[AEIMQUYcgkosw048]=)?$/).refine((value) => {
    const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0
    return value.length % 4 === 0 && value.length * 3 / 4 - padding <= limit
  }, 'Base64 编码或文件大小无效。')
}
const textExtension = /\.(?:vue|[cm]?[jt]sx?|json|css|scss|less|html?|md|txt|svg|ya?ml|csv|xml)$/i
const textDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

export function readExampleText(path: string, data: Uint8Array) {
  if (textExtension.test(path)) {
    try {
      return textDecoder.decode(data)
    }
    catch { /* Preserve the original bytes for non-UTF-8 input. */ }
  }
}

export function isPortablePath(path: string, max = 400) {
  return path.length <= max && path.split('/').every(segment => segment.length > 0 && segment.length <= 120
    && !segment.startsWith('.') && segment !== '__proto__' && !/[<>:"\\|?*]/u.test(segment)
    && [...segment].every(char => char.charCodeAt(0) > 31 && char.charCodeAt(0) !== 127) && !/[ .]$/.test(segment)
    && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment))
}

export const filePath = z.string().min(1).max(400).refine(isPortablePath, '文件路径必须是安全的相对路径。')
export const sourceFile = z.discriminatedUnion('encoding', [
  z.strictObject({ path: filePath, encoding: z.literal('utf8'), content: z.string().max(FILE_LIMIT).refine(value => value.isWellFormed(), '源码含有无效的 Unicode 字符。').refine(value => new TextEncoder().encode(value).byteLength <= FILE_LIMIT, '单个文件最多 2 MiB。') }),
  z.strictObject({ path: filePath, encoding: z.literal('base64'), content: base64(FILE_LIMIT) }),
])

export function hasUniquePaths(paths: string[]) {
  const ordered = paths.map(path => path.normalize('NFC').toLowerCase()).sort()
  const seen = new Set<string>()
  for (const path of ordered) {
    if (seen.has(path) || path.split('/').some((_, index, parts) => index > 0 && seen.has(parts.slice(0, index).join('/'))))
      return false
    seen.add(path)
  }
  return true
}

export const exampleFiles = z.array(sourceFile).min(1).max(EXAMPLE_FILE_COUNT_LIMIT).refine(files => hasUniquePaths(files.map(file => file.path)), '文件名重复，或文件路径与目录冲突。')
export const codePath = /\.(?:vue|tsx|jsx|[cm]?[jt]s)$/i
export const knowledgeBasis = z.strictObject({ schemaVersion: z.string(), fingerprint, signatures: z.record(key, fingerprint) })
export const validationResult = z.strictObject({
  state: z.enum(['unverified', 'passed', 'issues', 'failed']),
  at: instant.nullable(),
  checked: z.array(key),
  issues: z.array(z.strictObject({
    severity: z.enum(['error', 'warning']),
    code: key,
    message: z.string(),
    path: filePath.optional(),
    line: z.int().positive().optional(),
  })),
})
export const modelInfo = z.strictObject({ profile: z.string().max(100), model: z.string().max(250) })
const uniqueKeys = (items: string[]) => new Set(items).size === items.length
export const exampleDraft = z.strictObject({
  name: z.string().trim().min(1).max(180),
  description: z.string().max(12_000),
  files: exampleFiles,
  componentIds: z.array(key).max(EXAMPLE_COMPONENT_LIMIT).refine(uniqueKeys),
  dependencies: z.array(z.string().trim().min(1).max(200)).max(100).refine(uniqueKeys),
  tags: z.array(z.string().trim().min(1).max(60)).max(40).refine(uniqueKeys),
  category: z.string().trim().max(100),
  favorite: z.boolean(),
})
export const exampleVersion = z.strictObject({
  id,
  number: z.int().positive(),
  createdAt: instant,
  source: z.enum(['manual', 'ai', 'import', 'restore', 'validation']),
  draft: exampleDraft,
  prompt: z.string().max(24_000).nullable(),
  model: modelInfo.nullable(),
  basis: knowledgeBasis.nullable(),
  validation: validationResult,
  note: z.string().max(500),
  restoredFrom: id.optional(),
})
export const importOrigin = z.strictObject({
  format: z.enum(['json', 'zip', 'source']),
  filename: z.string().max(300),
  originalId: id.optional(),
  originalProjectId: id.optional(),
  importedAt: instant,
  confidence: z.literal('unverified'),
})
export const exampleAsset = z.strictObject({
  id,
  projectId: id,
  origin: z.enum(['manual', 'ai', 'import']),
  importedFrom: importOrigin.optional(),
  createdAt: instant,
  updatedAt: instant,
  versions: z.array(exampleVersion).min(1),
}).superRefine((asset, context) => {
  const visited = new Set<string>()
  for (const [index, version] of asset.versions.entries()) {
    if (version.number !== index + 1 || visited.has(version.id) || (version.restoredFrom && !visited.has(version.restoredFrom)))
      context.addIssue({ code: 'custom', path: ['versions', index], message: '版本号、版本标识或恢复来源不连续。' })
    visited.add(version.id)
  }
  if (asset.origin === 'import' && !asset.importedFrom)
    context.addIssue({ code: 'custom', path: ['importedFrom'], message: '导入示例需要来源信息。' })
})
export const assetLibrary = z.strictObject({ formatVersion: z.literal(ASSET_FORMAT), assets: z.array(exampleAsset) }).refine(
  library => uniqueKeys(library.assets.map(asset => asset.id)),
  '示例库包含重复的资产标识。',
)
export const importStrategy = z.enum(['skip', 'version', 'new', 'overwrite'])
export const exportFormat = z.enum(['json', 'zip', 'source'])
export const transferInput = z.discriminatedUnion('format', [
  z.strictObject({ format: z.enum(['json', 'zip']), filename: z.string().max(300), content: base64(TRANSFER_LIMIT) }),
  z.strictObject({ format: z.literal('source'), filename: z.string().max(300), files: exampleFiles }),
])

export type ExampleFile = z.infer<typeof sourceFile>
export type ExampleDraft = z.infer<typeof exampleDraft>
export type ExampleVersion = z.infer<typeof exampleVersion>
export type ExampleAsset = z.infer<typeof exampleAsset>
export type AssetLibrary = z.infer<typeof assetLibrary>
export type KnowledgeBasis = z.infer<typeof knowledgeBasis>
export type ValidationResult = z.infer<typeof validationResult>
export type ImportStrategy = z.infer<typeof importStrategy>
export type TransferInput = z.infer<typeof transferInput>
export type ExportFormat = z.infer<typeof exportFormat>

export function assetJsonSchema() {
  return { ...z.toJSONSchema(assetLibrary), $id: 'urn:component-intelligence:example-library:1' }
}
