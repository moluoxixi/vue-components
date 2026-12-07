import type { ComponentManifest, ComponentRecord, SourceRange } from '../schemas/manifest'
import type { ScanProgress, Snapshot } from './scan'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import process from 'node:process'
import ts from 'typescript'
import { componentTypeReferences, extractionSchema, schemaVersion, validateManifest } from '../schemas/manifest'
import { digest, directory, scopedSystem, within } from './project-files'
import { analysisRevision, ProjectChangedDuringScan, scan } from './scan'

export interface KnowledgeOptions {
  /** Canonical directory containing every project accessible to this service. */
  root?: string
  /** Optional operator-managed cache shared by CLI invocations. */
  cacheDirectory?: string
  /** Additional project-relative directories excluded from inventory and module analysis. */
  excludeDirectories?: string[]
}

export interface ListOptions {
  visibility?: ComponentRecord['visibility']
  format?: ComponentRecord['format']
  offset?: number
  limit?: number
}

type ComponentFilters = Pick<ListOptions, 'visibility' | 'format'>

function matchesFilters(item: ComponentRecord, filters: ComponentFilters) {
  return (!filters.visibility || filters.visibility === item.visibility) && (!filters.format || filters.format === item.format)
}

function page<T>(items: T[], options: Pick<ListOptions, 'offset' | 'limit'>) {
  const offset = options.offset ?? 0
  const limit = options.limit ?? 50
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 500)
    throw new Error('Pagination requires a nonnegative offset and a limit from 1 to 500.')
  return { items: items.slice(offset, offset + limit), total: items.length, offset, limit }
}

function select<T extends { id: string, name: string }>(items: T[], key: string, label: string, matches: (item: T) => boolean = item => item.name === key) {
  const byId = items.find(item => item.id === key)
  if (byId)
    return byId
  const possible = items.filter(matches)
  if (!possible.length)
    throw new Error(`Unknown ${label}: ${key}.`)
  if (possible.length > 1)
    throw new Error(`Ambiguous ${label} ${key}; use one of these IDs: ${possible.map(item => item.id).join(', ')}.`)
  return possible[0]
}

function summary(component: ComponentRecord) {
  const { id, name, description, visibility, format, source, tags, packageName } = component
  return {
    id,
    name,
    description,
    visibility,
    format,
    source,
    tags,
    packageName,
    importPaths: [...new Set(component.exports.flatMap(entry => entry.importPath ? [entry.importPath] : []))],
    extraction: component.extraction,
  }
}

export function statistics(manifest: ComponentManifest) {
  const components = manifest.components
  const successful = components.filter(item => item.extraction.status === 'success').length
  const partial = components.filter(item => item.extraction.status === 'partial').length
  const count = (items: { length: number }[]) => items.reduce((total, item) => total + item.length, 0)
  const exports = components.flatMap(component => component.exports.filter(item => item.importPath))
  return {
    components: components.length,
    successful,
    partial,
    failed: components.length - successful - partial,
    props: count(components.map(component => component.props)),
    events: count(components.map(component => component.events)),
    slots: count(components.map(component => component.slots)),
    publicImportPaths: new Set(exports.map(item => item.importPath)).size,
    publicExports: exports.length,
    examples: count(components.map(component => component.examples)),
    types: manifest.types.length,
    typeReferences: components.reduce((total, item) => total + new Set(componentTypeReferences(item).flatMap(ref => ref.id ? [ref.id] : [])).size, 0)
      + manifest.types.reduce((total, item) => total + item.references.filter(ref => ref.id).length, 0),
    relations: count(components.map(component => component.dependencies)),
    diagnostics: manifest.diagnostics.length,
  }
}

const cacheVersion = analysisRevision

export class ComponentKnowledge {
  readonly root: string
  private readonly cacheDirectory?: string
  private readonly excluded: string[]
  private readonly snapshots = new Map<string, Snapshot>()
  private readonly projectStatistics = new WeakMap<ComponentManifest, ReturnType<typeof statistics>>()

  constructor(options: KnowledgeOptions = {}) {
    this.root = directory(resolve(options.root ?? process.cwd()))
    this.cacheDirectory = options.cacheDirectory && resolve(options.cacheDirectory)
    this.excluded = [...new Set(options.excludeDirectories ?? [])].sort()
    if (this.excluded.some(path => isAbsolute(path) || path.includes('\\') || path.split('/').some(segment => !segment || segment === '.' || segment === '..')))
      throw new Error('Excluded directories must be project-relative paths without dot segments.')
  }

