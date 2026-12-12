import type { ComponentManifest } from '@moluoxixi/ai-doc-assistant'
import type { AssetDetails, AssetLibrary, AssetPage, AssetSummary, ExampleAsset, ExampleDraft, ExampleVersion, ExportFormat, ImportPreview, ImportStrategy, KnowledgeBasis, StorageInfo, TransferInput } from '../../shared/index.js'
import type { AssetStore } from './storage.js'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { atomicFile, guardedPath, isMissing, sha256 } from '../../local/index.js'
import { ASSET_FORMAT, assetLibrary, exampleAsset, exampleDraft, page } from '../../shared/index.js'
import { exportLibrary, readTransfer } from './archive.js'
import { createLocalBackup, listLocalBackups, readLocalBackup } from './local-backups.js'
import { canonical, FileAssets, libraryHash, mergeLibraries, SqliteAssets } from './storage.js'
import { assess, basis, inspectExample } from './validation.js'

const configSchema = z.strictObject({
  mode: z.enum(['sqlite', 'files']),
  fileDirectory: z.string(),
  mirrors: z.record(z.string(), z.string().regex(/^[a-f0-9]{64}$/)),
})
type Config = z.infer<typeof configSchema>
type Setup = (project: string) => ComponentManifest | undefined
export interface GenerationProvenance { basis: KnowledgeBasis | null, prompt: string, model: ExampleVersion['model'] }
const now = () => new Date().toISOString()
const latest = (asset: ExampleAsset) => asset.versions.at(-1)!
const label = (title: string) => title.normalize('NFKC').trim().toLowerCase()
const draftHash = (draft: ExampleDraft) => sha256(JSON.stringify(draft))
// A bounded, verbatim excerpt for the list. Component matching and validation
// still use the original files, including scripts and helpers not shown here.
function displayText(draft: ExampleDraft) {
  const file = draft.files.find(file => file.encoding === 'utf8' && /\.(?:vue|tsx|jsx)$/i.test(file.path))
    ?? draft.files.find(file => file.encoding === 'utf8')
  if (!file)
    return ''
  const source = file.content.slice(0, 8192)
  if (/\.vue$/i.test(file.path)) {
    const tag = '<template>'
    const start = source.indexOf(tag)
    if (start !== -1) {
      const end = source.lastIndexOf('</template>')
      const body = source.slice(start + tag.length, end > start ? end : undefined).trim()
      if (body)
        return body.slice(0, 230)
    }
  }
  return source.trimStart().slice(0, 230)
}

function recentFirst(a: ExampleAsset, b: ExampleAsset) {
  return b.updatedAt.localeCompare(a.updatedAt) || latest(a).draft.name.localeCompare(latest(b).draft.name)
}

function assetSummary(asset: ExampleAsset, manifest: ComponentManifest | undefined): AssetSummary {
  const version = latest(asset)
  const { name, description, componentIds, category, tags, favorite } = version.draft
  return {
    id: asset.id,
    createdAt: asset.createdAt,
    updatedAt: asset.updatedAt,
    origin: asset.origin,
    importedFrom: asset.importedFrom,
    name,
    description,
    componentIds,
    category,
    tags,
    favorite,
    version: version.number,
    validation: version.validation.state,
    impact: assess(manifest, componentIds, version.basis).impact,
    preview: displayText(version.draft),
  }
}

export class ExampleAssets {
  private readonly configPath: string
  private readonly sqlitePath: string
  private config: Config
  private store: AssetStore
  private readonly assets = new Map<string, ExampleAsset>()
  private readonly counts = new Map<string, Map<string, number>>()

