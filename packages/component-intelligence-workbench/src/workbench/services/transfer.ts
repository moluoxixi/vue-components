import type { ExampleFile, ExportFormat, TransferInput } from '../../shared'
import { EXAMPLE_FILE_COUNT_LIMIT, FILE_LIMIT, readExampleText, TRANSFER_LIMIT } from '../../shared'
import { apiResponse, download, post } from './api'

export const assetExportOptions = [['zip', 'ZIP 示例包'], ['json', 'JSON'], ['source', '源码包']] as const

function base64(bytes: Uint8Array) {
  let text = ''
  for (let offset = 0; offset < bytes.length; offset += 8192)
    text += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
  return btoa(text)
}

export async function readFiles(files: File[]) {
  return Promise.all(files.map(async (file): Promise<ExampleFile> => {
    const path = file.webkitRelativePath || file.name
    if (file.size > FILE_LIMIT)
      throw new Error(`${path} 超过单个文件 2 MiB 的限制。`)
    const data = new Uint8Array(await file.arrayBuffer())
    const text = readExampleText(path, data)
    return text === undefined ? { path, encoding: 'base64', content: base64(data) } : { path, encoding: 'utf8', content: text }
  }))
}

export async function readTransferFiles(files: File[]): Promise<TransferInput> {
  const first = files[0]
  if (!first)
    throw new Error('请选择文件或目录。')
  if (files.reduce((total, file) => total + file.size, 0) > TRANSFER_LIMIT)
    throw new Error('文件总大小超过 32 MiB。')
  if (files.length === 1 && !first.webkitRelativePath && /\.(?:json|zip)$/i.test(first.name))
    return { format: /\.zip$/i.test(first.name) ? 'zip' : 'json', filename: first.name, content: base64(new Uint8Array(await first.arrayBuffer())) }
  if (files.length > EXAMPLE_FILE_COUNT_LIMIT)
    throw new Error('单个源码示例最多包含 64 个文件。')
  const filename = first.webkitRelativePath.split('/')[0] || first.name.replace(/\.[^.]+$/, '')
  return { format: 'source', filename, files: await readFiles(files) }
}

export function fileBytes(file: ExampleFile) {
  return file.encoding === 'utf8' ? new TextEncoder().encode(file.content) : Uint8Array.from(atob(file.content), character => character.charCodeAt(0))
}

export function downloadFile(file: ExampleFile) {
  download(new Blob([new Uint8Array(fileBytes(file))], { type: file.encoding === 'utf8' ? 'text/plain;charset=utf-8' : 'application/octet-stream' }), file.path.split('/').at(-1)!)
}

export async function exportAssets(prefix: string, format: ExportFormat, ids?: string[], saveTo?: string) {
  const path = `${prefix}/assets/export`
  const input = { format, ids, saveTo }
  if (saveTo)
    return (await post<{ path: string }>(path, input)).path
  const response = await apiResponse(path, { method: 'POST', body: JSON.stringify(input) })
  const header = response.headers.get('Content-Disposition')
  download(await response.blob(), header?.match(/filename="([^"]+)"/)?.[1] ?? `component-intelligence.${format === 'source' ? 'zip' : format}`)
  return ''
}