  private project(path = '.') {
    const requested = resolve(this.root, path)
    if (!within(this.root, requested))
      throw new Error(`Project is outside the configured root: ${path}.`)
    const actual = directory(requested)
    if (!within(this.root, actual))
      throw new Error(`Project resolves outside the configured root: ${path}.`)
    if (relative(this.root, actual).split(sep).some(segment => segment.startsWith('.') || segment === 'node_modules'))
      throw new Error(`Project is in an excluded directory: ${path}.`)
    return actual
  }

  private cachePath(root: string) {
    return this.cacheDirectory && join(this.cacheDirectory, `${digest(JSON.stringify([this.root, root, ...this.excluded]))}.json`)
  }

  private load(root: string) {
    const memory = this.snapshots.get(root)
    if (memory)
      return memory
    const path = this.cachePath(root)
    if (!path)
      return undefined
    try {
      const { version, checksum, snapshot } = JSON.parse(readFileSync(path, 'utf8'))
      if (version !== cacheVersion || digest(JSON.stringify(snapshot)) !== checksum)
        return undefined
      const manifest = validateManifest(snapshot.manifest)
      if (manifest.project.root !== root || manifest.extraction.typescriptVersion !== ts.version || manifest.scope.kind !== 'project')
        return undefined
      if (!snapshot.files || !Object.values(snapshot.files).every(value => typeof value === 'string')
        || !snapshot.scriptInputs || !Object.values(snapshot.scriptInputs).every(value => typeof value === 'string')
        || !snapshot.watched || !Object.keys(snapshot.watched).every(isAbsolute)
        || !Object.values(snapshot.watched).every(value => value === null || typeof value === 'string')) {
        return undefined
      }
      // Forwarded APIs are rebuilt from native analysis on every changed scan.
      // Older or incomplete cache metadata must never make projected APIs native.
      if (!snapshot.nativeAnalysis || typeof snapshot.nativeAnalysis !== 'object' || Array.isArray(snapshot.nativeAnalysis))
        return undefined
      for (const component of manifest.components) {
        const native = snapshot.nativeAnalysis[component.id]
        const types = new Set(component.types)
        if (!native || !Array.isArray(native.types)
          || native.types.some((id: unknown) => typeof id !== 'string' || !types.has(id))
          || (native.description !== null && typeof native.description !== 'string')
          || !extractionSchema.safeParse(native.extraction).success) {
          return undefined
        }
      }
      const result: Snapshot = { ...snapshot, manifest }
      this.snapshots.set(root, result)
      return result
    }
    catch {
      return undefined
    }
  }

  private save(root: string, snapshot: Snapshot) {
    const path = this.cachePath(root)
    if (path) {
      mkdirSync(this.cacheDirectory!, { recursive: true, mode: 0o700 })
      const pending = `${path}.${randomUUID()}.tmp`
      try {
        writeFileSync(pending, JSON.stringify({ version: cacheVersion, checksum: digest(JSON.stringify(snapshot)), snapshot }), {
          mode: 0o600,
          flag: 'wx',
        })
        renameSync(pending, path)
      }
      catch (error) {
        try {
          unlinkSync(pending)
        }
        catch (cleanupError) {
          if ((cleanupError as NodeJS.ErrnoException).code !== 'ENOENT')
            throw new AggregateError([error, cleanupError], `Could not write or clean cache file ${pending}`)
        }
        throw error
      }
    }
    this.snapshots.set(root, snapshot)
  }

  private snapshot(project?: string) {
    const root = this.project(project)
    const result = this.load(root)
    if (!result)
      throw new Error(`Project has no valid index: ${root}. Run scan_project (CLI: scan) first.`)
    return result
  }

  private manifest(project?: string) {
    return this.snapshot(project).manifest
  }

  scanProject(project?: string, force = false, progress?: (progress: ScanProgress) => void) {
    const root = this.project(project)
    const prior = this.load(root)
    let result: ReturnType<typeof scan>
    try {
      result = scan(root, this.root, prior, force, this.excluded, progress)
    }
    catch (error) {
      if (!(error instanceof ProjectChangedDuringScan))
        throw error
      result = scan(root, this.root, prior, force, this.excluded, progress)
    }
    if (result.snapshot !== prior)
      this.save(root, result.snapshot)
    return { ...this.getProjectInfo(root), changes: result.changes }
  }