  constructor(data: string, defaultFileDirectory: string, private readonly manifest: Setup) {
    this.configPath = guardedPath(data, 'example-storage.json', false)
    this.sqlitePath = guardedPath(data, 'examples.sqlite', false)
    try {
      this.config = configSchema.parse(JSON.parse(readFileSync(this.configPath, 'utf8')))
    }
    catch (error) {
      if (!isMissing(error))
        throw error
      this.config = { mode: 'sqlite', fileDirectory: defaultFileDirectory, mirrors: {} }
    }
    this.store = this.open(this.config.mode, this.config.fileDirectory)
    try {
      this.load(this.store.read())
    }
    catch (error) {
      this.store.close?.()
      throw error
    }
  }

  private open(mode: Config['mode'], path: string): AssetStore { return mode === 'sqlite' ? new SqliteAssets(this.sqlitePath) : new FileAssets(path) }
  close() { this.store.close?.() }
  storage(): StorageInfo {
    return { mode: this.config.mode, fileDirectory: this.config.fileDirectory, sqlitePath: this.sqlitePath, count: this.assets.size }
  }

  fileDirectories() {
    return [...new Set([this.config.fileDirectory, ...Object.keys(this.config.mirrors).filter(path => path !== 'sqlite')])]
  }

  componentCounts(project: string): ReadonlyMap<string, number> {
    return this.counts.get(project) ?? new Map()
  }

  // A selected version may refer to different components from the latest draft.
  selectedVersions(project: string, choices: Record<string, string>) {
    const byComponent = new Map<string, { id: string, version: ExampleVersion }[]>()
    for (const [id, selected] of Object.entries(choices)) {
      const asset = this.assets.get(id)
      if (asset?.projectId !== project)
        continue
      const version = asset.versions.find(item => item.id === selected)
      if (!version)
        continue
      for (const key of version.draft.componentIds) {
        const entries = byComponent.get(key) ?? []
        entries.push({ id, version })
        byComponent.set(key, entries)
      }
    }
    return byComponent
  }

  private adjustCounts(asset: ExampleAsset, delta: 1 | -1) {
    const counts = this.counts.get(asset.projectId) ?? new Map<string, number>()
    for (const id of latest(asset).draft.componentIds) {
      const count = (counts.get(id) ?? 0) + delta
      if (count)
        counts.set(id, count)
      else
        counts.delete(id)
    }
    this.counts.set(asset.projectId, counts)
  }

  private load(library: AssetLibrary) {
    this.assets.clear()
    this.counts.clear()
    for (const asset of library.assets) {
      this.assets.set(asset.id, asset)
      this.adjustCounts(asset, 1)
    }
  }

  private get library(): AssetLibrary {
    return { formatVersion: ASSET_FORMAT, assets: [...this.assets.values()] }
  }

  switch(mode: Config['mode'], directory = this.config.fileDirectory) {
    const key = (mode: Config['mode'], path: string) => mode === 'sqlite' ? 'sqlite' : path
    const previousKey = key(this.config.mode, this.config.fileDirectory)
    const targetKey = key(mode, directory)
    if (previousKey === targetKey && directory === this.config.fileDirectory)
      return this.storage()
    if (previousKey === targetKey) {
      const next = { ...this.config, fileDirectory: directory }
      atomicFile(this.configPath, `${JSON.stringify(next, null, 2)}\n`)
      this.config = next
      return this.storage()
    }
    const target = this.open(mode, directory)
    try {
      const active = this.store.read()
      const existing = target.read()
      const start = libraryHash(existing)
      const synced = start === this.config.mirrors[targetKey]
      const migrated = synced ? active : mergeLibraries(active, existing)
      target.replace(migrated, start)
      const verified = target.read()
      const end = libraryHash(verified)
      if (end !== libraryHash(migrated))
        throw new Error('迁移后的源码、版本或元数据与源库不一致。')
      const next = { mode, fileDirectory: directory, mirrors: { ...this.config.mirrors, [previousKey]: libraryHash(active), [targetKey]: end } }
      atomicFile(this.configPath, `${JSON.stringify(next, null, 2)}\n`)
      this.store.close?.()
      this.store = target
      this.config = next
      this.load(verified)
      return this.storage()
    }
    catch (error) {
      target.close?.()
      throw error
    }
  }

