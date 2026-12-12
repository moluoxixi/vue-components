import type { ComponentManifest, ComponentRecord, KnowledgeOptions, SourceRange } from '@moluoxixi/ai-doc-assistant'
import type { ComponentPage, DeliveryChoice, DeliveryPreferences, DiagnosticEntry, ProjectList, RealExampleSummary, RegisteredProject, ScanJob, ScanPreflight, SourceReference, TypeSummary } from '../../shared/index.js'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { Worker } from 'node:worker_threads'
import { builtInExcludedDirectories, ComponentKnowledge } from '@moluoxixi/ai-doc-assistant'
import { z } from 'zod'
import { atomicFile, errorMessage, existingDirectory, inside, isMissing } from '../../local/index.js'
import { isPortablePath, page } from '../../shared/index.js'
import { scanDirectory, scanEnvironment } from './scan-preflight.js'

const excludedPaths = z.array(z.string().refine(isPortablePath, '请填写相对于项目的目录，每行一个，不含上级路径。')).max(100)
export const projectSettings = z.strictObject({ directory: z.string().trim().min(1, '请填写项目目录。').max(1000), name: z.string().trim().max(100).optional(), excludes: excludedPaths.optional() })
const storedProject = projectSettings.extend({ id: z.uuid(), name: z.string().min(1), excludes: excludedPaths.default([]) })
const deliveryPreferences = z.strictObject({ excludedComponents: z.array(z.string().min(1).max(1200)), exampleVersions: z.record(z.uuid(), z.uuid()) })
const inventory = z.strictObject({ projects: z.array(storedProject), history: z.record(z.uuid(), z.array(z.custom<ScanJob>(job => Boolean(job && typeof job === 'object' && 'startedAt' in job && 'status' in job)))), delivery: z.record(z.uuid(), deliveryPreferences).default({}) })
// Asset counts change independently of the source index and must never be cached in it.
type IndexedSummary = Omit<ComponentPage['items'][number], 'savedExamples' | 'documentationExamples'>
interface ProjectView { manifest: ComponentManifest, diagnostics: DiagnosticEntry[], summaries: IndexedSummary[], directories: string[], types: TypeSummary[], examples: RealExampleSummary[], evidence?: Map<string, SourceRange> }

function apiSize(item: IndexedSummary) {
  return item.props + item.events + item.slots + item.exposed
}

export const rangeKey = (path: string, start: number, end: number) => JSON.stringify([path, start, end])
// Resolve display labels from source ranges, never from human-readable messages.
function indexedDiagnostics(manifest: ComponentManifest): DiagnosticEntry[] {
  if (!manifest.diagnostics.length)
    return []
  const components = new Map(manifest.components.map(component => [component.id, component]))
  const definitions = new Map(manifest.types.map(type => [type.id, type]))
  return manifest.diagnostics.map((issue) => {
    const component = issue.componentId && components.get(issue.componentId)
    if (!component)
      return issue
    const entry: DiagnosticEntry = { ...issue, componentName: component.name }
    const source = issue.source
    if (!source || issue.code !== 'TYPE_STRUCTURE_LIMIT')
      return entry
    const atSource = (value?: SourceRange) => value?.path === source.path && value.start.offset === source.start.offset && value.end.offset === source.end.offset
    const matches: string[] = []
    for (const group of ['props', 'events', 'slots', 'exposed'] as const) {
      for (const member of component[group]) {
        if (member.source.some(atSource))
          matches.push(`${group}.${member.name}`)
      }
    }
    if (!matches.length) {
      for (const id of component.types) {
        const type = definitions.get(id)
        if (type) {
          for (const field of type.fields) {
            if (atSource(field.source))
              matches.push(`${type.name}.${field.name}`)
          }
        }
      }
    }
    if (matches.length === 1)
      entry.declaration = matches[0]
    return entry
  })
}