  refreshProject(project?: string) {
    return this.scanProject(project)
  }

  getProjectInfo(project?: string) {
    const manifest = this.manifest(project)
    let stats = this.projectStatistics.get(manifest)
    if (!stats) {
      stats = statistics(manifest)
      this.projectStatistics.set(manifest, stats)
    }
    return structuredClone({ project: manifest.project, framework: manifest.framework, state: 'indexed' as const, extraction: manifest.extraction, stats })
  }

  listComponents(project?: string, options: ListOptions = {}) {
    const result = page(this.manifest(project).components.filter(item => matchesFilters(item, options)), options)
    return structuredClone({ ...result, items: result.items.map(summary) })
  }

  private matchingComponents(query: string, project: string | undefined, filters: ComponentFilters) {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (!terms.length)
      throw new Error('Component search needs at least one term.')
    return this.manifest(project).components.flatMap((item) => {
      if (!matchesFilters(item, filters))
        return []
      const labels = [item.name, ...item.exports.map(entry => entry.name)].map(label => label.toLowerCase())
      const body = [item.description, item.packageName, item.source.path, ...item.tags, ...item.props.map(prop => prop.name)].join(' ').toLowerCase()
      if (!terms.every(term => labels.some(label => label.includes(term)) || body.includes(term)))
        return []
      const score = terms.reduce((total, term) => total + (labels.includes(term) ? 3 : labels.some(label => label.includes(term)) ? 2 : 1), 0)
      return [{ item, score }]
    }).sort((a, b) => b.score - a.score).map(({ item }) => item)
  }

  searchComponents(query: string, project?: string, options: ListOptions = {}) {
    const result = page(this.matchingComponents(query, project, options), options)
    return structuredClone({ ...result, items: result.items.map(summary) })
  }

  /** Ranked IDs for consumers that apply their own presentation filters and pagination. */
  searchComponentIds(query: string, project?: string, filters: ComponentFilters = {}) {
    return this.matchingComponents(query, project, filters).map(item => item.id)
  }

  private component(key: string, manifest: ComponentManifest) {
    return select(manifest.components, key, 'component', item => item.name === key || item.exports.some(entry => entry.name === key))
  }

  private componentDiagnostics(component: ComponentRecord, snapshot: Snapshot) {
    const unresolvedExports = component.visibility === 'unknown' && component.extraction.missing.includes('exports')
    // Use the indexed package boundary, never a diagnostic's wording or the current disk state.
    const owner = unresolvedExports
      ? Object.keys(snapshot.files)
        .filter(path => path === 'package.json' || path.endsWith('/package.json'))
        .filter(path => path === 'package.json' || component.source.path.startsWith(path.slice(0, -'package.json'.length)))
        .sort((a, b) => b.length - a.length)[0]
      : undefined
    return snapshot.manifest.diagnostics.filter(item => item.componentId === component.id
      || (owner && !item.componentId && item.code === 'EXPORT_SOURCE_NOT_FOUND' && item.source?.path === owner))
  }

  private componentDetails(key: string, snapshot: Snapshot) {
    const manifest = snapshot.manifest
    const component = this.component(key, manifest)
    const ids = new Set(component.types)
    return {
      component,
      types: manifest.types.filter(type => ids.has(type.id)),
      diagnostics: this.componentDiagnostics(component, snapshot),
    }
  }

  getComponent(key: string, project?: string) {
    return structuredClone(this.componentDetails(key, this.snapshot(project)))
  }

  componentApi<Section extends 'props' | 'events' | 'slots' | 'exposed'>(key: string, section: Section, project?: string) {
    const { component, types, diagnostics } = this.componentDetails(key, this.snapshot(project))
    return structuredClone({
      componentId: component.id,
      items: component[section],
      types,
      diagnostics,
      extraction: component.extraction,
    })
  }