  private commit(assets: ExampleAsset[]) {
    const next = canonical(assetLibrary.parse({ formatVersion: ASSET_FORMAT, assets }))
    this.store.replace(next, libraryHash(this.library))
    this.load(next)
  }

  private commitOne(previous: ExampleAsset | undefined, next?: ExampleAsset) {
    if (!this.store.writeOne) {
      const assets = this.library.assets.filter(item => item.id !== previous?.id)
      if (next)
        assets.push(next)
      this.commit(assets)
      return
    }
    const checked = next && exampleAsset.parse(next)
    if (checked)
      this.store.writeOne(checked, previous ? 'update' : 'insert')
    else if (previous)
      this.store.writeOne(previous, 'delete')
    if (previous) {
      this.adjustCounts(previous, -1)
      if (!checked)
        this.assets.delete(previous.id)
    }
    if (checked) {
      this.assets.set(checked.id, checked)
      this.adjustCounts(checked, 1)
    }
  }

  private select(project: string, id: string) {
    const asset = this.assets.get(id)
    if (!asset || asset.projectId !== project)
      throw new Error('当前项目中没有此示例资产。')
    return asset
  }

  get(project: string, id: string): AssetDetails {
    const asset = this.select(project, id)
    const version = latest(asset)
    return { asset, ...assess(this.manifest(project), version.draft.componentIds, version.basis) }
  }

  overview(project: string, manifest: ComponentManifest | undefined) {
    let assetCount = 0
    let aiAssetCount = 0
    const limit = 5
    const recent: ExampleAsset[] = []
    for (const asset of this.assets.values()) {
      if (asset.projectId !== project)
        continue
      assetCount++
      if (asset.origin === 'ai')
        aiAssetCount++
      // Insert after ties to preserve the stable order of the full list.
      const index = recent.findLastIndex(item => recentFirst(item, asset) <= 0) + 1
      if (index < limit) {
        recent.splice(index, 0, asset)
        if (recent.length > limit)
          recent.pop()
      }
    }
    return { assetCount, aiAssetCount, recentAssets: recent.map(asset => assetSummary(asset, manifest)) }
  }

  list(project: string): AssetSummary[] {
    const manifest = this.manifest(project)
    return this.library.assets.filter(asset => asset.projectId === project).sort(recentFirst).map(asset => assetSummary(asset, manifest))
  }

  search(project: string, query: URLSearchParams): AssetPage {
    const manifest = this.manifest(project)
    const components = new Map(manifest?.components.map(item => [item.id, item.name]))
    const terms = query.get('q')?.toLowerCase().split(/\s+/).filter(Boolean) ?? []
    const [favorite, category, tag, component, validation, origin] = ['favorite', 'category', 'tag', 'component', 'validation', 'origin'].map(key => query.get(key))
    const categories = new Set<string>()
    const tags = new Set<string>()
    const matches: ExampleAsset[] = []

    for (const asset of this.assets.values()) {
      if (asset.projectId !== project)
        continue
      const version = latest(asset)
      const { draft } = version
      if (draft.category)
        categories.add(draft.category)
      for (const name of draft.tags)
        tags.add(name)
      if ((favorite && !draft.favorite) || (origin && origin !== asset.origin)
        || (category && category !== draft.category) || (tag && !draft.tags.includes(tag))
        || (component && !draft.componentIds.includes(component)) || (validation && validation !== version.validation.state)) {
        continue
      }
      if (terms.length) {
        const names = draft.componentIds.map(id => components.get(id) ?? id)
        const metadata = [draft.name, draft.description, draft.category, ...draft.tags, ...names].join(' ').toLowerCase()
        if (!terms.every(term => metadata.includes(term) || draft.files.some(file =>
          file.path.toLowerCase().includes(term) || (file.encoding === 'utf8' && file.content.toLowerCase().includes(term)),
        ))) {
          continue
        }
      }
      matches.push(asset)
    }
    matches.sort(query.get('sort') === 'name'
      ? (a, b) => latest(a).draft.name.localeCompare(latest(b).draft.name) || recentFirst(a, b)
      : recentFirst)

    const result = page(matches, query)
    const items = result.items.map(asset => assetSummary(asset, manifest))
    const ids = new Set(items.flatMap(item => item.componentIds))
    if (component)
      ids.add(component)
    const componentNames = Object.fromEntries([...ids].flatMap((id) => {
      const name = components.get(id)
      return name ? [[id, name]] : []
    }))
    return { ...result, items, categories: [...categories].sort(), tags: [...tags].sort(), componentNames }
  }

