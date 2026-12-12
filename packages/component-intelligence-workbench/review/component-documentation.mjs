import { readdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname } from 'node:path'
import process from 'node:process'
import { Readable } from 'node:stream'

const upstream = 'http://127.0.0.1:4317'
const address = '127.0.0.1:4318'
const web = new URL('../dist/web/', import.meta.url)
const component = 'src/ConfigTable/components/index.vue#default'
const headers = { 'X-Component-Intelligence': '1' }

const mime = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}

async function main() {
  const assetsDirectory = new URL('assets/', web)
  const baselineHtml = await readFile(new URL('index.html', web))
  const baselineAssets = new Map(await Promise.all((await readdir(assetsDirectory, { withFileTypes: true }))
    .filter(entry => entry.isFile())
    .map(async entry => [`/assets/${entry.name}`, await readFile(new URL(entry.name, assetsDirectory))])))
  const projectsResponse = await fetch(`${upstream}/api/projects`, { headers })
  if (!projectsResponse.ok)
    throw new Error(`读取工作台项目失败（HTTP ${projectsResponse.status}）`)
  const { projects } = await projectsResponse.json()
  const project = projects.find(item => item.directory === 'packages/components' && item.indexed)
  if (!project)
    throw new Error('请先在本地工作台扫描 packages/components。')
  const path = `/p/${encodeURIComponent(project.id)}`
  const componentPath = `${path}/components/${encodeURIComponent(component)}`
  const relationsPath = `${path}/relations`
  const relationsTarget = `${relationsPath}?${new URLSearchParams({ root: `c:${component}` })}`
  const api = `/api/projects/${encodeURIComponent(project.id)}`
  const knowledgeReads = new Set(['overview', 'components', 'component', 'relations', 'type', 'example', 'evidence', 'graph', 'assets'])

  const server = createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff')
    if (request.headers.host !== address || request.headers['sec-fetch-site'] === 'cross-site')
      return response.writeHead(403).end()
    if (request.method !== 'GET' && request.method !== 'HEAD')
      return response.writeHead(405).end()
    const { pathname, search } = new URL(request.url, `http://${address}`)
    const query = new URLSearchParams(search)
    const relations = query.get('page') === 'relations'
    const baseline = (pathname === componentPath || pathname === relationsPath) && query.get('before') === '1'
    const isAsset = /^\/assets\/(?:[\w.-]+\/)*[\w.-]+$/.test(pathname)
    try {
      if (pathname === '/' || baseline) {
        response.writeHead(200, { 'Content-Type': mime['.html'] })
        return response.end(request.method === 'HEAD' ? undefined : pathname === '/' ? comparison(relations ? relationsTarget : componentPath, relations) : baselineHtml)
      }
      if (isAsset) {
        const content = baselineAssets.get(pathname)
        if (content) {
          response.writeHead(200, { 'Content-Type': mime[extname(pathname)] ?? 'application/octet-stream' })
          return response.end(request.method === 'HEAD' ? undefined : content)
        }
      }
      const readsApi = pathname === '/api/projects' || pathname === '/api/models' || (pathname.startsWith(`${api}/`) && knowledgeReads.has(pathname.slice(api.length + 1).split('/')[0]))
      if (readsApi && request.headers['x-component-intelligence'] !== '1')
        return response.writeHead(403).end()
      if (!isAsset && !pathname.startsWith(`${path}/`) && !readsApi)
        return response.writeHead(404).end()

      const live = await fetch(`${upstream}${pathname}${search}`, { method: request.method, headers, redirect: 'error' })
      const policy = live.headers.get('content-security-policy')?.replace('frame-ancestors \'none\'', 'frame-ancestors \'self\'')
      if (policy)
        response.setHeader('Content-Security-Policy', policy)
      response.writeHead(live.status, { 'Content-Type': live.headers.get('content-type') ?? 'application/octet-stream' })
      if (live.body)
        Readable.fromWeb(live.body).on('error', () => response.destroy()).pipe(response)
      else
        response.end()
    }
    catch {
      if (response.headersSent)
        response.destroy()
      else
        response.writeHead(502).end('请确认本地工作台正在运行。')
    }
  })

  server.listen(4318, '127.0.0.1', () => process.stdout.write(`ConfigTable 文档核验 http://${address}/\n`))
}

