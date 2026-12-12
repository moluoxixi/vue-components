import type { ComponentManifest, ComponentRecord } from '@moluoxixi/ai-doc-assistant'
import type { DocumentationFeed } from '@moluoxixi/ai-doc-assistant/api-contract'
import type { ExampleAssets } from '../../assets/index.js'
import type { Projects } from './projects.js'
import { Buffer } from 'node:buffer'
import { lstatSync, readFileSync } from 'node:fs'
import { documentationFeed, documentationFeedLimit, documentationFeedName, documentationKey } from '@moluoxixi/ai-doc-assistant/api-contract'
import { zipSync } from 'fflate'
import { z } from 'zod'
import { atomicFile, guardedPath, isMissing, lockFile } from '../../local/index.js'
import { TRANSFER_LIMIT } from '../../shared/index.js'

const componentId = z.string().min(1).max(1200)
export const selectedComponentExport = z.strictObject({ components: z.array(componentId).min(1).max(100) })
export const deliveryChange = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('component'), id: componentId, provided: z.boolean() }),
  z.strictObject({ kind: z.literal('example'), id: z.uuid(), version: z.uuid().nullable() }),
])

function pickComponents(manifest: ComponentManifest, ids: string[]) {
  const records = new Map(manifest.components.map(component => [component.id, component]))
  return [...new Set(ids)].map((id) => {
    const component = records.get(id)
    if (!component)
      throw new Error(`当前索引中找不到所选组件 ${id}。请重新选择。`)
    return component
  })
}

export function canDeliver(component?: ComponentRecord): component is ComponentRecord & { packageName: string } {
  return component?.visibility === 'public' && Boolean(component.packageName)
}

export function exportSelectedManifests(projects: Projects, project: string, ids: string[]) {
  const { core, directory } = projects.service(project)
  const { manifest } = projects.view(project)
  const selected = pickComponents(manifest, ids)
  const files: Record<string, Uint8Array> = {}
  let size = 0
  const components = selected.map((component, index) => {
    const { json, filename } = core.exportManifest(directory, component.id)
    const path = `components/${index + 1}-${filename}`
    const file = Buffer.from(json)
    size += file.length
    if (size > TRANSFER_LIMIT)
      throw new Error('组件清单超过 32 MiB，请分批导出。')
    files[path] = file
    return { id: component.id, name: component.name, file: path }
  })
  files['index.json'] = Buffer.from(`${JSON.stringify({ schemaVersion: manifest.schemaVersion, project: manifest.project.name, components }, null, 2)}\n`)
  return { filename: 'component-manifests.zip', type: 'application/zip', data: zipSync(files, { level: 6 }) }
}

function serializeFeed(feed: DocumentationFeed) {
  // Leave the quotes in place and count each escaped string once per occurrence.
  // Shared examples can otherwise produce a multi-GiB string before the size check.
  const sizes = new Map<string, number>()
  let bytes = 1 // trailing newline
  const structure = JSON.stringify(feed, (_, value) => {
    if (typeof value !== 'string')
      return value
    const size = sizes.get(value) ?? Buffer.byteLength(JSON.stringify(value)) - 2
    sizes.set(value, size)
    bytes += size
    return ''
  }, 2)
  if (bytes + Buffer.byteLength(structure) > documentationFeedLimit)
    throw new Error('文档交付文件超过 32 MiB。可取消部分示例的交付后再同步。')
  return `${JSON.stringify(feed, null, 2)}\n`
}

export function syncDocumentation(projects: Projects, assets: ExampleAssets, project: string, ids: string[], root: string) {
  const selected = pickComponents(projects.view(project).manifest, ids)
  if (!selected.every(canDeliver))
    throw new Error('文档同步仅支持已确认公开导出的组件。请核对所选组件。')
  const preferences = projects.delivery(project)
  const versions = assets.selectedVersions(project, preferences.exampleVersions)
  const replacement = selected.map((component): DocumentationFeed['components'][number] => {
    const provided = !preferences.excludedComponents.includes(component.id)
    const examples = provided
      ? (versions.get(component.id) ?? []).map(({ id, version }) => ({
          id,
          version: version.number,
          name: version.draft.name,
          description: version.draft.description,
          files: version.draft.files,
        }))
      : []
    return { packageName: component.packageName, name: component.name, provided, examples }
  })
  if (new Set(replacement.map(documentationKey)).size !== replacement.length)
    throw new Error('所选组件中有多个同名公开实现。请先确认文档对应的组件。')

  const destination = guardedPath(root, documentationFeedName, false)
  const unlock = lockFile(guardedPath(root, `.${documentationFeedName}.lock`, false), '另一个工作台正在同步此文档，请稍后重试。')
  try {
    let existing: DocumentationFeed['components'] = []
    try {
      const file = lstatSync(destination)
      if (!file.isFile() || file.size > documentationFeedLimit)
        throw new Error('现有文档交付文件不可读取或超过 32 MiB。')
      existing = documentationFeed.parse(JSON.parse(readFileSync(destination, 'utf8'))).components
    }
    catch (error) {
      if (!isMissing(error))
        throw error
    }
    const entries = new Map(existing.map(entry => [documentationKey(entry), entry]))
    replacement.forEach(entry => entries.set(documentationKey(entry), entry))
    const feed = documentationFeed.parse({ version: 1, components: [...entries.values()].sort((a, b) => documentationKey(a).localeCompare(documentationKey(b))) })
    atomicFile(destination, serializeFeed(feed))
    return { path: destination, components: replacement.length, examples: replacement.reduce((sum, entry) => sum + entry.examples.length, 0) }
  }
  finally {
    unlock()
  }
}