  private expected(project: string, id: string, expected: string) {
    const asset = this.select(project, id)
    if (latest(asset).id !== expected)
      throw new Error('此示例已在其他页面修改。请重新打开最新版本后再保存。')
    return asset
  }

  private buildVersion(draft: ExampleDraft, manifest: ComponentManifest | undefined, version: Partial<ExampleVersion> = {}): ExampleVersion {
    const { validation = inspectExample(draft, manifest).validation, ...overrides } = version
    return {
      id: randomUUID(),
      number: 1,
      createdAt: now(),
      source: 'manual',
      draft,
      prompt: null,
      model: null,
      basis: basis(manifest, draft.componentIds),
      validation,
      note: '',
      ...overrides,
    }
  }

  save(project: string, draft: ExampleDraft, options: { id?: string, expected?: string, note?: string, generation?: GenerationProvenance, base?: string } = {}) {
    const prior = options.id ? this.expected(project, options.id, options.expected ?? '') : undefined
    const by = options.base ? prior?.versions.find(version => version.id === options.base) : prior && latest(prior)
    if (options.base && !by)
      throw new Error('编辑所依据的历史版本不存在。')
    const source = options.generation ? 'ai' : 'manual'
    const version = this.buildVersion(exampleDraft.parse(draft), this.manifest(project), {
      number: (prior?.versions.length ?? 0) + 1,
      source,
      prompt: options.generation?.prompt ?? by?.prompt ?? null,
      model: options.generation?.model ?? by?.model ?? null,
      note: options.note ?? '',
      ...(options.generation ? { basis: options.generation.basis } : {}),
    })
    const next: ExampleAsset = prior
      ? { ...prior, updatedAt: version.createdAt, versions: [...prior.versions, version] }
      : {
          id: randomUUID(),
          projectId: project,
          origin: source,
          createdAt: version.createdAt,
          updatedAt: version.createdAt,
          versions: [version],
        }
    this.commitOne(prior, next)
    return this.get(project, next.id)
  }

  restore(project: string, id: string, versionId: string, expected: string) {
    const asset = this.expected(project, id, expected)
    const from = asset.versions.find(version => version.id === versionId)
    if (!from)
      throw new Error('所选历史版本不存在。')
    const version: ExampleVersion = { ...from, id: randomUUID(), number: asset.versions.length + 1, createdAt: now(), source: 'restore', restoredFrom: from.id, note: `恢复 v${from.number}` }
    this.commitOne(asset, { ...asset, versions: [...asset.versions, version], updatedAt: version.createdAt })
    return this.get(project, id)
  }

  validate(project: string, id: string, expected: string) {
    const asset = this.expected(project, id, expected)
    const from = latest(asset)
    const version = this.buildVersion(from.draft, this.manifest(project), { number: from.number + 1, prompt: from.prompt, model: from.model, source: 'validation', note: '使用当前组件索引重新校验' })
    this.commitOne(asset, { ...asset, versions: [...asset.versions, version], updatedAt: version.createdAt })
    return this.get(project, id)
  }

  delete(project: string, id: string, expected: string) {
    this.commitOne(this.expected(project, id, expected))
  }