  getTypeDefinition(key: string, project?: string, componentKey?: string) {
    const manifest = this.manifest(project)
    const component = componentKey ? this.component(componentKey, manifest) : undefined
    const ids = component ? new Set(component.types) : undefined
    const selected = select(ids ? manifest.types.filter(type => ids.has(type.id)) : manifest.types, key, 'type')
    const byId = new Map(manifest.types.map(type => [type.id, type]))
    const closure = new Set([selected.id])
    for (const id of closure) {
      for (const link of byId.get(id)?.references ?? []) {
        if (link.id)
          closure.add(link.id)
      }
    }
    return structuredClone({
      type: selected,
      referencedTypes: Array.from(closure).flatMap((id) => {
        const type = byId.get(id)
        return id !== selected.id && type ? [type] : []
      }),
      referencedBy: {
        types: manifest.types.filter(type => type.references.some(ref => ref.id === selected.id)).map(type => type.id),
        components: manifest.components.filter(item => componentTypeReferences(item).some(ref => ref.id === selected.id)).map(item => item.id),
      },
    })
  }

  listExamples(key: string, project?: string, options: Pick<ListOptions, 'offset' | 'limit'> = {}) {
    const component = this.component(key, this.manifest(project))
    const result = page(component.examples, options)
    return structuredClone({ componentId: component.id, ...result, items: result.items.map(({ code: _code, ...item }) => item) })
  }

  getExample(key: string, exampleId: string, project?: string) {
    const component = this.component(key, this.manifest(project))
    const example = component.examples.find(example => example.id === exampleId)
    if (!example)
      throw new Error(`Unknown example ${exampleId} for component ${component.id}.`)
    return structuredClone({ componentId: component.id, example })
  }

  getRelations(key: string, project?: string) {
    const manifest = this.manifest(project)
    const component = this.component(key, manifest)
    return structuredClone({
      componentId: component.id,
      exports: component.exports,
      dependencies: component.dependencies,
      referencedBy: manifest.components.flatMap(item => item.dependencies.filter(link => link.to === component.id)),
      usedIn: component.examples.map(({ id, kind, source, composedWith }) => ({ id, kind, source, composedWith })),
    })
  }

  getDiagnostics(project?: string, key?: string, options: Pick<ListOptions, 'offset' | 'limit'> = {}) {
    const snapshot = this.snapshot(project)
    const diagnostics = key ? this.componentDiagnostics(this.component(key, snapshot.manifest), snapshot) : snapshot.manifest.diagnostics
    return structuredClone(page(diagnostics, options))
  }

  getSourceEvidence(range: SourceRange, project?: string) {
    const snapshot = this.snapshot(project)
    const root = snapshot.manifest.project.root
    const absolute = resolve(root, range.path)
    const hash = snapshot.files[range.path] ?? snapshot.watched[absolute]
    const host = scopedSystem(root, this.root, new Map(), this.excluded)
    const file = hash ? host.sourceFile(absolute) : undefined
    if (!file || file.path !== range.path || file.hash !== hash)
      throw new Error('Source evidence is unavailable or has changed. Refresh the project index before reading it.')
    if (range.start.offset < 0 || range.end.offset < range.start.offset || range.end.offset > file.text.length)
      throw new Error('Source range is outside the indexed file.')
    const firstLine = Math.max(1, range.start.line - 2)
    const lines = file.text.split(/\r\n|[\n\r\u2028\u2029]/).slice(firstLine - 1, Math.min(range.end.line + 2, firstLine + 119))
    const code = lines.join('\n')
    return { source: file.range(range.start.offset, range.end.offset), firstLine, code: code.slice(0, 24_000), truncated: firstLine + lines.length - 1 < range.end.line || code.length > 24_000 }
  }

  getManifest(project?: string, componentKey?: string): ComponentManifest {
    const snapshot = this.snapshot(project)
    const manifest = snapshot.manifest
    if (!componentKey)
      return structuredClone(manifest)
    const { component, types, diagnostics } = this.componentDetails(componentKey, snapshot)
    return validateManifest({
      ...manifest,
      scope: { kind: 'component', componentId: component.id },
      components: [component],
      types,
      diagnostics,
    })
  }

  exportManifest(project?: string, componentKey?: string) {
    const manifest = this.getManifest(project, componentKey)
    return {
      schemaVersion,
      filename: 'component-manifest.json',
      mediaType: 'application/json' as const,
      json: `${JSON.stringify(manifest, null, 2)}\n`,
    }
  }
}
