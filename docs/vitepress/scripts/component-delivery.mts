import type { DocumentationFeed } from '../../../packages/component-intelligence-workbench/src/shared/services/documentation-feed.ts'
import { lstatSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'
import { documentationFeed, documentationFeedLimit, documentationFeedName, documentationKey } from '../../../packages/component-intelligence-workbench/src/shared/services/documentation-feed.ts'
import { documentedComponents } from '../.vitepress/catalog/index.ts'
import { docsRoot } from '../.vitepress/site/utils/index.ts'

export function readComponentDelivery(path = process.env.COMPONENT_INTELLIGENCE_DOCS_FEED || resolve(docsRoot, documentationFeedName)): Map<string, DocumentationFeed['components'][number]> {
  try {
    const file = lstatSync(path)
    if (!file.isFile() || file.size > documentationFeedLimit)
      throw new Error(`Invalid Component Intelligence delivery file: ${path}`)
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !process.env.COMPONENT_INTELLIGENCE_DOCS_FEED)
      return new Map()
    throw error
  }
  return new Map(documentationFeed.parse(JSON.parse(readFileSync(path, 'utf8'))).components.map(entry => [documentationKey(entry), entry]))
}

export function hiddenComponentSlugs(delivery: ReturnType<typeof readComponentDelivery>) {
  return documentedComponents.filter(component => delivery.get(documentationKey(component))?.provided === false).map(component => component.slug)
}