  check(project: string, draft: ExampleDraft) { return inspectExample(draft, this.manifest(project)) }
  export(project: string, format: ExportFormat, ids?: string[]) {
    const assets = ids ? [...new Set(ids)].map(id => this.select(project, id)) : this.library.assets.filter(item => item.projectId === project)
    return exportLibrary({ formatVersion: ASSET_FORMAT, assets }, format)
  }

  backup() { return exportLibrary(canonical(this.library), 'json') }

  localBackups(directory: string) { return listLocalBackups(directory) }

  backupLocal(directory: string) {
    const current = this.store.read()
    if (libraryHash(current) !== libraryHash(this.library))
      throw new Error('示例库在操作期间发生变化。请重新读取后备份。')
    return createLocalBackup(directory, current)
  }

  restoreLocal(directory: string, id: string, projects: Set<string>, expected: string, commit: boolean) {
    const { library, hash } = readLocalBackup(directory, id)
    return this.mergeBackup(library, `${id}/${hash}`, projects, expected, commit)
  }

  restoreBackup(input: TransferInput, projects: Set<string>, expected: string, commit: boolean) {
    const transfer = readTransfer(input)
    if (!transfer.library)
      throw new Error('恢复示例库需要完整的 JSON 或 ZIP 示例库。')
    return this.mergeBackup(transfer.library, sha256(JSON.stringify(input)), projects, expected, commit)
  }

  private mergeBackup(backup: AssetLibrary, source: string, projects: Set<string>, expected: string, commit: boolean) {
    if (backup.assets.some(asset => !projects.has(asset.projectId)))
      throw new Error('备份包含此工作区未登记的项目。请恢复配套的项目登记文件，或将示例逐个导入项目。')
    const active = this.library
    const fingerprint = sha256(JSON.stringify([libraryHash(active), source]))
    if (commit && expected !== fingerprint)
      throw new Error('当前库或备份在预检后发生变化，请重新预检。')
    const merged = mergeLibraries(active, backup)
    const added = merged.assets.length - active.assets.length
    if (commit)
      this.commit(merged.assets)
    return { fingerprint, incoming: backup.assets.length, added, total: merged.assets.length }
  }

  private prepare(project: string, input: TransferInput) {
    const transfer = readTransfer(input)
    const manifest = this.manifest(project)
    const current = new Set(manifest?.components.map(item => item.id))
    const byName = new Map<string, ExampleAsset[]>()
    for (const asset of this.assets.values()) {
      if (asset.projectId !== project)
        continue
      const name = label(latest(asset).draft.name)
      const matches = byName.get(name) ?? []
      matches.push(asset)
      byName.set(name, matches)
    }
    const createdAt = now()
    const assets = transfer.library
      ? transfer.library.assets
      : transfer.sources.map((group) => {
          const inputDraft = exampleDraft.parse({ name: group.name.slice(0, 180) || '导入源码', description: '', files: group.files, componentIds: [...new Set(group.componentIds)], dependencies: [], tags: [], category: '', favorite: false })
          const observed = inspectExample(inputDraft, manifest, true)
          const draft = { ...inputDraft, componentIds: [...new Set([...inputDraft.componentIds, ...observed.componentIds])], dependencies: observed.dependencies }
          const id = randomUUID()
          const importedFrom = { format: 'source' as const, filename: input.filename, importedAt: createdAt, confidence: 'unverified' as const }
          return { id, projectId: project, origin: 'import' as const, createdAt, updatedAt: createdAt, importedFrom, versions: [this.buildVersion(draft, manifest, { source: 'import', createdAt, validation: observed.validation })] }
        })
    const targets = new Map<string, number>()
    const candidates = assets.map((asset) => {
      const { draft } = latest(asset)
      const exact = this.assets.get(asset.id)
      const matches = exact?.projectId === project ? [exact] : byName.get(label(draft.name)) ?? []
      const existing = matches.length === 1 ? matches[0] : undefined
      if (existing)
        targets.set(existing.id, (targets.get(existing.id) ?? 0) + 1)
      const duplicate = existing && (draftHash(latest(existing).draft) === draftHash(draft)
        && (!transfer.library || JSON.stringify(existing.versions) === JSON.stringify(asset.versions)))
      return { asset, existing, multiple: matches.length > 1, status: !matches.length ? 'new' as const : duplicate ? 'duplicate' as const : 'conflict' as const, missing: draft.componentIds.filter(id => !current.has(id)) }
    })
    const preview: ImportPreview = {
      fingerprint: sha256(JSON.stringify([project, input, libraryHash(this.library), manifest?.extraction.fingerprint])),
      format: transfer.format,
      files: transfer.files,
      examples: assets.length,
      unknown: transfer.unknown,
      added: candidates.filter(item => item.status === 'new').length,
      duplicates: candidates.filter(item => item.status === 'duplicate').length,
      conflicts: candidates.filter(item => item.status === 'conflict').length,
      items: candidates.map(({ asset, existing, multiple, status, missing }) => {
        const { name, componentIds } = latest(asset).draft
        const ambiguity = multiple ? 'multiple-targets' : existing && targets.get(existing.id)! > 1 ? 'shared-target' : undefined
        return { name, status, missing, componentIds, unidentified: componentIds.length === 0, ambiguity }
      }),
    }
    return { preview, candidates, current, manifest }
  }