export class Projects {
  private readonly registryPath: string
  private readonly cacheDirectory: string
  private readonly data: z.infer<typeof inventory>
  private readonly views = new Map<string, ProjectView>()
  private readonly services = new Map<string, ComponentKnowledge>()
  private readonly indexErrors = new Map<string, string>()
  private readonly workers = new Map<string, Worker>()
  private readonly queued = new Map<string, ScanJob>()
  private closing = false
  private managed: string[] = []
  readonly root: string

  constructor(root: string, data: string) {
    this.root = existingDirectory(root)
    this.registryPath = join(data, 'projects.json')
    this.cacheDirectory = join(data, 'indices')
    try {
      this.data = inventory.parse(JSON.parse(readFileSync(this.registryPath, 'utf8')))
    }
    catch (error) {
      if (!isMissing(error))
        throw error
      this.data = { projects: [], history: {}, delivery: {} }
    }
    for (const list of Object.values(this.data.history)) {
      for (const item of list.filter(job => job.status === 'running' || job.status === 'queued')) {
        item.status = 'failed'
        item.finishedAt = new Date().toISOString()
        item.error = '上次本地服务在扫描结束前关闭。请刷新索引。'
      }
    }
  }

  private persist() { atomicFile(this.registryPath, `${JSON.stringify(this.data, null, 2)}\n`) }
  private automaticExcludes(directory: string, managed = this.managed) {
    const project = resolve(this.root, directory)
    return managed.filter(path => inside(project, path) && project !== path).map(path => relative(project, path).split(sep).join('/'))
  }

  private options(project: RegisteredProject, managed = this.managed): KnowledgeOptions {
    const automatic = this.automaticExcludes(project.directory, managed).filter(path => !project.excludes.some(parent => path.startsWith(`${parent}/`)))
    return { root: this.root, cacheDirectory: this.cacheDirectory, excludeDirectories: [...new Set([...project.excludes, ...automatic])].sort() }
  }

  setFileDirectories(directories: string[]) {
    // File stores can share a parent with source files. Only objects/ holds
    // generated source, and history can retain several independent mirrors.
    const paths = [this.cacheDirectory, ...directories.filter(isAbsolute).map(path => join(path, 'objects'))]
    const next = [...new Set(paths.filter(path => inside(this.root, path) && !relative(this.root, path).split(sep).some(part => part.startsWith('.'))))]
    const changed = this.data.projects.filter(project =>
      JSON.stringify(this.options(project).excludeDirectories) !== JSON.stringify(this.options(project, next).excludeDirectories)
      || next.some(path => inside(path, resolve(this.root, project.directory))),
    )
    const indexed = changed.filter(project => this.info(project.id))
    this.managed = next
    for (const { id } of changed) {
      this.services.delete(id)
      this.views.delete(id)
    }
    for (const { id } of indexed) {
      if (!this.busy(id) && !this.info(id) && !this.indexError(id))
        this.scan(id, true)
    }
  }

  list(): ProjectList {
    return { root: this.root, projects: this.data.projects.map(project => ({ ...project, indexed: this.info(project.id) !== null })), excludedDirectories: [...builtInExcludedDirectories] }
  }

  registeredIds() {
    return new Set(this.data.projects.map(project => project.id))
  }

  byId(id: string) {
    const target = this.data.projects.find(project => project.id === id)
    if (!target)
      throw new Error('项目未登记，请在项目配置中添加扫描目录。')
    return target
  }

  private projectDirectory(input: string) {
    const actual = scanDirectory(this.root, input)
    const parts = relative(this.root, actual).split(sep)
    if (!inside(this.root, actual) || parts.some(part => part.startsWith('.') || (builtInExcludedDirectories as readonly string[]).includes(part)))
      throw new Error('项目目录解析到受限位置。')
    if (this.managed.some(path => inside(path, actual)))
      throw new Error('扫描目录位于示例库或索引缓存的受限位置。请选择项目源码目录。')
    return parts.join('/') || '.'
  }

