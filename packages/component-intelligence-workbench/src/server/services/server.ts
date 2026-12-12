import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AssistantEvent, ProjectOverview } from '../../shared/index.js'
import { Buffer } from 'node:buffer'
import { createReadStream, mkdirSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { basename, extname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { openSourceInEditor } from '@moluoxixi/open-in-editor'
import { z } from 'zod'
import { ExampleAssets } from '../../assets/index.js'
import { atomicFile, errorMessage, existingDirectory, guardedPath, inside, isMissing, lockFile } from '../../local/index.js'
import { assetJsonSchema, diagnosticTitle, EXAMPLE_COMPONENT_LIMIT, exampleDraft, exportFormat, importStrategy, isPortablePath, page, TRANSFER_LIMIT, transferInput } from '../../shared/index.js'
import { assistantInput, ComponentAssistant } from './assistant.js'
import { canDeliver, deliveryChange, exportSelectedManifests, selectedComponentExport, syncDocumentation } from './delivery.js'
import { readEditorPreferences, saveEditorPreferences, sourceReference } from './editor-preferences.js'
import { buildGraph } from './graph.js'
import { Projects, projectSettings, recentComponents } from './projects.js'

export interface WorkbenchOptions {
  root: string
  dataDirectory: string
  fileDirectory?: string
  exportDirectory?: string
  documentationDirectory?: string
  initialProjects?: string[]
  scan?: boolean
  port?: number
  env?: Record<string, string | undefined>
}

class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' }
const uuid = z.uuid()
const assetAction = z.strictObject({ expected: uuid })
const saveAsset = z.strictObject({ draft: exampleDraft, id: uuid.optional(), expected: uuid.optional(), note: z.string().max(500).optional(), token: uuid.optional(), base: uuid.optional() })
const transfer = z.strictObject({ input: transferInput, fingerprint: z.string().length(64).optional(), strategy: importStrategy.optional(), associations: z.record(z.string().regex(/^\d+$/), z.array(z.string().max(1200)).max(EXAMPLE_COMPONENT_LIMIT)).optional() })
const recovery = z.strictObject({ fingerprint: z.string().length(64).optional(), commit: z.boolean().default(false) })
const backup = recovery.extend({ input: transferInput })
const localBackup = recovery.extend({ id: uuid })
const exportBody = z.strictObject({ ids: z.array(uuid).max(2000).optional(), format: exportFormat, saveTo: z.string().max(500).optional() })
const modelError = new HttpError(503, '本地服务尚未配置 AI。请设置模型环境变量后重启。')
const storageFailureCodes = new Set(['EACCES', 'EPERM', 'EISDIR', 'ENOTDIR', 'EIO', 'ENOSPC', 'EROFS', 'ERR_SQLITE_ERROR'])

function sendJson(response: ServerResponse, value: unknown, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify(value))
}

async function readJson(request: IncomingMessage, limit = 1024 * 1024): Promise<unknown> {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json')
    throw new HttpError(415, '请求需使用 JSON。')
  if (Number(request.headers['content-length']) > limit)
    throw new HttpError(413, '上传内容超过本地服务大小限制。')
  const chunks: Buffer[] = []
  let size = 0
  const data = await new Promise<Buffer>((resolve, reject) => {
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size <= limit)
        chunks.push(chunk)
      else
        reject(new HttpError(413, '上传内容超过本地服务大小限制。'))
    })
    request.once('end', () => resolve(Buffer.concat(chunks)))
    request.once('error', reject)
    request.once('aborted', () => reject(new HttpError(400, '请求中断。')))
  })
  try {
    return JSON.parse(data.toString('utf8'))
  }
  catch {
    throw new HttpError(400, '请求不是有效的 JSON。')
  }
}
const bodyLimit = Math.ceil(TRANSFER_LIMIT * 1.45) + 1024 * 1024

