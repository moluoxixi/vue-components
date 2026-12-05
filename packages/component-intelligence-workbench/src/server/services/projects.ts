import type { ComponentManifest, ComponentRecord, KnowledgeOptions, SourceRange } from '@moluoxixi/ai-doc-assistant'
import type { ComponentPage, DeliveryChoice, DeliveryPreferences, Page, ProjectList, RealExampleSummary, RegisteredProject, ScanJob, SourceReference, TypeSummary } from '../../shared/index.js'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename, join, relative, resolve, sep } from 'node:path'
import { Worker } from 'node:worker_threads'
import { builtInExcludedDirectories, ComponentKnowledge } from '@moluoxixi/ai-doc-assistant'
import { z } from 'zod'
import { atomicFile, errorMessage, existingDirectory, inside, isMissing } from '../../local/index.js'
import { isPortablePath } from '../../shared/index.js'

export const projectSettings = z.strictObject({ directory: z.string().trim().min(1).max(1000), name: z.string().trim().max(100).optional(), excludes: z.array(z.string().refine(isPortablePath)).max(100).default([]) })
const storedProject = projectSettings.extend({ id: z.uuid(), name: z.string().min(1) })
const deliveryPreferences = z.strictObject({ excludedComponents: z.array(z.string().min(1).max(1200)), exampleVersions: z.record(z.uuid(), z.uuid()) })
const inventory = z.strictObject({ projects: z.array(storedProject), history: z.record(z.uuid(), z.array(z.custom<ScanJob>(job => Boolean(job && typeof job === 'object' && 'startedAt' in job && 'status' in job)))), delivery: z.record(z.uuid(), deliveryPreferences).default({}) })
interface ProjectView { manifest: ComponentManifest, summaries: ComponentPage['items'], directories: string[], types: TypeSummary[], examples: RealExampleSummary[], evidence?: Map<string, SourceRange> }

export const rangeKey = (path: string, start: number, end: number) => JSON.stringify([path, start, end])
export function pagination(query: URLSearchParams) {
  const offset = Number(query.get('offset') ?? 0)
  const limit = Number(query.get('limit') ?? 24)
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
    throw new Error('分页参数应为非负偏移量和 1–100 条记录。')
  return { offset, limit }
}
export function page<T>(items: T[], query: URLSearchParams): Page<T> {
  const { offset, limit } = pagination(query)
  return { items: items.slice(offset, offset + limit), total: items.length, offset, limit }
}