  preflight(input: string, manifest?: ComponentManifest): ScanPreflight {
    const directory = this.projectDirectory(input)
    return {
      root: this.root,
      directory,
      ...scanEnvironment(this.root, resolve(this.root, directory)),
      unresolvedVue: manifest?.diagnostics.filter(item => item.code === 'VUE_TYPES_UNAVAILABLE').length ?? 0,
      automaticExcludes: this.automaticExcludes(directory),
    }
  }

  upsert(input: z.infer<typeof projectSettings>, id?: string) {
    const directory = this.projectDirectory(input.directory)
    const prior = id ? this.byId(id) : this.data.projects.find(project => project.directory === directory)
    if (prior && !id)
      return prior
    if (prior && this.busy(prior.id))
      throw new Error('请在扫描完成后修改项目配置。')
    if (prior && prior.directory !== directory)
      throw new Error('请将不同的扫描目录添加为新项目，以保留原项目的示例关联。')
    const project: RegisteredProject = { id: prior?.id ?? randomUUID(), directory, name: input.name || prior?.name || basename(resolve(this.root, directory)), excludes: [...new Set(input.excludes ?? prior?.excludes)].sort() }
    const previous = this.data.projects
    this.data.projects = prior ? previous.map(item => item.id === prior.id ? project : item) : [...previous, project]
    try {
      this.persist()
    }
    catch (error) {
      this.data.projects = previous
      throw error
    }
    this.services.delete(project.id)
    this.views.delete(project.id)
    return project
  }

  service(id: string) {
    const registration = this.byId(id)
    this.projectDirectory(registration.directory)
    let core = this.services.get(id)
    if (!core) {
      core = new ComponentKnowledge(this.options(registration))
      this.services.set(id, core)
    }
    return { core, directory: registration.directory }
  }

  info(id: string) {
    try {
      const { core, directory } = this.service(id)
      const info = core.getProjectInfo(directory)
      this.indexErrors.delete(id)
      return info
    }
    catch (error) {
      const message = errorMessage(error)
      if (/no valid index/i.test(message)) {
        this.indexErrors.delete(id)
        return null
      }
      if (/Project directory does not exist|Not a project directory|Project resolves outside|excluded directory|受限位置|扫描目录不存在|请选择一个存在的目录|必须位于本地服务/i.test(message)) {
        this.indexErrors.set(id, message)
        return null
      }
      throw error
    }
  }

  indexError(id: string) { return this.indexErrors.get(id) }

  history(id: string) {
    this.byId(id)
    return this.data.history[id] ?? []
  }

  delivery(id: string): DeliveryPreferences {
    return this.data.delivery[id] ?? { excludedComponents: [], exampleVersions: {} }
  }

  setDelivery(id: string, choice: DeliveryChoice): DeliveryPreferences {
    const previous = this.data.delivery
    const current = this.delivery(id)
    const excluded = new Set(current.excludedComponents)
    const versions = { ...current.exampleVersions }
    if (choice.kind === 'component') {
      if (choice.provided)
        excluded.delete(choice.id)
      else
        excluded.add(choice.id)
    }
    else if (choice.version) {
      versions[choice.id] = choice.version
    }
    else {
      delete versions[choice.id]
    }
    const next = { excludedComponents: [...excluded], exampleVersions: versions }
    this.data.delivery = { ...previous, [id]: next }
    try {
      this.persist()
    }
    catch (error) {
      this.data.delivery = previous
      throw error
    }
    return next
  }

  busy(id: string) {
    return this.workers.has(id) || this.queued.has(id)
  }

  scan(id: string, force: boolean) {
    const registration = this.byId(id)
    this.projectDirectory(registration.directory)
    if (this.closing)
      throw new Error('本地服务正在关闭。请在重启后重新扫描。')
    if (this.busy(id))
      throw new Error('此项目已有扫描任务正在运行或排队。')
    const job: ScanJob = { id: randomUUID(), mode: force ? 'full' : 'incremental', status: 'queued', startedAt: new Date().toISOString() }
    const previous = this.data.history[id]
    this.data.history[id] = [job, ...(previous ?? [])].slice(0, 25)
    try {
      this.persist()
    }
    catch (error) {
      if (previous)
        this.data.history[id] = previous
      else
        delete this.data.history[id]
      throw error
    }
    this.queued.set(id, job)
    this.dispatch()
    return job
  }

