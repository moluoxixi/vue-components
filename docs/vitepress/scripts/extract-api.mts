#!/usr/bin/env node

import { writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { discoverComponentSources, extractContracts } from '@moluoxixi/ai-doc-assistant'
import { normalizeComponentApiContract } from '@moluoxixi/ai-doc-assistant/api-contract'
import {
  documentedApiComponentEntries,
  documentedComponentNames,
  documentedComponents,
} from '../.vitepress/catalog/index.ts'
import { docsGeneratedApiDirectory } from '../.vitepress/site/utils/index.ts'
import { syncApiOutputDirectory } from './api-output.mts'
import { createTypeDetail } from './api-type-detail.mts'
import { hiddenComponentSlugs, readComponentDelivery } from './component-delivery.mts'
import { createComponentRoutePaths } from './component-routes.mts'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const root = resolve(scriptDir, '../../..')
const outDir = docsGeneratedApiDirectory

async function main(): Promise<void> {
  const sources = await discoverComponentSources({
    root,
    componentEntries: [...documentedApiComponentEntries],
  })
  const extracted = await extractContracts(sources, undefined, root)
  const contracts = new Map(extracted.map(contract => [contract.name, contract]))
  const routeResult = createComponentRoutePaths({
    root,
    components: documentedComponents,
  })

  const documentedNames = new Set(documentedComponentNames)
  const missing = documentedComponentNames.filter(name => !contracts.has(name))
  const undocumented = Array.from(contracts.keys()).filter(name => !documentedNames.has(name)).sort()

  if (missing.length > 0)
    throw new Error(`Component Intelligence did not extract: ${missing.join(', ')}`)
  if (undocumented.length > 0)
    throw new Error(`public components missing from documentation manifest: ${undocumented.join(', ')}`)

  const hidden = new Set(hiddenComponentSlugs(readComponentDelivery()))
  const publishedNames = documentedComponents.filter(component => !hidden.has(component.slug)).map(component => component.name)

  for (const name of routeResult.apiOnly)
    console.log(`validated API-only route for ${name}`)

  const removedApiFiles = syncApiOutputDirectory(outDir, publishedNames)
  for (const file of removedApiFiles)
    console.log(`removed stale API contract ${file}`)

  for (const name of publishedNames) {
    const api = normalizeComponentApiContract(contracts.get(name)!, {
      resolveTypeDetail: ({ typeDefs, type, typeRefs }) => createTypeDetail(typeDefs, type, typeRefs),
    })
    const outPath = resolve(outDir, `${name}.json`)
    writeFileSync(outPath, `${JSON.stringify(api, null, 2)}\n`, 'utf-8')
    console.log(`generated ${name}.json`)
  }

  console.log(`Generated API contracts for ${publishedNames.length} components.`)
}

main().catch((error: unknown) => {
  console.error('API extraction failed.')
  console.error(error instanceof Error ? error.stack : error)
  process.exitCode = 1
})