export class Projects {
  private readonly registryPath: string
  private readonly cacheDirectory: string
  private readonly data: z.infer<typeof inventory>
  private readonly views = new Map<string, ProjectView>()
  private readonly services = new Map<string, ComponentKnowledge>()
  private readonly indexErrors = new Map<string, string>()
  private readonly workers = new Map<string, Worker>()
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
      for (const item of list.filter(job => job.status === 'running')) {
        item.status = 'failed'
        item.finishedAt = new Date().toISOString()
        item.error = '上次本地服务在扫描结束前关闭。请刷新索引。'
      }
    }
  }

  private persist() { atomicFile(this.registryPath, `${JSON.stringify(this.data, null, 2)}\n`) }
  private options(project: RegisteredProject): KnowledgeOptions {
    return { root: this.root, cacheDirectory: this.cacheDirectory, excludeDirectories: project.excludes }
  }

  list(): ProjectList {
    return { root: this.root, projects: this.data.projects.map(project => ({ ...project, indexed: this.info(project.id) !== null })), excludedDirectories: [...builtInExcludedDirectories] }
  }

  byId(id: string) {
    const target = this.data.projects.find(project => project.id === id)
    if (!target)
      throw new Error('项目未登记，请在项目配置中添加扫描目录。')
    return target
  }

  upsert(input: z.infer<typeof projectSettings>, id?: string) {
    const requested = resolve(this.root, input.directory)
    if (!inside(this.root, requested))
      throw new Error('项目目录必须位于本地服务配置的工作区内。')
    const actual = existingDirectory(requested)
    const parts = relative(this.root, actual).split(sep)
    if (!inside(this.root, actual) || parts.some(part => part.startsWith('.') || (builtInExcludedDirectories as readonly string[]).includes(part)))
      throw new Error('项目目录解析到受限位置。')
    const directory = parts.join('/') || '.'
    const prior = id ? this.byId(id) : this.data.projects.find(project => project.directory === directory)
    if (prior && !id)
      return prior
    if (prior && this.workers.has(prior.id))
      throw new Error('请在扫描完成后修改项目配置。')
    if (prior && prior.directory !== directory)
      throw new Error('请将不同的扫描目录添加为新项目，以保留原项目的示例关联。')
    const project: RegisteredProject = { id: prior?.id ?? randomUUID(), directory, name: input.name || prior?.name || basename(actual), excludes: [...new Set(input.excludes)].sort() }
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
    let core = this.services.get(id)
    if (!core) {
      core = new ComponentKnowledge(this.options(registration))
      this.services.set(id, core)
    }
    return { core, directory: registration.directory }
  }

  info(id: string) {
    const { core, directory } = this.service(id)
    try {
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
      if (/Project directory does not exist|Not a project directory|Project resolves outside|excluded directory/i.test(message)) {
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

  scan(id: string, force: boolean) {
    const registration = this.byId(id)
    if (this.workers.has(id))
      throw new Error('此项目已有扫描任务正在运行。')
    if (this.workers.size >= 2)
      throw new Error('两个项目正在扫描。请等待其中一个任务完成。')
    const job: ScanJob = { id: randomUUID(), mode: force ? 'full' : 'incremental', status: 'running', startedAt: new Date().toISOString(), progress: { phase: 'inventory' } }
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
    const terminate = (message: Pick<ScanJob, 'error' | 'result'>) => {
      if (job.status !== 'running')
        return
      Object.assign(job, message, { status: message.result ? 'done' : 'failed', finishedAt: new Date().toISOString(), duration: Date.now() - Date.parse(job.startedAt) })
      this.workers.delete(id)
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
    try {
      const worker = new Worker(new URL('./scan-worker.js', import.meta.url), { workerData: { options: this.options(registration), directory: registration.directory, force } })
      this.workers.set(id, worker)
      worker.on('message', (message: { progress?: ScanJob['progress'] } & Pick<ScanJob, 'error' | 'result'>) => {
        if (message.progress)
          job.progress = message.progress
        else
          terminate(message)
      })
      worker.once('error', error => terminate({ error: errorMessage(error) }))
      worker.once('exit', code => terminate({ error: `扫描进程结束，未返回结果（${code}）。` }))
    }
    catch (error) {
      terminate({ error: errorMessage(error) })
    }
    return job
  }

  async close() {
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
      directories: [...new Set(manifest.components.map(item => item.directory))].sort(),
      summaries: manifest.components.map(({ id, name, packageName, description, directory, visibility, format, source, exports, props, events, slots, examples, extraction }) => ({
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
        examples: examples.length,
        importPaths: [...new Set(exports.flatMap(item => item.importPath ?? []))],
      })),
      types: manifest.types.map(({ id, name, kind, description, source }) => ({ id, name, kind, description, source })),
      examples: manifest.components.flatMap(component => component.examples.map(({ code: _code, ...example }) => ({ ...example, componentId: component.id, componentName: component.name }))),
    }
    this.views.set(id, view)
    return view
  }

  components(id: string, query: URLSearchParams): ComponentPage {
    const { summaries, directories } = this.view(id)
    const search = query.get('q')?.trim()
    let rank: Map<string, number> | undefined
    if (search) {
      const { core, directory } = this.service(id)
      rank = new Map(core.searchComponentIds(search, directory).map((key, index) => [key, index]))
    }
    const filters = (['id', 'directory', 'visibility', 'status', 'format'] as const).map(key => [key, query.get(key)] as const)
    const examples = query.get('examples')
    const items = summaries.filter(item => (!rank || rank.has(item.id))
      && filters.every(([key, value]) => !value || item[key] === value)
      && (!examples || (item.examples > 0) === (examples === 'yes')))
    const sort = query.get('sort')
    items.sort((a, b) => {
      if (sort === 'public' && (a.visibility === 'public') !== (b.visibility === 'public'))
        return a.visibility === 'public' ? -1 : 1
      const priority = sort === 'examples' ? b.examples - a.examples : sort === 'api' ? (b.props + b.events + b.slots) - (a.props + a.events + a.slots) : rank && sort !== 'name' ? (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0) : 0
      return priority || a.name.localeCompare(b.name)
    })
    return { ...page(items, query), directories }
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