  private dispatch() {
    for (const [id, job] of this.queued) {
      if (this.closing || this.workers.size >= 2)
        break
      this.queued.delete(id)
      const registration = this.byId(id)
      const options = this.options(registration)
      const directory = registration.directory
      job.status = 'running'
      job.startedAt = new Date().toISOString()
      job.progress = { phase: 'inventory' }
      try {
        this.projectDirectory(directory)
        this.persist()
        const worker = new Worker(new URL('./scan-worker.js', import.meta.url), { workerData: { options, directory, force: job.mode === 'full' } })
        this.workers.set(id, worker)
        let outcome: Pick<ScanJob, 'error' | 'result'> | undefined
        worker.on('message', (message: Pick<ScanJob, 'progress' | 'error' | 'result'>) => {
          if (message.progress)
            job.progress = message.progress
          else
            outcome = message
        })
        worker.once('error', (error) => {
          outcome = { error: errorMessage(error) }
        })
        // Release a slot only once the worker has actually exited.
        worker.once('exit', (code) => {
          this.workers.delete(id)
          if (this.closing) {
            this.finish(id, job, { error: '本地服务已关闭。请在重启后重新扫描。' })
            return
          }
          // A storage migration may have changed this project's exclusions
          // while the worker was running. Do not publish its obsolete result.
          if (JSON.stringify(options.excludeDirectories) !== JSON.stringify(this.options(registration).excludeDirectories)) {
            job.status = 'queued'
            job.progress = undefined
            this.queued.set(id, job)
          }
          else {
            this.finish(id, job, outcome ?? { error: `扫描进程结束，未返回结果（${code}）。` })
          }
          this.dispatch()
        })
      }
      catch (error) {
        this.finish(id, job, { error: errorMessage(error) })
      }
    }
  }

  private finish(id: string, job: ScanJob, message: Pick<ScanJob, 'error' | 'result'>) {
    Object.assign(job, message, { status: message.result ? 'done' : 'failed', finishedAt: new Date().toISOString(), duration: Date.now() - Date.parse(job.startedAt) })
    if (message.result) {
      this.services.delete(id)
      this.views.delete(id)
    }
    try {
      this.persist()
    }
    catch (error) {
      job.error = `扫描记录写入失败。${errorMessage(error)}`
    }
  }

  async close() {
    this.closing = true
    for (const [id, job] of this.queued)
      this.finish(id, job, { error: '本地服务在排队期间关闭。请在重启后重新扫描。' })
    this.queued.clear()
    await Promise.all([...this.workers.values()].map(worker => worker.terminate()))
  }

  view(id: string) {
    const existing = this.views.get(id)
    if (existing)
      return existing
    const { core, directory } = this.service(id)
    const manifest = core.getManifest(directory)
    const view: ProjectView = {
      manifest,
      diagnostics: indexedDiagnostics(manifest),
      directories: [...new Set(manifest.components.map(item => item.directory))].sort(),
      summaries: manifest.components.map(({ id, name, packageName, description, directory, visibility, format, source, exports, props, events, slots, exposed, examples, extraction }) => ({
        id,
        name,
        packageName,
        description,
        directory,
        visibility,
        format,
        source,
        status: extraction.status,
        props: props.length,
        events: events.length,
        slots: slots.length,
        exposed: exposed.length,
        undocumented: [...props, ...events, ...slots, ...exposed].filter(item => !item.description?.trim()).length,
        examples: examples.length,
        importPaths: [...new Set(exports.flatMap(item => item.importPath ?? []))],
      })),
      types: manifest.types.map(({ id, name, kind, description, source }) => ({ id, name, kind, description, source })),
      examples: manifest.components.flatMap(component => component.examples.map(({ code: _code, ...example }) => ({ ...example, componentId: component.id, componentName: component.name }))),
    }
    this.views.set(id, view)
    return view
  }