function openDirectory(raw: string) {
  mkdirSync(raw, { recursive: true, mode: 0o700 })
  return existingDirectory(raw)
}

function textMatcher(input: string | null) {
  const terms = input?.trim().toLowerCase().split(/\s+/).filter(Boolean) ?? []
  return (items: string[]) => terms.every(term => items.some(item => item.toLowerCase().includes(term)))
}

export async function startWorkbench(options: WorkbenchOptions) {
  const data = openDirectory(options.dataDirectory)
  const unlock = lockFile(guardedPath(data, 'workbench.lock', false), '此数据目录已由另一个 Component Intelligence 进程使用。')
  let cleanup: (() => Promise<void>) | undefined
  try {
    const projects = new Projects(options.root, data)
    const fileDirectory = options.fileDirectory ? openDirectory(options.fileDirectory) : guardedPath(data, 'files')
    const exportDirectory = options.exportDirectory ? openDirectory(options.exportDirectory) : openDirectory(guardedPath(data, 'exports'))
    const documentationDirectory = options.documentationDirectory ? existingDirectory(options.documentationDirectory) : undefined
    const assets = new ExampleAssets(data, fileDirectory, project => projects.info(project) ? projects.view(project).manifest : undefined)
    let closed = false
    cleanup = async () => {
      if (closed)
        return
      closed = true
      try {
        await projects.close()
        assets.close()
      }
      finally {
        unlock()
      }
    }
    const updateScanDirectories = () => projects.setFileDirectories([join(data, 'files'), ...assets.fileDirectories()])
    updateScanDirectories()
    const assistant = new ComponentAssistant(options.env ?? process.env, projects, (id, asset) => assets.get(id, asset))
    const origins = (host: string, origin?: string) => /^(?:127\.0\.0\.1|localhost):\d+$/.test(host) && (!origin || origin === `http://${host}`)
    const web = fileURLToPath(new URL('../../../web/', import.meta.url))
    const entryFile = () => guardedPath(web, 'index.html', false)
    if (!statSync(entryFile()).isFile())
      throw new Error('工作台前端入口不存在，请重新构建。')

    function fileTarget(path: string) {
      const destination = resolve(data, path)
      const boundary = [data, projects.root, fileDirectory].find(root => inside(root, destination))
      if (!boundary || destination === projects.root || destination === data)
        throw new HttpError(403, '仅可在本地服务允许的目录中建立文件库。外部目录需要通过 --file-directory 预先授权。')
      return guardedPath(boundary, destination)
    }

    function exported(response: ServerResponse, entry: { filename: string, type: string, data: Uint8Array }, saveTo?: string) {
      if (saveTo) {
        if (!isPortablePath(saveTo))
          throw new HttpError(400, '导出目录必须是安全的相对路径。')
        const folder = guardedPath(exportDirectory, saveTo)
        mkdirSync(folder, { recursive: true, mode: 0o700 })
        const destination = guardedPath(folder, entry.filename, false)
        try {
          atomicFile(destination, entry.data, true)
        }
        catch (error) {
          if (error instanceof Error && 'code' in error && error.code === 'EEXIST')
            throw new HttpError(409, '本地已存在同名文件，请选择另一个导出目录。')
          throw error
        }
        sendJson(response, { path: destination, bytes: entry.data.length })
        return
      }
      response.writeHead(200, { 'Content-Type': entry.type, 'Content-Disposition': `attachment; filename="${entry.filename}"`, 'Cache-Control': 'no-store' })
      response.end(entry.data)
    }

    const server = createServer(async (request, response) => {
      response.setHeader('X-Content-Type-Options', 'nosniff')
      response.setHeader('Referrer-Policy', 'no-referrer')
      response.setHeader('X-Frame-Options', 'DENY')
      response.setHeader('Content-Security-Policy', 'default-src \'self\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data: blob:; font-src \'self\' data:; connect-src \'self\'; object-src \'none\'; frame-ancestors \'none\'; base-uri \'none\'; form-action \'self\'')
      const method = request.method
      try {
        if (!origins(request.headers.host ?? '', request.headers.origin) || request.headers['sec-fetch-site'] === 'cross-site')
          throw new HttpError(403, '只接受本地工作台的同源请求。')
        const url = new URL(request.url ?? '/', 'http://localhost')
        const query = url.searchParams
        if (!url.pathname.startsWith('/api/')) {
          if (method !== 'GET' && method !== 'HEAD')
            throw new HttpError(405, '此路径只支持读取。')
          if (url.pathname.startsWith('/assets/')) {
            const name = decodeURIComponent(url.pathname.slice(8))
            if (name !== basename(name) || !isPortablePath(name))
              throw new HttpError(404, '资源不存在。')
            const file = guardedPath(web, `assets/${name}`, false)
            if (!statSync(file).isFile())
              throw new HttpError(404, '资源不存在。')
            response.writeHead(200, { 'Content-Type': MIME[extname(name)] ?? 'application/octet-stream', 'Cache-Control': 'public, max-age=31536000, immutable' })
            if (method === 'HEAD')
              response.end()
            else
              createReadStream(file).on('error', () => response.destroy()).pipe(response)
          }
          else {
            // A running server can outlive a Vite build. Re-read the small entry
            // document on navigation so it always points to the current hashed files.
            let entry: Buffer
            try {
              entry = readFileSync(entryFile())
            }
            catch (error) {
              if (isMissing(error))
                throw new HttpError(503, '工作台资源暂时不可用，请在构建完成后刷新页面。')
              throw error
            }
            response.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' })
            response.end(method === 'HEAD' ? undefined : entry)
          }
          return
        }
        if (request.headers['x-component-intelligence'] !== '1')
          throw new HttpError(403, '缺少本地工作台请求标识。')
        if (method !== 'GET' && method !== 'POST' && method !== 'DELETE')
          throw new HttpError(405, '不支持此请求方式。')
        const [section, key, action, arg, extra, trailing] = url.pathname.slice(5).split('/').map(decodeURIComponent)
        if (trailing !== undefined)
          throw new HttpError(404, '接口不存在。')
        if (section === 'asset-schema' && !key && method === 'GET')
          return sendJson(response, assetJsonSchema())
        if (section === 'models' && !key && method === 'GET')
          return sendJson(response, await assistant.models(query.get('refresh') === '1'))
        if (section === 'editor-settings' && !key) {
          if (method === 'GET')
            return sendJson(response, readEditorPreferences(data))
          if (method === 'POST')
            return sendJson(response, saveEditorPreferences(data, await readJson(request)))
        }
        if (section === 'storage' && action === undefined) {
          if (!key && method === 'GET')
            return sendJson(response, { ...assets.storage(), exportDirectory, aiConfigured: assistant.configured() })
          if (!key && method === 'POST') {
            const body = z.strictObject({ mode: z.enum(['sqlite', 'files']), path: z.string().trim().min(1).max(800).optional() }).parse(await readJson(request))
            const storage = assets.switch(body.mode, body.path ? fileTarget(body.path) : undefined)
            updateScanDirectories()
            return sendJson(response, storage)
          }
          if (key === 'backup' && method === 'GET')
            return exported(response, assets.backup())
          if (key === 'backup-local' && method === 'GET')
            return sendJson(response, assets.localBackups(exportDirectory))
          if (key === 'backup-local' && method === 'POST') {
            z.strictObject({}).parse(await readJson(request))
            return sendJson(response, assets.backupLocal(exportDirectory), 201)
          }
          if ((key === 'restore' || key === 'restore-local') && method === 'POST') {
            if (key === 'restore-local') {
              const { id, fingerprint, commit } = localBackup.parse(await readJson(request))
              return sendJson(response, assets.restoreLocal(exportDirectory, id, projects.registeredIds(), fingerprint ?? '', commit))
            }
            const { input, fingerprint, commit } = backup.parse(await readJson(request, bodyLimit))
            return sendJson(response, assets.restoreBackup(input, projects.registeredIds(), fingerprint ?? '', commit))
          }
        }
        if (section !== 'projects')
          throw new HttpError(404, '接口不存在。')
        if (!key && method === 'GET')
          return sendJson(response, projects.list())
        if (!key && method === 'POST')
          return sendJson(response, projects.upsert(projectSettings.parse(await readJson(request))), 201)
        if (key === 'preflight' && !action && method === 'POST') {
          const { directory } = projectSettings.parse(await readJson(request))
          return sendJson(response, projects.preflight(directory))
        }
        const registered = projects.byId(key)
        if (action === 'components' && arg === 'names' && !extra && method === 'POST') {
          const ids = exampleDraft.shape.componentIds.parse(await readJson(request))
          return sendJson(response, projects.componentNames(key, ids))
        }
        if (action === 'settings' && !arg && method === 'POST')
          return sendJson(response, projects.upsert(projectSettings.parse(await readJson(request)), key))
        if (action === 'open-editor' && !arg && method === 'POST') {
          const reference = sourceReference.parse(await readJson(request))
          const { evidence: { source }, directory } = projects.evidence(key, reference)
          const file = guardedPath(projects.root, resolve(projects.root, directory, source.path), false)
          const { line, column } = source.start
          const { order } = readEditorPreferences(data)
          const editor = await openSourceInEditor({ file, line, column }, { order, env: options.env })
          if (!editor)
            throw new HttpError(503, '未能启动配置中的编辑器。请检查本机安装，或在「项目配置 → 源码跳转」调整顺序。')
          return sendJson(response, { editor })
        }
        if (action === 'overview' && !arg && method === 'GET') {
          const info = projects.info(key)
          const manifest = info ? projects.view(key).manifest : undefined
          const history = projects.history(key)
          const value: ProjectOverview = {
            registration: registered,
            preflight: projects.indexError(key) ? undefined : projects.preflight(registered.directory, manifest),
            indexError: projects.indexError(key),
            info,
            history,
            ...assets.overview(key, manifest),
            publicComponents: manifest?.components.filter(item => item.visibility === 'public').length ?? 0,
            diagnostics: manifest?.diagnostics.slice(0, 5) ?? [],
            recentComponents: recentComponents(history.find(job => job.result && job.result.changes.mode !== 'unchanged'), manifest?.components ?? []),
            delivery: { ...projects.delivery(key), connected: Boolean(documentationDirectory) },
          }
          return sendJson(response, value)
        }
        if (action === 'delivery' && !arg && method === 'POST') {
          const choice = deliveryChange.parse(await readJson(request))
          const { components } = projects.view(key).manifest
          if (choice.kind === 'component') {
            if (!canDeliver(components.find(item => item.id === choice.id)))
              throw new HttpError(400, '请先确认此组件有公开导出入口。')
          }
          else {
            const { asset } = assets.get(key, choice.id)
            if (choice.version) {
              const version = asset.versions.find(item => item.id === choice.version)
              const associations = new Set(version?.draft.componentIds)
              if (!components.some(item => associations.has(item.id) && canDeliver(item)))
                throw new HttpError(400, '该版本需要至少关联一个有公开导出入口的组件。')
            }
          }
          return sendJson(response, projects.setDelivery(key, choice))
        }
        if (action === 'delivery' && arg === 'sync' && !extra && method === 'POST') {
          if (!documentationDirectory)
            throw new HttpError(409, '当前服务未连接组件库文档。')
          const { components } = selectedComponentExport.parse(await readJson(request))
          return sendJson(response, syncDocumentation(projects, assets, key, components, documentationDirectory))
        }
        if (action === 'manifest' && arg === 'selection' && !extra && method === 'POST') {
          const { components } = selectedComponentExport.parse(await readJson(request))
          return exported(response, exportSelectedManifests(projects, key, components))
        }
        if (action === 'scan' && !arg && method === 'POST') {
          const { force } = z.strictObject({ force: z.boolean().default(false) }).parse(await readJson(request))
          return sendJson(response, projects.scan(key, force), 202)
        }
        if (action === 'assets') {
          if (method === 'GET') {
            if (arg)
              return sendJson(response, assets.get(key, uuid.parse(arg)))
            return sendJson(response, assets.search(key, query))
          }
          if (method === 'POST' && arg === 'export') {
            const { ids, format, saveTo } = exportBody.parse(await readJson(request))
            return exported(response, assets.export(key, format, ids), saveTo)
          }
          if (method === 'POST' && (arg === 'preview' || arg === 'import')) {
            const { input, fingerprint, strategy, associations } = transfer.parse(await readJson(request, bodyLimit))
            if (arg === 'preview')
              return sendJson(response, assets.preview(key, input))
            if (!fingerprint || !strategy)
              throw new HttpError(400, '导入前需执行预检并选择处理方式。')
            return sendJson(response, assets.import(key, input, fingerprint, strategy, associations))
          }
          if (method === 'POST' && arg === 'check')
            return sendJson(response, assets.check(key, exampleDraft.parse(await readJson(request, bodyLimit))))
          if (method === 'POST' && !arg) {
            const { draft, token, ...body } = saveAsset.parse(await readJson(request, bodyLimit))
            const saved = assets.save(key, draft, { ...body, generation: token ? assistant.provenance(key, token) : undefined })
            if (token)
              assistant.consumed(token)
            return sendJson(response, saved, 201)
          }
          if (arg && method === 'POST' && extra === 'validate') {
            const { expected } = assetAction.parse(await readJson(request))
            return sendJson(response, assets.validate(key, uuid.parse(arg), expected))
          }
          if (arg && method === 'POST' && extra === 'restore') {
            const { expected, version } = assetAction.extend({ version: uuid }).parse(await readJson(request))
            return sendJson(response, assets.restore(key, uuid.parse(arg), version, expected))
          }
          if (arg && method === 'DELETE' && !extra) {
            const { expected } = assetAction.parse(await readJson(request))
            assets.delete(key, uuid.parse(arg), expected)
            return sendJson(response, { deleted: true })
          }
          throw new HttpError(404, '示例资产接口不存在。')
        }
        if (action === 'chat' && !arg && method === 'POST') {
          if (!assistant.configured())
            throw modelError
          const input = assistantInput.parse(await readJson(request, 3_000_000))
          const abort = new AbortController()
          response.on('close', () => abort.abort())
          response.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' })
          response.flushHeaders()
          const send = (event: AssistantEvent) => {
            if (!response.destroyed)
              response.write(`${JSON.stringify(event)}\n`)
          }
          await assistant.chat(key, input, send, AbortSignal.any([abort.signal, AbortSignal.timeout(150_000)]))
          response.end()
          return
        }
        if (method !== 'GET')
          throw new HttpError(404, '接口不存在。')
        const { core, directory } = projects.service(key)
        const matches = textMatcher(query.get('q'))
        switch (action) {
          case 'components': {
            const selections = assets.selectedVersions(key, projects.delivery(key).exampleVersions)
            return sendJson(response, projects.components(key, query, assets.componentCounts(key), selections))
          }
          case 'component': {
            const detail = core.getComponent(arg, directory)
            const selected = assets.selectedVersions(key, projects.delivery(key).exampleVersions).get(detail.component.id)
            return sendJson(response, {
              ...detail,
              diagnostics: projects.view(key).diagnostics.filter(issue => issue.componentId === detail.component.id),
              savedExamples: assets.componentCounts(key).get(detail.component.id) ?? 0,
              selectedVersions: selected?.map(({ id, version }) => ({
                id,
                version: version.id,
                number: version.number,
                name: version.draft.name,
              })) ?? [],
            })
          }
          case 'type': return sendJson(response, core.getTypeDefinition(arg, directory))
          case 'relations': {
            const relationships = core.getRelations(arg, directory)
            const ids = [...relationships.dependencies.map(link => link.to), ...relationships.referencedBy.map(link => link.from)]
            return sendJson(response, { ...relationships, componentNames: projects.componentNames(key, ids) })
          }
          case 'example': return sendJson(response, core.getExample(arg, extra, directory))
          case 'evidence': return sendJson(response, projects.evidence(key, { path: query.get('path') ?? '', start: Number(query.get('start')), end: Number(query.get('end')) }).evidence)
          case 'types': return sendJson(response, page(projects.view(key).types.filter(item => (!query.get('kind') || query.get('kind') === item.kind) && matches([item.name, item.description ?? '', item.source.path])), query))
          case 'examples': return sendJson(response, page(projects.view(key).examples.filter(item => (!query.get('kind') || query.get('kind') === item.kind) && (!query.get('component') || query.get('component') === item.componentId) && (!query.get('composition') || item.composedWith.length) && matches([item.binding, item.componentName, item.source.path])), query))
          case 'graph': return sendJson(response, buildGraph(projects.view(key).manifest, query.get('root'), new Set(query.getAll('kind')), query.get('depth') === '2' ? 2 : 1, query.get('scope') === 'components'))
          case 'diagnostics': {
            const severity = query.get('severity')
            const issues = projects.view(key).diagnostics.filter(item => (!severity || item.severity === severity)
              && matches([item.code, item.message, diagnosticTitle(item.code) ?? '', item.componentName ?? '', item.declaration ?? '', item.source?.path ?? '']))
            return sendJson(response, page(issues, query))
          }
          case 'manifest': {
            const exported = core.exportManifest(directory, arg)
            return response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="${exported.filename}"`, 'Cache-Control': 'no-store' }).end(exported.json)
          }
          default: throw new HttpError(404, '知识查询接口不存在。')
        }
      }
      catch (error) {
        if (response.headersSent) {
          response.end()
          return
        }
        if (error instanceof z.ZodError) {
          sendJson(response, { error: error.issues.slice(0, 5).map(issue => `${issue.path.join('.') || '输入'} · ${issue.message}`).join('\n') }, 400)
          return
        }
        const code = error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : undefined
        if (code && storageFailureCodes.has(code)) {
          sendJson(response, { error: '本地存储访问失败。请检查目录权限和磁盘空间后重试。' }, 500)
          return
        }
        const message = errorMessage(error)
        const status = error instanceof HttpError
          ? error.status
          : isMissing(error) || /Unknown |未登记|没有此示例/.test(message)
            ? 404
            : code === 'EEXIST' || /已变更|发生变化|已在其他|正在运行/.test(message) ? 409 : /Project (?:is|resolves) outside|必须位于本地服务|超出本地服务|受限位置|符号链接/.test(message) ? 403 : 400
        sendJson(response, { error: message }, status)
      }
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(options.port ?? 4317, '127.0.0.1', () => {
        server.off('error', reject)
        resolve()
      })
    })
    const address = server.address()
    if (!address || typeof address === 'string')
      throw new Error('本地服务无法取得监听地址。')
    try {
      for (const directory of options.initialProjects ?? []) {
        const project = projects.upsert({ directory, excludes: [] })
        if (options.scan && !projects.busy(project.id) && !projects.info(project.id))
          projects.scan(project.id, true)
      }
    }
    catch (error) {
      server.close()
      throw error
    }
    return {
      url: `http://127.0.0.1:${address.port}`,
      async close() {
        await new Promise<void>((resolve, reject) => {
          server.close(error => error ? reject(error) : resolve())
          server.closeAllConnections()
        })
        await cleanup!()
      },
    }
  }
  catch (error) {
    if (cleanup)
      await cleanup()
    else
      unlock()
    throw error
  }
}
