import type { ComponentManifest, ComponentRecord, Diagnostic, TypeDefinition } from '../schemas/manifest'
import type { SourceText } from './project-files'
import type { Analysis } from './vue-analyzer'
import ts from 'typescript'
import { schemaVersion, validateManifest } from '../schemas/manifest'
import { isForwardingDiagnostic, projectForwardedAttrs } from './attrs-forwarding'
import { isDocumentationDiagnostic } from './documentation'
import { readProject } from './project'
import { byName, digest, documentationFile, inventory, scopedSystem } from './project-files'
import { prepareVueProject } from './vue-project'

export interface Snapshot {
  manifest: ComponentManifest
  files: Record<string, string>
  watched: Record<string, string | null>
  scriptInputs: Record<string, string>
  nativeAnalysis: Record<string, { description: string | null, types: string[], extraction: ComponentRecord['extraction'] }>
}

// Internal algorithm revision: invalidate both persisted indexes and asset evidence.
export const analysisRevision = 7

export class ProjectChangedDuringScan extends Error {}

export interface ScanChanges {
  mode: 'full' | 'incremental' | 'unchanged'
  added: string[]
  modified: string[]
  removed: string[]
  parsed: number
  reused: number
  components: { added: string[], updated: string[], removed: string[] }
}

export type ScanProgress
  = | { phase: 'inventory' | 'discovery' | 'verification' }
    | { phase: 'analysis', completed: number, total: number }

function hashes(files: Map<string, SourceText>) {
  return Object.fromEntries(Array.from(files.values(), source => [source.path, source.hash]).sort(([a], [b]) => byName(a, b)))
}

function changes(before: Record<string, string>, current: Record<string, string>) {
  return {
    added: Object.keys(current).filter(path => !(path in before)),
    modified: Object.keys(current).filter(path => path in before && before[path] !== current[path]),
    removed: Object.keys(before).filter(path => !(path in current)),
  }
}

function componentChanges(before: ComponentRecord[], after: ComponentRecord[]) {
  function content(components: ComponentRecord[]) {
    return Object.fromEntries(components.map(({ extraction, ...component }) => [
      component.id,
      JSON.stringify({ ...component, extraction: { ...extraction, analyzedAt: undefined } }),
    ]))
  }
  const { added, modified, removed } = changes(content(before), content(after))
  return { added, updated: modified, removed }
}

function previousAnalysis(snapshot: Snapshot | undefined) {
  const byComponent = new Map<string, Analysis>()
  if (!snapshot)
    return byComponent
  const definitions = new Map(snapshot.manifest.types.map(type => [type.id, type]))
  const diagnostics = new Map<string, Diagnostic[]>()
  for (const item of snapshot.manifest.diagnostics) {
    if (item.componentId && !isForwardingDiagnostic(item) && !isDocumentationDiagnostic(item)) {
      const items = diagnostics.get(item.componentId) ?? []
      items.push(item)
      diagnostics.set(item.componentId, items)
    }
  }
  for (const component of snapshot.manifest.components) {
    const { tags, typeParameters, props, events, slots, exposed } = component
    const native = snapshot.nativeAnalysis[component.id]
    byComponent.set(component.id, {
      name: component.nameSource === 'declaration' ? component.name : null,
      body: {
        description: native.description,
        tags,
        typeParameters,
        props: props.filter(prop => prop.origin !== 'forwarded'),
        events: events.filter(event => event.origin !== 'forwarded'),
        slots,
        exposed,
        extraction: native.extraction,
      },
      types: native.types.map(type => definitions.get(type)!),
      diagnostics: diagnostics.get(component.id) ?? [],
    })
  }
  return byComponent
}