  componentNames(project: string, componentIds: string[]): Record<string, string> {
    const ids = new Set(componentIds)
    return Object.fromEntries(this.view(project).summaries.filter(item => ids.has(item.id)).map(item => [item.id, item.name]))
  }

  components(id: string, query: URLSearchParams, assetCounts: ReadonlyMap<string, number>, selections: ReadonlyMap<string, { length: number }>): ComponentPage {
    const { summaries, directories } = this.view(id)
    const search = query.get('q')?.trim()
    let rank: Map<string, number> | undefined
    if (search) {
      const { core, directory } = this.service(id)
      rank = new Map(core.searchComponentIds(search, directory).map((key, index) => [key, index]))
    }
    const filters = (['id', 'directory', 'visibility', 'status', 'format'] as const).map(key => [key, query.get(key)] as const)
    const examples = query.get('examples')
    const saved = query.get('saved')
    const undocumented = query.get('undocumented')
    const delivery = query.get('delivery')
    const excluded = new Set(this.delivery(id).excludedComponents)
    const documentationExamples = (item: IndexedSummary) => item.visibility === 'public' && item.packageName && !excluded.has(item.id)
      ? selections.get(item.id)?.length ?? 0
      : null
    function matchesDelivery(item: IndexedSummary) {
      if (!delivery)
        return true
      const selected = documentationExamples(item)
      return delivery === 'ready' ? Boolean(selected) : delivery === 'missing' ? selected === 0 : selected === null
    }
    const count = (item: IndexedSummary) => assetCounts.get(item.id) ?? 0
    const items = summaries.filter(item => (!rank || rank.has(item.id))
      && filters.every(([key, value]) => !value || item[key] === value)
      && matchesDelivery(item)
      && (!undocumented || (item.undocumented > 0) === (undocumented === 'yes'))
      && (!saved || (count(item) > 0) === (saved === 'yes'))
      && (!examples || (item.examples > 0) === (examples === 'yes')))
    const sort = query.get('sort')
    items.sort((a, b) => {
      if (sort === 'public' && (a.visibility === 'public') !== (b.visibility === 'public'))
        return a.visibility === 'public' ? -1 : 1
      let priority = 0
      if (sort === 'saved')
        priority = count(b) - count(a)
      else if (sort === 'examples')
        priority = b.examples - a.examples
      else if (sort === 'api')
        priority = apiSize(b) - apiSize(a)
      else if (rank && sort !== 'name')
        priority = (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0)
      return priority || a.name.localeCompare(b.name)
    })
    const result = page(items, query)
    return {
      ...result,
      items: result.items.map(item => ({ ...item, savedExamples: count(item), documentationExamples: documentationExamples(item) })),
      directories,
    }
  }

  evidence(id: string, reference: SourceReference) {
    const view = this.view(id)
    if (!view.evidence) {
      const all = new Map<string, SourceRange>()
      function visit(value: unknown) {
        if (!value || typeof value !== 'object')
          return
        if ('path' in value && 'start' in value && 'end' in value) {
          const item = value as SourceRange
          all.set(rangeKey(item.path, item.start.offset, item.end.offset), item)
        }
        else {
          Object.values(value).forEach(visit)
        }
      }
      visit(view.manifest)
      view.evidence = all
    }
    const key = rangeKey(reference.path, reference.start, reference.end)
    const source = view.evidence.get(key)
    if (!source)
      throw new Error('当前索引中没有这个源码证据。')
    const { core, directory } = this.service(id)
    return { evidence: core.getSourceEvidence(source, directory), directory }
  }
}

export function recentComponents(job: ScanJob | undefined, components: ComponentRecord[]) {
  const current = new Map(components.map(item => [item.id, item.name]))
  const changes = job?.result?.changes.components
  return (['added', 'updated', 'removed'] as const).flatMap(status => (changes?.[status] ?? []).map(id => ({ id, name: current.get(id) ?? id, status }))).slice(0, 8)
}
