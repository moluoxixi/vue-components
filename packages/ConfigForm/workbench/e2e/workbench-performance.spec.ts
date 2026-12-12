import type { Page, Request } from '@playwright/test'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { cpus } from 'node:os'
import process from 'node:process'
import { expect, test } from '@playwright/test'
import { openProperties, openWorkspaceResource, setWorkbenchDevice, showWorkbenchDesign } from './helpers'
import { projectJSON } from './performance-fixture'
import { canvas, coldStart, dragFrames, node, preview, response, viewer } from './performance-probes'

const samples = Number(process.env.CF_PERF_SAMPLES ?? 20)
const strict = process.env.CF_PERF_STRICT === '1'
if (!['0', '1'].includes(process.env.CF_PERF_STRICT ?? '0'))
  throw new Error('CF_PERF_STRICT must be 0 or 1.')
if (!Number.isInteger(samples) || samples < 1 || samples > 100 || (strict && samples < 20))
  throw new Error('CF_PERF_SAMPLES must be 1–100 (at least 20 for strict mode).')

// Proposed browser budgets (ms), independent of CI_PERFORMANCE_BUDGET_MULTIPLIER.
const budgets = {
  100: { projects: 2500, reopen: 3000, handoff: 2500, dragFrame: 34, candidate: 100, drop: 100, zoom: 100, insert: 150, edit: 150, preview: 500 },
  500: { projects: 2500, reopen: 4000, handoff: 3500, dragFrame: 34, candidate: 150, drop: 150, zoom: 100, insert: 200, edit: 200, preview: 1000 },
  2000: { projects: 2500, reopen: 6500, handoff: 5000, dragFrame: 50, candidate: 250, drop: 250, zoom: 150, insert: 350, edit: 350, preview: 2000 },
} as const

function ids(page: Page, frame = canvas) {
  return page.frameLocator(frame).locator(node).evaluateAll(nodes => nodes.map(el => el.getAttribute('data-config-node-id')!))
}

async function openProject(page: Page, size: number) {
  await page.locator('[data-create-trigger="project-manager-import"]').click()
  const pane = page.locator('.json-import-pane')
  await pane.getByRole('textbox', { name: 'Config Model JSON' }).fill(await projectJSON(size))
  await pane.getByRole('button', { name: 'Analyze JSON' }).click()
  const nodes = pane.locator('.json-import-report dt', { hasText: /^Nodes$/ }).locator('..').locator('dd')
  await expect(nodes).toHaveText(String(size))
  await pane.getByRole('button', { name: 'Create imported project' }).click()
  await page.locator('.page-manager__link').first().click()
  await showWorkbenchDesign(page)
  await setWorkbenchDevice(page, 'Tablet')
  await openProperties(page)

  const runtime = page.frameLocator(canvas)
  await expect(runtime.locator(node)).toHaveCount(size)
  await expect(runtime.locator('input')).toHaveCount(size - 4)
  await expect(runtime.locator(node).nth(3)).toHaveText('Title 3')
  const order = await ids(page) // The importer remaps IDs.
  expect(order.every(Boolean) && new Set(order).size === size).toBe(true)
  return order
}