function comparison(target, relations) {
  const title = relations ? 'ConfigTable 关系图谱核验' : 'ConfigTable 文档核验'
  const anchor = relations ? '.graph-grid' : '#props'
  const anchors = relations ? ['#content h1', '.graph-grid'] : ['#content h1', '#examples', '#props', '#events', '#slots', '#exposed']
  return `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
  *{box-sizing:border-box}body{margin:0;padding:12px;background:#f4f6fa;color:#171e32;font:14px/1.5 system-ui,sans-serif}
  header,.caption{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
  h1{margin:0;font-size:19px}p{margin:3px 0 10px;color:#4d5b73}label{white-space:nowrap}
  button{padding:3px 8px;border:1px solid #ccd3e1;border-radius:5px;background:#fff;color:inherit;font:inherit;cursor:pointer}
  .pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
  .caption{padding:6px 8px;border-bottom:1px solid #e3e7f0;font-size:12px}output{color:#4d5b73}
  section{height:fit-content;min-width:0;background:#fff;border:1px solid #ccd3e1;border-radius:7px;overflow:hidden}
  iframe{display:block;border:0;width:100%;height:calc(100dvh - 115px);min-height:520px}
  body:has(#phone:checked) .pair{grid-template-columns:repeat(2,392px);overflow-x:auto;justify-content:safe center}
  body:has(#phone:checked) iframe{width:390px;height:844px}
</style>
<header><h1>${title}</h1><div><button id="align-target" type="button">${relations ? '定位图谱' : '定位 Props'}</button> <label><input id="sync" type="checkbox" checked> 同步滚动</label> <label><input id="phone" type="checkbox"> 手机视口</label></div></header>
<p>同一个组件、同一份真实索引、相同视口。对照页用于浏览，保存请在工作台进行。</p>
<div class="pair">
  <section><div class="caption"><strong>左侧 · 改动前的工作台</strong><output></output></div><iframe src="${target}${relations ? '&amp;view=tree&amp;' : '?'}before=1" title="改动前的工作台"></iframe></section>
  <section><div class="caption"><strong>右侧 · 当前工作台</strong><output></output></div><iframe src="${target}" title="当前工作台"></iframe></section>
</div>
<script>
  const frames = [...document.querySelectorAll('iframe')]
  const sections = ${JSON.stringify(anchors)}
  let scrollPane
  function scrollRoot(win) {
    return win.document.querySelector('.reading-page > main') || win.document.scrollingElement
  }
  function anchorTop(win, selector) {
    const el = win.document.querySelector(selector)
    if (!el) return null
    const root = scrollRoot(win)
    const start = root === win.document.scrollingElement ? 0 : root.getBoundingClientRect().top
    const offset = (parseFloat(win.getComputedStyle(root).scrollPaddingTop) || 0) + (parseFloat(win.getComputedStyle(el).scrollMarginTop) || 0)
    return Math.max(0, el.getBoundingClientRect().top - start + root.scrollTop - offset)
  }
  document.getElementById('align-target').addEventListener('click', () => {
    scrollPane = undefined
    frames.forEach(frame => {
      const win = frame.contentWindow
      const top = anchorTop(win, ${JSON.stringify(anchor)})
      if (top !== null) scrollRoot(win).scrollTo({ top, behavior: 'instant' })
    })
  })
  frames.forEach((frame, index) => {
    const dimensions = frame.parentElement.querySelector('output')
    new ResizeObserver(() => dimensions.textContent = frame.clientWidth + ' × ' + frame.clientHeight).observe(frame)
    frame.addEventListener('load', () => {
      const source = frame.contentWindow
      for (const event of ['pointerdown', 'wheel', 'touchstart', 'keydown'])
        source.addEventListener(event, () => { scrollPane = index }, { passive: true })
      source.addEventListener('scroll', event => {
        if (scrollPane !== index || !document.getElementById('sync').checked) return
        const root = scrollRoot(source)
        if (event.target !== root && event.target !== source.document) return
        const current = root.scrollTop
        const other = 1 - index
        const positions = sections.map(section => frames.map(pane => anchorTop(pane.contentWindow, section))).filter(pair => pair.every(value => value !== null))
        if (positions.length < 2) return
        positions.unshift([0, 0])
        const start = positions.findLastIndex(pair => pair[index] <= current)
        const next = positions[start + 1]
        const base = positions[start]
        const progress = next ? (current - base[index]) / (next[index] - base[index]) : 0
        scrollRoot(frames[other].contentWindow).scrollTo(0, base[other] + (next ? progress * (next[other] - base[other]) : 0))
      }, { capture: true, passive: true })
    })
  })
</script>
</html>`
}

void main().catch((error) => {
  process.stderr.write(`${error.message}\n`)
  process.exitCode = 1
})