  preview(project: string, input: TransferInput) { return this.prepare(project, input).preview }

  import(project: string, input: TransferInput, fingerprint: string, strategy: ImportStrategy, associations?: Record<string, string[]>) {
    const { preview, candidates, current, manifest } = this.prepare(project, input)
    if (preview.fingerprint !== fingerprint)
      throw new Error('示例库、文件或组件索引自预检后已变更，需重新预检。')
    if ((strategy === 'overwrite' || strategy === 'version') && preview.items.some(item => item.ambiguity))
      throw new Error('同名示例无法一一匹配。请另存为新示例，或逐项解决冲突后再导入。')
    const assets = new Map(this.assets)
    const updatedAt = now()
    const result = { added: 0, versioned: 0, overwritten: 0, skipped: 0 }
    for (const [index, { asset, existing, status }] of candidates.entries()) {
      if (status !== 'new' && (strategy === 'skip' || (status === 'duplicate' && strategy !== 'new'))) {
        result.skipped++
        continue
      }
      const importedFrom = { format: preview.format, filename: input.filename, originalId: asset.id, originalProjectId: asset.projectId, importedAt: updatedAt, confidence: 'unverified' as const }
      const association = associations?.[String(index)]
      if (association?.some(id => !current.has(id)))
        throw new Error('请选择当前索引存在的关联组件。')
      const version = latest(asset)
      const draft = association ? { ...version.draft, componentIds: [...new Set(association)] } : version.draft
      if (existing && strategy === 'version') {
        const base = assets.get(existing.id)!
        const imported = this.buildVersion(draft, manifest, { number: base.versions.length + 1, source: 'import', prompt: version.prompt, model: version.model, note: `导入 ${input.filename}` })
        assets.set(base.id, { ...base, importedFrom: base.importedFrom ?? importedFrom, updatedAt, versions: [...base.versions, imported] })
        result.versioned++
      }
      else {
        const overwrite = existing && strategy === 'overwrite'
        const id = overwrite ? existing.id : assets.has(asset.id) || strategy === 'new' ? randomUUID() : asset.id
        const rechecked = association ? this.buildVersion(draft, manifest, { prompt: version.prompt, model: version.model, source: 'import', note: '已指定导入示例的组件关联' }) : undefined
        const versions = rechecked ? [...asset.versions, { ...rechecked, number: asset.versions.length + 1 }] : asset.versions
        assets.set(id, { ...asset, id, projectId: project, importedFrom, versions, updatedAt: rechecked?.createdAt ?? asset.updatedAt, origin: preview.format === 'source' ? 'import' : asset.origin })
        if (overwrite)
          result.overwritten++
        else
          result.added++
      }
    }
    this.commit([...assets.values()])
    return result
  }
}