async function selectTitle(page: Page, index: number) {
  const title = page.frameLocator(canvas).locator(node).nth(index)
  const close = page.getByRole('button', { name: 'Close resources' })
  if (await close.isVisible())
    await close.click()
  await title.scrollIntoViewIfNeeded()
  await expect(title).toBeInViewport()
  const box = (await title.boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  const handle = page.locator(`[data-designer-drag-node-id="${await title.getAttribute('data-config-node-id')}"]`)
  await expect(handle).toBeVisible()
  return handle
}

async function drag(page: Page, order: string[]) {
  // Move title 3 AFTER title 1, so title 1 stays put as the candidate reflows.
  const handle = await selectTitle(page, 3)
  const runtime = page.frameLocator(canvas)
  const target = (await runtime.locator(node).nth(1).boundingBox())!
  const y = target.y + target.height * 0.75
  await handle.hover()
  await page.mouse.down()
  const candidate = await response(page, { kind: 'candidate', id: order[3]! }, () =>
    page.mouse.move(target.x + target.width * 0.25, y))
  await expect(runtime.locator(node).nth(2)).toHaveAttribute('data-config-node-state', /candidate/)
  await expect(page.locator('[data-designer-drag-overlay]')).toBeVisible()
  const frames = await dragFrames(page, target.x + target.width * 0.75, y)
  const drop = await response(page, { kind: 'drop', id: order[3]! }, () => page.mouse.up())
  const expected = [...order]
  expected.splice(3, 1)
  expected.splice(2, 0, order[3]!)
  expect(await ids(page)).toEqual(expected)
  expect(frames.moves).toBeGreaterThan(2)
  expect(frames.intervals.length).toBeGreaterThan(0)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect.poll(() => ids(page)).toEqual(order)
  return { frames, candidate: candidate.ms, drop: drop.ms }
}

async function interact(page: Page, order: string[], iteration: number) {
  const size = order.length
  const camera = page.locator('.mx-config-form-designer__canvas')
  await page.getByRole('button', { name: 'Zoom', exact: true }).click()
  await page.getByRole('menuitem', { name: '100%', exact: true }).click()
  await expect(camera).toHaveAttribute('data-camera-scale', '1')
  const zoom = await response(page, { kind: 'zoom' }, () => camera.press('-'))
  await expect(camera).toHaveAttribute('data-camera-scale', '0.8')
  await camera.press('Shift+1')
  await expect(camera).toHaveAttribute('data-camera-mode', 'fit')

  const { frames, candidate, drop } = await drag(page, order)
  await openWorkspaceResource(page, 'Components')
  const material = page.locator('[data-material-key="native.title"]')
  const insert = await response(page, { kind: 'insert', size }, () => material.click())
  const existing = new Set(order)
  const inserted = (await ids(page)).filter(id => !existing.has(id))
  expect(inserted).toHaveLength(1)
  const heading = page.frameLocator(canvas).getByText('Heading', { exact: true })
  await heading.scrollIntoViewIfNeeded()
  await expect(heading).toBeInViewport()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect.poll(() => ids(page)).toEqual(order)

  await selectTitle(page, 0)
  const field = (await openProperties(page)).getByRole('textbox', { name: 'Text', exact: true })
  const text = `Edit ${iteration}`
  await field.fill(text)
  const edit = await response(page, { kind: 'edit', text }, () => field.press('Tab'))
  const show = page.getByRole('button', { name: 'Show preview', exact: true })
  const opened = await response(page, { kind: 'preview', size, text }, () => show.click())
  expect(await ids(page, preview)).toEqual(order)
  const input = page.frameLocator(preview).locator('input').first()
  await input.fill(text)
  await expect(input).toHaveValue(text)
  await page.getByRole('button', { name: 'Hide preview', exact: true }).click()
  await expect(page.locator(preview)).toBeHidden()
  await expect(page.frameLocator(canvas).locator(node).first()).toHaveText(text)
  return { zoom: zoom.ms, candidate, drop, dragFrame: frames.intervals, moves: frames.moves, insert: insert.ms, edit: edit.ms, preview: opened.ms }
}

async function handoff(page: Page) {
  const topbar = page.locator('.workbench-topbar')
  let trigger = topbar.getByRole('button', { name: 'Handoff', exact: true })
  if (!await trigger.isVisible()) {
    await topbar.getByRole('button', { name: 'More actions', exact: true }).click()
    trigger = page.getByRole('menuitem', { name: 'Handoff', exact: true })
  }
  const timing = await response(page, { kind: 'handoff' }, () => trigger.click())
  await expect(page.locator(viewer).first()).toBeVisible()
  const resources = await page.evaluate(() => (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
    .filter(r => /\/monaco-[^/]+\.js$/.test(new URL(r.name).pathname))
    .map(r => ({ path: new URL(r.name).pathname, start: r.startTime, end: r.responseEnd, bytes: r.decodedBodySize })))
  return { ...timing, resources }
}

type Round = Awaited<ReturnType<typeof interact>>

for (const size of [100, 500, 2000] as const) {
  test(`Workbench production / ${size} nodes`, async ({ browser, page }, testInfo) => {
    const errors: string[] = []
    const requests: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    const trackMonaco = (request: Request) => {
      const path = new URL(request.url()).pathname
      if (/\/monaco-[^/]+\.js$/.test(path))
        requests.push(path)
    }
    page.on('request', trackMonaco)

    const limit = budgets[size]
    const runs: Round[] = []
    const summary: Record<string, { statistic: string, ms: number, budget: number, over: boolean }> = {}
    const record = (key: keyof typeof limit, values: number[]) => {
      if (!values.length || values.some(value => !Number.isFinite(value) || value <= 0))
        throw new Error(`${key}: invalid timing data`)
      const sorted = [...values].sort((a, b) => a - b)
      const p95 = runs.length >= 20 && values.length >= 20
      const ms = sorted[p95 ? Math.ceil(sorted.length * 0.95) - 1 : sorted.length - 1]!
      summary[key] = { statistic: p95 ? 'p95' : 'max', ms, budget: limit[key], over: ms > limit[key] }
    }
    let editor: Awaited<ReturnType<typeof handoff>> | undefined
    let beforeHandoff: string[] | undefined
    let warmup: Round | undefined
    let complete = false
    const entrySha256 = createHash('sha256').update(await readFile('dist/index.html')).digest('hex')
    try {
      record('projects', [await coldStart(page, '/#/projects')])
      const order = await openProject(page, size)
      // Use an isolated context with the real saved project but no warm HTTP
      // cache. Studio reopens a non-empty page in interactive preview.
      await expect(page.locator('.revision-state')).toContainText(/Saved|Autosaved/)
      const fresh = await browser.newPage({
        locale: 'en-US',
        viewport: page.viewportSize(),
        storageState: await page.context().storageState({ indexedDB: true }),
      })
      try {
        fresh.on('pageerror', error => errors.push(error.message))
        fresh.on('request', trackMonaco)
        record('reopen', [await coldStart(fresh, page.url(), size)])
        expect(await ids(fresh, preview)).toEqual(order)
      }
      finally {
        await fresh.close()
      }
      warmup = await interact(page, order, 0)
      for (let i = 1; i <= samples; i++)
        runs.push(await interact(page, order, i))
      for (const key of ['zoom', 'candidate', 'drop', 'dragFrame', 'insert', 'edit', 'preview'] as const)
        record(key, runs.flatMap(run => run[key]))
      beforeHandoff = [...requests]
      editor = await handoff(page)
      record('handoff', [editor.ms])
      expect(beforeHandoff).toEqual([])
      expect(requests.length).toBeGreaterThan(0)
      expect(editor.resources.length).toBeGreaterThan(0)
      for (const resource of editor.resources) {
        expect(resource.start).toBeGreaterThanOrEqual(editor.start)
        expect(resource.end).toBeGreaterThan(resource.start)
        expect(resource.bytes).toBeGreaterThan(0)
      }
      expect(errors).toEqual([])
      complete = true
    }
    finally {
      const report = {
        size,
        samples,
        strict,
        complete,
        errors,
        entrySha256,
        platform: process.platform,
        overBudget: Object.keys(summary).filter(key => summary[key]!.over),
        cpu: cpus()[0]?.model,
        browser: browser.version(),
        viewport: page.viewportSize(),
        summary,
        warmup,
        runs,
        beforeHandoff,
        requests,
        editor,
      }
      const path = testInfo.outputPath(`workbench-${size}.json`)
      await writeFile(path, JSON.stringify(report, null, 2))
      await testInfo.attach(`workbench-${size}`, { path, contentType: 'application/json' })
      process.stdout.write(`${size} nodes: ${JSON.stringify(summary)}\n`)
    }
    if (strict)
      expect(Object.entries(summary).filter(([, value]) => value.over)).toEqual([])
  })
}
