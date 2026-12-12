import { z } from 'zod'

/** Versioned handoff between authoring tools and documentation renderers. */
export const documentationFeedName = 'component-intelligence.delivery.json'
export const documentationFeedLimit = 32 * 1024 * 1024

const previewFile = z.strictObject({
  path: z.string().min(1).max(400),
  encoding: z.enum(['utf8', 'base64']),
  content: z.string().max(3 * 1024 * 1024),
})
const previewExample = z.strictObject({
  id: z.uuid(),
  version: z.int().positive(),
  name: z.string().min(1).max(180),
  description: z.string().max(12_000),
  files: z.array(previewFile).min(1).max(64),
})

export const documentationFeed = z.strictObject({
  version: z.literal(1),
  components: z.array(z.strictObject({
    packageName: z.string().min(1).max(214),
    name: z.string().min(1).max(180),
    provided: z.boolean(),
    examples: z.array(previewExample),
  })).max(2000),
}).refine(feed => new Set(feed.components.map(documentationKey)).size === feed.components.length, '文档交付数据含重复组件。')

export function documentationKey(component: { packageName: string, name: string }) {
  return JSON.stringify([component.packageName, component.name])
}

export type DocumentationFeed = z.infer<typeof documentationFeed>
export type DocumentationExample = z.infer<typeof previewExample>
