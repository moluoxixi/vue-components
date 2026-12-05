import type { ExportCandidate } from './component-export-resolution'
import { dedupeCandidates, discoverEntryExports } from './component-export-resolution'
import { fileExists, findNearestPackageName, loadWorkspacePackages, resolvePath } from './workspace-resolution'

export interface ComponentSource {
  filePath: string
  packageName: string
  exportName?: string
}

export interface ComponentDiscoveryOptions {
  root: string
  componentEntries: readonly string[]
}

/** Resolve the explicit SFC entries used by the documentation table generator. */
export async function discoverComponentSources({ root, componentEntries }: ComponentDiscoveryOptions): Promise<ComponentSource[]> {
  const ctx = { root, workspacePackages: await loadWorkspacePackages(root) }
  const candidates: ExportCandidate[] = []

  for (const entry of componentEntries) {
    const entryPath = resolvePath(root, entry)
    if (!fileExists(entryPath))
      throw new Error(`component entry not found: ${entry}`)
    const packageName = findNearestPackageName(ctx, entryPath)
    candidates.push(...await discoverEntryExports(ctx, entryPath, packageName, new Set()))
  }

  const components = dedupeCandidates(candidates)
  if (!components.length)
    throw new Error(`no public Vue components exported from configured entries: ${componentEntries.join(', ')}`)

  return components
}