export function scan(root: string, boundary: string, prior: Snapshot | undefined, force: boolean, excluded: string[] = [], progress?: (progress: ScanProgress) => void): { snapshot: Snapshot, changes: ScanChanges } {
  progress?.({ phase: 'inventory' })
  const sourceFiles = inventory(root, excluded)
  const current = hashes(sourceFiles)
  const diff = changes(prior?.files ?? {}, current)
  const host = scopedSystem(root, boundary, sourceFiles, excluded)
  const watchedChanged = Object.entries(prior?.watched ?? {}).some(([path, hash]) => {
    const text = host.read(path)
    return (text === undefined ? null : digest(text)) !== hash
  })
  const changedPaths = [...diff.added, ...diff.modified, ...diff.removed]
  if (prior && !force && !watchedChanged && !changedPaths.length) {
    return {
      snapshot: prior,
      changes: { ...diff, mode: 'unchanged', parsed: 0, reused: prior.manifest.components.length, components: { added: [], updated: [], removed: [] } },
    }
  }

  progress?.({ phase: 'discovery' })
  const diagnostics: Diagnostic[] = []
  const project = readProject(root, sourceFiles, host, diagnostics)
  const analyzedAt = new Date().toISOString()
  const adapter = project.framework.name === 'vue' ? prepareVueProject(project, diagnostics, analyzedAt) : undefined
  const scriptInputs = adapter?.scripts ?? {}
  const previous = previousAnalysis(prior)
  const affected = new Set(diff.modified.filter(path => !documentationFile.test(path)))
  // A changed TS input can affect ambient declarations, barrel bindings, or untracked type imports.
  const full = force || !prior || watchedChanged
    || diff.added.some(path => !documentationFile.test(path)) || diff.removed.some(path => !documentationFile.test(path))
    || diff.modified.some(path => !documentationFile.test(path) && (!scriptInputs[path] || scriptInputs[path] !== prior?.scriptInputs[path]))
  if (!full)
    adapter?.expandAffected(affected)

  const types = new Map<string, TypeDefinition>()
  const components: ComponentRecord[] = []
  const nativeAnalysis: Snapshot['nativeAnalysis'] = {}
  diagnostics.push(...adapter?.documentation.diagnostics ?? [])
  let parsed = 0
  let reused = 0
  if (!adapter) {
    diagnostics.push({ code: 'FRAMEWORK_UNSUPPORTED', message: 'No supported Vue project was detected.', severity: 'warning' })
  }
  else if (!adapter.candidates.size) {
    diagnostics.push({ code: 'NO_COMPONENTS', message: 'No Vue component declarations were discovered.', severity: 'warning' })
  }

  const total = adapter?.candidates.size ?? 0
  progress?.({ phase: 'analysis', completed: 0, total })
  try {
    for (const candidate of Array.from(adapter?.candidates.values() ?? []).sort((a, b) => byName(a.id, b.id))) {
      let analysis = !full && !affected.has(candidate.source.path) ? previous.get(candidate.id) : undefined
      if (analysis) {
        reused++
      }
      else {
        analysis = adapter!.analyze(candidate)
        parsed++
      }
      diagnostics.push(...analysis.diagnostics)
      for (const type of analysis.types)
        types.set(type.id, type)
      nativeAnalysis[candidate.id] = { description: analysis.body.description, types: analysis.types.map(type => type.id), extraction: analysis.body.extraction }

      const componentExamples = [...adapter!.examples.get(candidate.id) ?? [], ...adapter!.documentation.examples.get(candidate.id) ?? []]
      const documented = adapter!.documentation.descriptions.get(candidate.id)
      const description = analysis.body.description ?? documented?.text ?? null
      if (analysis.body.description === null && documented) {
        diagnostics.push({
          code: 'DESCRIPTION_FROM_DOCUMENTATION',
          severity: 'info',
          message: 'Component description is sourced from its confirmed public documentation entry.',
          componentId: candidate.id,
          source: documented.source,
        })
      }
      const extraction = { ...analysis.body.extraction }
      const missing = new Set<ComponentRecord['extraction']['missing'][number]>(
        extraction.missing.filter(item => item !== 'description' && item !== 'examples' && item !== 'exports'),
      )
      if (!description)
        missing.add('description')
      if (!componentExamples.length)
        missing.add('examples')
      if (candidate.visibility === 'unknown')
        missing.add('exports')
      extraction.missing = Array.from(missing).sort()
      if (candidate.visibility === 'unknown' && extraction.status === 'success')
        extraction.status = 'partial'
      const publicName = candidate.exports.find(item => item.importPath && item.name !== 'default')?.name
      const named = candidate.exportName !== 'default' ? candidate.exportName : publicName
      components.push({
        ...analysis.body,
        description,
        extraction,
        id: candidate.id,
        name: analysis.name ?? candidate.name ?? named ?? adapter!.fallbackName(candidate),
        nameSource: analysis.name ? 'declaration' : (candidate.name || named) ? 'export' : 'filename',
        packageName: candidate.packageName,
        source: candidate.source,
        directory: candidate.source.path.includes('/') ? candidate.source.path.slice(0, candidate.source.path.lastIndexOf('/')) : '.',
        format: candidate.format,
        visibility: candidate.visibility,
        exports: candidate.exports,
        types: analysis.types.map(type => type.id),
        examples: componentExamples,
        dependencies: adapter!.dependencies.get(candidate.id) ?? [],
      })
      if (components.length % 16 === 0 || components.length === total)
        progress?.({ phase: 'analysis', completed: components.length, total })
    }
  }
  finally {
    adapter?.dispose()
  }

  projectForwardedAttrs(components, types, diagnostics, adapter?.conditionalExamples ?? new Set(), adapter?.attrsForwarding)

  progress?.({ phase: 'verification' })
  const verification = scopedSystem(root, boundary, new Map(), excluded)
  const watched = Object.fromEntries([
    ...Object.entries(!full ? prior?.watched ?? {} : {}),
    ...host.watched,
  ].sort(([a], [b]) => byName(a, b)))
  if (JSON.stringify(current) !== JSON.stringify(hashes(inventory(root, excluded))) || Object.entries(watched).some(([path, hash]) => {
    const text = verification.read(path)
    return (text === undefined ? null : digest(text)) !== hash
  })) {
    throw new ProjectChangedDuringScan('Project files changed during analysis. Refresh after the current writes finish.')
  }

  const fingerprint = digest(JSON.stringify([schemaVersion, analysisRevision, ts.version, current, watched]))
  const manifest = validateManifest({
    schemaVersion,
    scope: { kind: 'project' },
    project: project.project,
    framework: project.framework,
    components,
    types: Array.from(types.values()).sort((a, b) => byName(a.id, b.id)),
    diagnostics: diagnostics.sort((a, b) => byName(a.source?.path ?? '', b.source?.path ?? '') || byName(a.code, b.code)
      || (a.source?.start.offset ?? 0) - (b.source?.start.offset ?? 0) || byName(a.message, b.message)),
    extraction: { analyzedAt, fingerprint, typescriptVersion: ts.version },
  })
  return {
    snapshot: { manifest, files: current, watched, scriptInputs, nativeAnalysis },
    changes: {
      ...diff,
      mode: prior && !force ? 'incremental' : 'full',
      parsed,
      reused,
      components: componentChanges(prior?.manifest.components ?? [], components),
    },
  }
}
