import type { ProjectDocument, ProjectOperation } from '@moluoxixi/config-form-model'
import type { Page } from '@playwright/test'
import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { openProperties } from './helpers'

const canvas = 'iframe[data-design-runtime-variant="canvas"]'
const experience = 'iframe[data-preview-runtime-host]'
const projectName = 'Service request'
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAIAAABvFaqvAAAAKklEQVR4nGPQcU+jCmIYNWgQGPTu21+saBgYNBrYo4E9qMJoGAf20DcIAGJKep9YFxp5AAAAAElFTkSuQmCC', 'base64')

function material(page: Page, key: string) {
  return page.locator(`[data-material-key="${key}"]`)
}

async function newPage(page: Page): Promise<void> {
  await page.goto('/#/projects')
  await page.locator('[data-project-create]').click()
  const dialog = page.locator('.project-creation-dialog:visible')
  await dialog.getByRole('textbox', { name: 'Project name', exact: true }).fill(projectName)
  await expect(dialog.getByRole('radio', { name: 'Built-in components' })).toBeChecked()
  await dialog.locator('[data-project-create-submit]').click()
  await expect(page.getByRole('region', { name: 'Design editor' })).toBeVisible({ timeout: 20_000 })
  await expect(page.frameLocator(canvas).locator('[data-mode="design"]')).toBeAttached({ timeout: 20_000 })
}

async function editText(page: Page, value: string): Promise<void> {
  const inspector = await openProperties(page)
  const input = inspector.getByRole('textbox', { name: 'Text', exact: true })
  await input.fill(value)
  await input.press('Tab')
}

test('finds components from the empty canvas, edits directly and keeps the artboard stable across desktop widths', async ({ page }) => {
  await newPage(page)
  await page.locator('[data-sidebar-trigger="palette"]').click()
  await page.getByRole('button', { name: 'Find a component', exact: true }).click()
  const search = page.getByRole('textbox', { name: 'Search materials' })
  await expect(search).toBeFocused()
  await search.fill('Heading')
  await search.press('ArrowDown')
  const heading = material(page, 'native.title')
  await expect(heading).toBeFocused()
  await expect.poll(async () => Math.round((await page.locator('[data-workspace-panel="palette"]').boundingBox())!.width)).toBe(276)

  const sheet = page.locator('.mx-config-form-designer__canvas-sheet')
  const source = await heading.boundingBox()
  const target = await sheet.boundingBox()
  expect(source && target).toBeTruthy()
  await page.mouse.move(source!.x + 16, source!.y + source!.height / 2)
  await page.mouse.down()
  await page.mouse.move(source!.x + source!.width + 12, source!.y + source!.height / 2, { steps: 5 })
  await page.mouse.move(target!.x + target!.width / 2, target!.y + 80, { steps: 12 })
  await expect(page.locator('.mx-config-form-designer__drag-feedback')).toContainText('will be placed')
  await page.mouse.up()

  const design = page.frameLocator(canvas)
  const field = page.getByRole('complementary', { name: 'Properties', exact: true }).getByRole('textbox', { name: 'Text', exact: true })
  const headingBox = await design.getByText('Heading', { exact: true }).boundingBox()
  expect(headingBox).toBeTruthy()
  await page.mouse.dblclick(headingBox!.x + 15, headingBox!.y + headingBox!.height / 2)
  await expect(field).toBeFocused()
  await editText(page, 'Visit the studio')
  const title = design.getByText('Visit the studio', { exact: true })
  await expect(title).toBeVisible()
  const inheritedWidth = await title.evaluate(node => getComputedStyle(node).width)

  const widthSetting = page.locator('[data-visual-field="width"] input')
  await widthSetting.fill('180px')
  await widthSetting.press('Enter')
  await expect(title).toHaveCSS('width', '180px')
  await widthSetting.press('Shift+ArrowUp')
  await expect(title).toHaveCSS('width', '190px')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(title).toHaveCSS('width', inheritedWidth)
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await expect(title).toHaveCSS('width', '190px')

  const camera = page.locator('[data-camera-scale]')
  const previousScale = Number(await camera.getAttribute('data-camera-scale'))
  const titleBox = await title.boundingBox()
  expect(titleBox).toBeTruthy()
  await page.mouse.move(titleBox!.x + 15, titleBox!.y + titleBox!.height / 2)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, -100)
  await page.keyboard.up('Control')
  await expect.poll(async () => Number(await camera.getAttribute('data-camera-scale'))).toBeGreaterThan(previousScale)
  await page.keyboard.press('Shift+1')
  await expect.poll(async () => Number(await camera.getAttribute('data-camera-scale'))).toBeCloseTo(previousScale, 1)

  for (const [width, height] of [[1920, 1080], [1440, 900], [1280, 800], [900, 760]] as const) {
    await page.setViewportSize({ width, height })
    await expect(sheet).toHaveAttribute('data-sheet-breakpoint', 'desktop')
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    await expect.poll(async () => (await camera.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(width === 900 ? 620 : 640)
  }
})

test('creates pages from the navigator and arranges nested layers with the context menu', async ({ page }) => {
  await newPage(page)
  await page.getByRole('tab', { name: 'Pages', exact: true }).click()
  await page.getByRole('button', { name: 'New page', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Page created.' })).toBeVisible()
  await page.getByRole('tab', { name: 'Components', exact: true }).click()
  await material(page, 'native.section').click()
  await material(page, 'native.title').click()
  await editText(page, 'Section heading')

  await page.getByRole('tab', { name: 'Layers', exact: true }).click()
  const layers = page.getByRole('tree', { name: 'Page layers', exact: true })
  const heading = layers.getByRole('treeitem', { name: /Section heading/ })
  await expect(heading).toHaveAttribute('aria-level', '2')
  await heading.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Outdent', exact: true }).click()
  await expect(heading).toHaveAttribute('aria-level', '1')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(heading).toHaveAttribute('aria-level', '2')

  const resize = page.getByRole('separator', { name: 'Resize navigator', exact: true })
  await resize.press('Shift+ArrowRight')
  await expect(resize).toHaveAttribute('aria-valuenow', '316')
  await resize.dblclick()
  await expect(resize).toHaveAttribute('aria-valuenow', '276')
})

test('duplicates, switches and deletes a page from the resources panel', async ({ page }) => {
  await newPage(page)
  await page.getByRole('tab', { name: 'Pages', exact: true }).click()
  const pages = page.getByRole('listbox', { name: 'Pages', exact: true })
  const actions = page.getByRole('button', { name: 'Actions', exact: true })
  await actions.click()
  await page.getByRole('menuitem', { name: 'Duplicate page', exact: true }).click()
  const copy = pages.getByRole('option', { name: /copy/ })
  await copy.click()
  await expect(copy).toHaveAttribute('aria-selected', 'true')
  await actions.click()
  await page.getByRole('menuitem', { name: 'Delete page', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete page', exact: true }).click()
  await expect(copy).toHaveCount(0)
  await expect(pages.getByRole('option')).toHaveAttribute('aria-selected', 'true')
  await page.reload()
  await expect(page.getByRole('region', { name: 'Design editor', exact: true })).toBeVisible()
})

async function addImage(page: Page): Promise<void> {
  await page.getByRole('tab', { name: 'Data', exact: true }).click()
  await page.getByRole('button', { name: 'Quick edit', exact: true }).click()
  const assets = page.getByRole('dialog', { name: 'Assets', exact: true })
  await assets.locator('[data-asset-resource-file] input[type="file"]').setInputFiles({
    name: 'service-icon.png',
    mimeType: 'image/png',
    buffer: image,
  })
  await expect(assets.locator('[data-asset-resource-editor]')).toContainText('service-icon.png')
  await assets.locator('.el-dialog__headerbtn').click()
  await page.getByRole('tab', { name: 'Components', exact: true }).click()
  await page.getByRole('combobox', { name: 'Material source' }).press('Enter')
  await page.getByRole('option', { name: 'Built-in components' }).click()
  await material(page, 'native.image').click()
  const inspector = await openProperties(page)
  const alt = inspector.getByRole('textbox', { name: 'Alternative text' })
  await alt.fill('Service icon')
  await alt.press('Tab')
  await inspector.getByRole('combobox', { name: 'Static asset' }).press('Enter')
  await page.getByRole('option', { name: 'service-icon.png' }).click()
}

test('designs, reloads, previews and exports a page with optional libraries', async ({ page }, testInfo) => {
  test.setTimeout(120_000)
  await newPage(page)
  await expect(material(page, 'element.button')).toHaveCount(0)
  const source = await material(page, 'native.grid').boundingBox()
  const target = await page.locator('.mx-config-form-designer__canvas-sheet').boundingBox()
  expect(source && target).toBeTruthy()
  await page.mouse.move(source!.x + 20, source!.y + source!.height / 2)
  await page.mouse.down()
  await page.mouse.move(source!.x + source!.width + 12, source!.y + source!.height / 2, { steps: 5 })
  await page.mouse.move(target!.x + target!.width / 2, target!.y + 145, { steps: 14 })
  const dragged = page.frameLocator(canvas).locator('[data-config-node-state~="candidate"]')
  await expect(dragged).toBeAttached()
  const gridId = await dragged.getAttribute('data-config-node-id')
  expect(gridId).toBeTruthy()
  await page.mouse.up()
  const grid = page.frameLocator(canvas).locator(`[data-config-node-id="${gridId}"]`).first()
  await expect(grid).toBeAttached()
  await openProperties(page)
  const minColumnWidth = page.getByRole('spinbutton', { name: 'Minimum column width', exact: true })
  await minColumnWidth.fill('280')
  await minColumnWidth.press('Tab')

  await material(page, 'native.title').click()
  await editText(page, projectName)
  await expect(grid.getByText(projectName, { exact: true })).toBeVisible()
  await page.getByRole('tab', { name: 'Layers', exact: true }).click()
  await page.locator(`[data-layer-id="${gridId}"] .designer-layer-select`).click()
  await page.getByRole('tab', { name: 'Components', exact: true }).click()
  await material(page, 'native.input').click()
  const inspector = page.getByRole('complementary', { name: 'Properties', exact: true })
  const label = inspector.getByRole('textbox', { name: 'Label', exact: true })
  await label.fill('Request details')
  await label.press('Tab')

  await material(page, 'native.button').click()
  await editText(page, 'Submit request')
  const width = inspector.locator('[data-visual-field="width"] input')
  await width.fill('168')
  await width.press('Tab')
  await expect(page.frameLocator(canvas).getByText('Submit request', { exact: true })).toHaveCSS('width', '168px')
  await inspector.getByRole('tab', { name: 'Interactions', exact: true }).click()
  await inspector.getByRole('button', { name: 'Add primary action', exact: true }).click()
  const message = inspector.getByRole('textbox', { name: 'Message', exact: true })
  await message.fill('Request submitted')
  await message.press('Tab')

  await material(page, 'native.button').click()
  await editText(page, 'Use example')
  await inspector.getByRole('tab', { name: 'Interactions', exact: true }).click()
  await inspector.getByRole('button', { name: 'Add primary action', exact: true }).click()
  const rule = inspector.locator('[data-interaction-id]').last()
  await rule.getByRole('combobox', { name: 'Action', exact: true }).press('Enter')
  await page.getByRole('option', { name: 'Set field value', exact: true }).click()
  await rule.getByRole('combobox', { name: 'Value type' }).press('Enter')
  await page.getByRole('option', { name: 'Text', exact: true }).click()
  await rule.getByRole('textbox', { name: 'Value', exact: true }).fill('Schedule a visit')
  await rule.getByRole('textbox', { name: 'Value', exact: true }).press('Tab')

  const libraries = page.getByRole('button', { name: 'Component libraries', exact: true })
  await libraries.click()
  await page.getByRole('button', { name: 'Import Ant Design Vue', exact: true }).click()
  await material(page, 'antd.input').click()
  const placeholder = inspector.getByRole('textbox', { name: 'Placeholder', exact: true })
  await placeholder.fill('Optional reference')
  await placeholder.press('Tab')
  await libraries.click()
  await page.getByRole('button', { name: 'Import Element Plus', exact: true }).click()
  await material(page, 'element.text').click()
  await editText(page, 'Requests are reviewed within one business day.')

  await addImage(page)

  await expect(page.locator('.revision-state')).toContainText(/Saved|Autosaved/)
  await page.reload()
  await expect(page.frameLocator(canvas).getByText(projectName, { exact: true })).toBeVisible()
  await page.getByRole('combobox', { name: 'Material source' }).press('Enter')
  await expect(page.getByRole('option', { name: 'Ant Design Vue' })).toBeVisible()
  await expect(page.getByRole('option', { name: 'Element Plus' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('tab', { name: 'Layers', exact: true }).click()
  await page.locator('[data-layer-id]').filter({ hasText: 'Submit request' }).locator('.designer-layer-select').first().click()
  await openProperties(page)
  await expect(inspector.locator('[data-visual-field="width"] input')).toHaveValue('168px')
  await page.screenshot({ path: testInfo.outputPath('design.png') })

  await page.getByRole('button', { name: 'Show preview', exact: true }).click()
  const preview = page.frameLocator(experience)
  await expect(preview.getByRole('heading', { name: projectName, exact: true })).toBeVisible()
  const previewGrid = preview.locator(`[data-config-node-id="${gridId}"]`).first()
  const rowOffset = () => previewGrid.evaluate((element) => {
    const heading = element.querySelector('h1')!.getBoundingClientRect()
    const field = element.querySelector('input')!.getBoundingClientRect()
    return Math.abs(field.top - heading.top)
  })
  await expect.poll(rowOffset).toBeLessThan(20)
  await preview.getByRole('textbox', { name: 'Request details' }).fill('Custom request')
  await preview.getByRole('button', { name: 'Use example' }).click()
  await expect(preview.getByRole('textbox', { name: 'Request details' })).toHaveValue('Schedule a visit')
  await preview.getByRole('button', { name: 'Submit request' }).click()
  await expect(preview.getByRole('status')).toHaveText('Request submitted')
  await expect(preview.getByPlaceholder('Optional reference')).toBeVisible()
  await expect(preview.getByText('Requests are reviewed within one business day.')).toBeVisible()
  const imageInPreview = preview.getByRole('img', { name: 'Service icon' })
  await expect.poll(() => imageInPreview.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBe(24)
  await page.screenshot({ path: testInfo.outputPath('preview.png') })
  await page.getByRole('button', { name: 'Mobile preview', exact: true }).click()
  await expect(page.locator('.preview-stage')).toHaveAttribute('data-viewport', 'mobile')
  await expect.poll(rowOffset).toBeGreaterThan(36)
  await page.screenshot({ path: testInfo.outputPath('mobile-preview.png') })

  await page.getByRole('button', { name: 'Handoff', exact: true }).click()
  await page.getByText('CSS', { exact: true }).click()
  const downloadButton = page.getByRole('button', { name: 'Download project', exact: true })
  await expect(downloadButton).toBeEnabled()
  const downloaded = page.waitForEvent('download')
  await downloadButton.click()
  const archive = testInfo.outputPath('studio-vue.zip')
  await (await downloaded).saveAs(archive)
  const files = unzipSync(new Uint8Array(await readFile(archive)))
  const entry = Object.keys(files).find(path => path.endsWith('src/views/home/index.vue'))
  expect(entry).toBeTruthy()
  const sourceCode = strFromU8(files[entry!]!)
  expect(sourceCode).toContain('Request submitted')
  expect(sourceCode).toContain('Schedule a visit')
  expect(sourceCode).not.toContain('requireDemoValue')
  const imagePath = Object.keys(files).find(path => path.endsWith('.png'))
  expect(imagePath).toBeTruthy()
  expect(Buffer.from(files[imagePath!]!)).toEqual(image)
  const manifest = Object.keys(files).find(path => path.endsWith('/package.json') || path === 'package.json')!
  expect(JSON.parse(strFromU8(files[manifest]!)).dependencies).toEqual(expect.objectContaining({
    'vue': expect.any(String),
    'ant-design-vue': expect.any(String),
    'element-plus': expect.any(String),
  }))
  expect(Object.keys(JSON.parse(strFromU8(files[manifest]!)).dependencies).some(key => key.startsWith('@moluoxixi/'))).toBe(false)
  await page.screenshot({ path: testInfo.outputPath('source.png') })

  const designPath = new URL(page.url()).hash
  const review = resolve(import.meta.dirname, '../../review/studio-product/compare.html').replaceAll('\\', '/')
  await page.goto(`/@fs${review.startsWith('/') ? '' : '/'}${review}?page=${encodeURIComponent(designPath)}`)
  await expect(page.locator('#reference-image')).toBeVisible()
  await expect.poll(() => page.locator('#reference-image').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(1440)
  await expect(page.frameLocator('#current iframe').frameLocator(canvas).getByText(projectName, { exact: true })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('compare-desktop.png') })
  await page.getByLabel('目标视口').selectOption('mobile')
  await expect(page.locator('#current iframe')).toHaveCSS('width', '390px')
  await expect.poll(() => page.locator('#reference-image').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(390)
  await page.frameLocator('#current iframe').getByRole('button', { name: 'Mobile', exact: true }).click()
  const mobileCanvas = page.frameLocator('#current iframe').locator('[data-preview-breakpoint="mobile"][data-camera-scale]')
  await expect.poll(async () => Number(await mobileCanvas.getAttribute('data-camera-scale'))).toBeGreaterThan(0.8)
  await page.screenshot({ path: testInfo.outputPath('compare-mobile.png') })
})

test('reviews and applies an AI proposal as one undoable design edit with a test provider', async ({ page }, testInfo) => {
  await newPage(page)
  await addImage(page)
  await material(page, 'native.button').click()
  await editText(page, 'Send request')

  const assistant = page.getByRole('button', { name: 'Open Agent', exact: true })
  await assistant.click()
  const assistantPanel = page.getByRole('complementary', { name: 'Agent', exact: true })
  await expect(assistantPanel.getByText(/local workspace with a configured model/)).toBeVisible()
  await expect(assistantPanel.getByRole('button', { name: 'Send', exact: true })).toBeDisabled()

  // Exercise the real UI and runtime while controlling the provider response.
  await page.evaluate(() => {
    const url = new URL(location.href)
    url.searchParams.set('workspace', location.origin)
    history.replaceState(history.state, '', url)
  })
  await page.route('**/ai/status', route => route.fulfill({ json: { data: { configured: true, provider: 'test' } } }))
  await page.route('**/ai/propose', (route) => {
    const input = route.request().postDataJSON() as { document: ProjectDocument, surfaceId: string, selectedIds: string[], message: string }
    expect(input.selectedIds).toHaveLength(1)
    expect(input.message).toBe('Make the button blue and 120 pixels wide.')
    const nodeId = input.selectedIds[0]!
    const node = input.document.surfacesById[input.surfaceId]!.graph.nodesById[nodeId]!
    expect(node.props.text).toBe('Send request')
    node.props = { ...node.props, style: { ...(node.props.style as object), width: '120px', backgroundColor: '#245ada' } }
    const operation: ProjectOperation = { type: 'node.props', surfaceId: input.surfaceId, nodeId, props: node.props }
    return route.fulfill({ json: { data: { document: input.document, operations: [operation], explanation: 'Updated button color and width.', removed: [] } } })
  })
  await assistantPanel.getByRole('button', { name: 'Reconnect' }).click()
  const composer = assistantPanel.getByRole('textbox', { name: 'Message Agent' })
  const send = assistantPanel.getByRole('button', { name: 'Send', exact: true })
  await composer.fill('Make the button blue and 120 pixels wide.')
  await send.click()
  const before = page.frameLocator('iframe[title="Before preview"]').getByRole('button', { name: 'Send request' })
  const after = page.frameLocator('iframe[title="After preview"]').getByRole('button', { name: 'Send request' })
  await expect(before).toBeVisible({ timeout: 20_000 })
  await expect(before).not.toHaveCSS('width', '120px')
  await expect(after).toHaveCSS('width', '120px', { timeout: 20_000 })
  for (const title of ['Before preview', 'After preview']) {
    const asset = page.frameLocator(`iframe[title="${title}"]`).getByRole('img', { name: 'Service icon' })
    await expect(asset).toHaveAttribute('src', /^blob:/u)
    await expect.poll(() => asset.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBe(24)
  }
  await assistantPanel.getByRole('button', { name: 'Discard', exact: true }).click()
  await expect(after).toHaveCount(0)
  await composer.fill('Make the button blue and 120 pixels wide.')
  await send.click()
  await expect(after).toHaveCSS('width', '120px', { timeout: 20_000 })
  await page.screenshot({ path: testInfo.outputPath('ai-review-test-provider.png') })
  await assistantPanel.getByRole('button', { name: 'Apply changes' }).click()
  await expect(assistantPanel.getByText('Applied', { exact: true })).toBeVisible()
  const committed = page.frameLocator(canvas).getByText('Send request', { exact: true })
  await expect(committed).toHaveCSS('width', '120px')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(committed).not.toHaveCSS('width', '120px')
})

test('swaps, resizes and independently collapses resources and Agent, then restores their layout', async ({ page }) => {
  await newPage(page)
  const resource = page.locator('[data-workspace-panel="palette"]')
  const canvasPanel = page.locator('[data-workspace-panel="canvas"]')
  const agent = page.locator('[data-workspace-panel="properties"]')
  const agentConversation = page.getByRole('complementary', { name: 'Agent', exact: true })
  await expect(agentConversation).toBeVisible()
  await expect(page.getByRole('complementary', { name: 'Properties', exact: true })).toHaveCount(0)
  const geometry = async () => ({
    resource: (await resource.boundingBox())!,
    canvas: (await canvasPanel.boundingBox())!,
    agent: (await agent.boundingBox())!,
  })
  const initial = await geometry()
  expect(initial.resource.x).toBeLessThan(initial.canvas.x)
  expect(initial.canvas.x).toBeLessThan(initial.agent.x)
  const composer = agentConversation.getByRole('textbox', { name: 'Message Agent' })
  await composer.fill('Keep this draft while changing the layout.')
  const resize = page.getByRole('separator', { name: 'Resize Agent', exact: true })
  const handle = (await resize.boundingBox())!
  await page.mouse.move(handle.x + handle.width / 2, handle.y + 100)
  await page.mouse.down()
  await page.mouse.move(handle.x - 44, handle.y + 100, { steps: 8 })
  await page.mouse.up()
  await expect.poll(async () => (await geometry()).agent.width).toBeGreaterThan(initial.agent.width + 35)
  const widened = await geometry()
  await page.getByRole('button', { name: 'Swap Agent and resources' }).click()
  await expect.poll(async () => (await geometry()).agent.x).toBe(0)
  await expect.poll(async () => (await geometry()).agent.width).toBe(widened.agent.width)
  expect((await geometry()).resource.width).toBeCloseTo(initial.resource.width, 0)
  await expect(composer).toHaveValue('Keep this draft while changing the layout.')

  await page.locator('[data-sidebar-trigger="properties"]').click()
  await expect(agent).toBeHidden()
  await expect(resource).toBeVisible()
  await page.locator('[data-sidebar-trigger="palette"]').click()
  await expect(resource).toBeHidden()
  await expect.poll(async () => (await canvasPanel.boundingBox())!.width).toBe(1440)
  await page.reload()
  await expect(agent).toBeHidden()
  await expect(resource).toBeHidden()
  await page.locator('[data-sidebar-trigger="properties"]').click()
  await page.locator('[data-sidebar-trigger="palette"]').click()
  await expect.poll(async () => (await geometry()).agent.width).toBe(widened.agent.width)
  expect((await geometry()).agent.x).toBe(0)
  expect((await geometry()).resource.x).toBeGreaterThan((await geometry()).canvas.x)
})

test('continues the same Agent conversation in full preview and restores the design selection on exit', async ({ page }) => {
  await newPage(page)
  await material(page, 'native.button').click()
  await editText(page, 'Continue')
  const context = page.getByRole('complementary', { name: 'Agent', exact: true })
  await page.getByRole('button', { name: 'Open Agent', exact: true }).click()
  await page.evaluate(() => {
    const url = new URL(location.href)
    url.searchParams.set('workspace', location.origin)
    history.replaceState(history.state, '', url)
  })
  await page.route('**/ai/status', route => route.fulfill({ json: { data: { configured: true, provider: 'test' } } }))
  await page.route('**/ai/propose', (route) => {
    const input = route.request().postDataJSON() as {
      document: ProjectDocument
      surfaceId: string
      selectedIds: string[]
      message: string
      history: { role: string, content: string }[]
      context: { mode: string, breakpoint: string }
    }
    expect(input.selectedIds).toHaveLength(1)
    const first = input.message === 'Give me a summary of this button.'
    if (first) {
      expect(input.context.mode).toBe('edit')
      return route.fulfill({ json: { data: { document: input.document, operations: [], explanation: 'This is the Continue button.', removed: [] } } })
    }
    expect(input.context).toEqual({ mode: 'fullscreen', breakpoint: 'mobile' })
    expect(input.history[0]?.content).toBe('Give me a summary of this button.')
    expect(input.history[1]?.content).toContain('This is the Continue button.')
    const nodeId = input.selectedIds[0]!
    const node = input.document.surfacesById[input.surfaceId]!.graph.nodesById[nodeId]!
    node.props = { ...node.props, text: 'Confirm visit' }
    const operation: ProjectOperation = { type: 'node.props', surfaceId: input.surfaceId, nodeId, props: node.props }
    return route.fulfill({
      contentType: 'application/x-ndjson',
      body: `${[
        { type: 'progress', stage: 'context' },
        { type: 'progress', stage: 'changes', count: 1 },
        { type: 'proposal', data: { document: input.document, operations: [operation], explanation: 'Renamed the selected button.', removed: [] } },
      ].map(item => JSON.stringify(item)).join('\n')}\n`,
    })
  })
  await context.getByRole('button', { name: 'Reconnect' }).click()
  const composer = context.getByRole('textbox', { name: 'Message Agent' })
  await composer.fill('Give me a summary of this button.')
  await context.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(context.getByText('This is the Continue button.', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Swap Agent and resources' }).click()
  await expect(context.getByText('This is the Continue button.', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Show preview', exact: true }).click()
  await page.getByRole('button', { name: 'Mobile preview', exact: true }).click()
  await page.getByRole('button', { name: 'Full-screen preview', exact: true }).click()
  await expect(page.locator('[data-workspace-panel="palette"]')).toBeHidden()
  await expect(page.locator('[data-workspace-panel="properties"]')).toBeHidden()
  await expect(page.locator('.studio-assistant-dock')).toBeVisible()
  const previewArea = page.getByRole('region', { name: 'Page preview', exact: true })
  const previewBounds = (await previewArea.boundingBox())!
  const dockBounds = (await page.locator('.studio-assistant-dock').boundingBox())!
  expect(previewBounds.width).toBe(1440)
  expect(dockBounds.y).toBeGreaterThanOrEqual(previewBounds.y + previewBounds.height - 1)
  await expect(context.getByText('This is the Continue button.', { exact: true })).toBeHidden()
  await context.getByRole('button', { name: 'Conversation and progress' }).click()
  await expect(context.getByText('This is the Continue button.', { exact: true })).toBeVisible()
  await composer.fill('Rename it to Confirm visit.')
  await composer.press('Enter')
  const runtime = previewArea.frameLocator(experience)
  await expect(runtime.getByRole('button', { name: 'Confirm visit', exact: true })).toBeVisible({ timeout: 20_000 })
  await expect(previewArea.getByText('Agent draft', { exact: true })).toBeVisible()
  await context.getByRole('button', { name: 'Apply changes', exact: true }).click()
  await expect(runtime.getByRole('button', { name: 'Confirm visit', exact: true })).toBeVisible()
  await expect(previewArea.getByText('Agent draft', { exact: true })).toBeHidden()
  await page.getByRole('button', { name: 'Exit full screen', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Swap Agent and resources' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Design', exact: true }).click()
  await expect(page.locator('.mx-config-form-designer__selection-spine')).toContainText('Confirm visit')
  await context.getByRole('button', { name: 'Undo this change' }).click()
  await expect(page.frameLocator(canvas).getByText('Continue', { exact: true })).toBeVisible()
})

test('applies a new Agent page and restores it by its own URL', async ({ page }) => {
  await newPage(page)
  await page.evaluate(() => {
    const url = new URL(location.href)
    url.searchParams.set('workspace', location.origin)
    history.replaceState(history.state, '', url)
  })
  await page.route('**/ai/status', route => route.fulfill({ json: { data: { configured: true, provider: 'test' } } }))
  await page.route('**/ai/propose', (route) => {
    const { document, surfaceId } = route.request().postDataJSON() as { document: ProjectDocument, surfaceId: string }
    const current = document.surfacesById[surfaceId]!
    const added = {
      ...current,
      id: 'agent-overview',
      kind: 'page' as const,
      name: 'Client overview',
      route: '/client-overview',
      graph: {
        ...current.graph,
        root: [{ nodeId: 'client-title', placement: {} }],
        nodesById: { 'client-title': { id: 'client-title', kind: 'element' as const, component: 'native.title', props: { text: 'Clients' } } },
      },
    }
    const operations: ProjectOperation[] = [{ type: 'surface.add', surface: added }]
    document.surfacesById[added.id] = added
    document.surfaceOrder.push(added.id)
    return route.fulfill({ json: { data: { document, operations, surfaceId: added.id, explanation: 'Created Client overview.', removed: [] } } })
  })
  const agent = page.getByRole('complementary', { name: 'Agent', exact: true })
  await agent.getByRole('button', { name: 'Reconnect' }).click()
  await agent.getByRole('textbox', { name: 'Message Agent' }).fill('Create a Client overview page with a heading named Clients.')
  await agent.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.frameLocator('iframe[title="After preview"]').getByRole('heading', { name: 'Clients', exact: true })).toBeVisible({ timeout: 20_000 })
  await agent.getByRole('button', { name: 'Apply changes', exact: true }).click()
  await expect(page).toHaveURL(/pages\/agent-overview\/design$/)
  await expect(page.frameLocator(canvas).getByText('Clients', { exact: true })).toBeVisible()
  await expect(page.locator('.revision-state')).toContainText('Autosaved')
  await page.evaluate(() => {
    const url = new URL(location.href)
    url.searchParams.delete('workspace')
    history.replaceState(history.state, '', url)
  })
  await page.reload()
  await expect(page).toHaveURL(/pages\/agent-overview\/design$/)
  await page.getByRole('button', { name: 'Show preview', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Page preview' }).frameLocator(experience).getByRole('heading', { name: 'Clients', exact: true })).toBeVisible({ timeout: 20_000 })
})

test('keeps the artboard fixed across studio breakpoints and opens resources without squeezing the canvas', async ({ page }) => {
  await newPage(page)
  const canvasPanel = page.locator('[data-workspace-panel="canvas"]')
  const resource = page.locator('[data-workspace-panel="palette"]')
  const agentPanel = page.locator('[data-workspace-panel="properties"]')
  const sheet = page.locator('.mx-config-form-designer__canvas-sheet')
  const surface = page.locator('.embedded-designer')
  await expect(sheet).toHaveAttribute('data-intrinsic-width', '1440')
  await page.locator('[data-sidebar-trigger="palette"]').click()
  await expect(resource).toBeHidden()

  for (const width of [1366, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(resource).toBeVisible()
    await expect(agentPanel).toBeVisible()
    await expect.poll(async () => (await canvasPanel.boundingBox())?.width).toBe(width - 248 - 272)
  }

  await page.setViewportSize({ width: 1024, height: 768 })
  await expect(surface).toHaveAttribute('data-workspace-mode', 'dock')
  await expect(agentPanel).toBeVisible()
  await expect(resource).toBeHidden()
  const dockWidth = (await canvasPanel.boundingBox())!.width
  await page.locator('[data-sidebar-trigger="palette"]').click()
  await expect(resource).toBeVisible()
  expect((await canvasPanel.boundingBox())!.width).toBe(dockWidth)
  expect((await resource.boundingBox())!.x).toBeLessThan((await agentPanel.boundingBox())!.x)
  await page.getByRole('button', { name: 'Swap Agent and resources' }).click()
  expect((await resource.boundingBox())!.x).toBeGreaterThan((await agentPanel.boundingBox())!.x)
  await page.getByRole('button', { name: 'Close resources', exact: true }).click()
  await expect(resource).toBeHidden()

  await page.setViewportSize({ width: 820, height: 1180 })
  await expect(surface).toHaveAttribute('data-workspace-mode', 'medium')
  await expect(agentPanel).toBeHidden()
  await page.locator('[data-sidebar-trigger="properties"]').click()
  await expect(agentPanel).toBeVisible()
  expect((await agentPanel.boundingBox())!.x).toBe(0)
  await page.locator('[data-sidebar-trigger="palette"]').click()
  await expect(resource).toBeVisible()
  await expect(agentPanel).toBeHidden()
  await expect(sheet).toHaveAttribute('data-intrinsic-width', '1440')
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(resource).toBeHidden()
  await expect(agentPanel).toBeVisible()
})

test.describe('touch studio', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('adds and drags with touch, opens long-press commands and moves a zoomed canvas', async ({ page, context }) => {
    await newPage(page)
    const mobile = page.getByRole('tablist', { name: 'Designer navigation', exact: true })
    const design = page.frameLocator(canvas)
    const sheet = page.locator('.mx-config-form-designer__canvas-sheet')
    const viewport = page.locator('[data-canvas-camera-viewport]')
    await expect(sheet).toHaveAttribute('data-intrinsic-width', '390')
    await mobile.getByRole('tab', { name: 'Components', exact: true }).tap()
    await material(page, 'native.title').tap()
    const title = design.getByText('Heading', { exact: true })
    await expect(title).toBeVisible()
    await expect(mobile.getByRole('tab', { name: 'Canvas', exact: true })).toHaveAttribute('aria-selected', 'true')

    const client = await context.newCDPSession(page)
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: { x: number, y: number, id: number }[]) =>
      client.send('Input.dispatchTouchEvent', { type, touchPoints })
    const heading = (await title.boundingBox())!
    await touch('touchStart', [{ x: heading.x + 20, y: heading.y + heading.height / 2, id: 1 }])
    await expect(page.locator('[data-designer-context-menu]')).toBeVisible()
    await expect(page.locator('[data-designer-context-menu]').getByRole('menuitem', { name: 'Duplicate', exact: true })).toBeVisible()
    await touch('touchEnd', [])
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-designer-context-menu]')).toBeHidden()

    const viewportBox = (await viewport.boundingBox())!
    const x = viewportBox.width / 2
    const y = viewportBox.y + 120
    const camera = page.locator('[data-camera-scale]')
    const startingScale = Number(await camera.getAttribute('data-camera-scale'))
    await touch('touchStart', [{ x: x - 44, y, id: 1 }, { x: x + 44, y, id: 2 }])
    await touch('touchMove', [{ x: x - 85, y, id: 1 }, { x: x + 85, y, id: 2 }])
    await touch('touchEnd', [])
    await expect.poll(async () => Number(await camera.getAttribute('data-camera-scale'))).toBeGreaterThan(startingScale + 0.2)
    const initialScroll = await viewport.evaluate(element => element.scrollLeft)
    await touch('touchStart', [{ x: x - 20, y, id: 1 }, { x: x + 70, y, id: 2 }])
    await touch('touchMove', [{ x: x - 65, y, id: 1 }, { x: x + 25, y, id: 2 }])
    await touch('touchEnd', [])
    await expect.poll(() => viewport.evaluate(element => element.scrollLeft)).toBeGreaterThan(initialScroll + 15)
    expect(await page.evaluate(() => visualViewport?.scale)).toBe(1)

    await mobile.getByRole('tab', { name: 'Components', exact: true }).tap()
    const grip = page.locator('[data-material-touch-grip="native.button"]')
    await grip.scrollIntoViewIfNeeded()
    const grab = (await grip.boundingBox())!
    const px = grab.x + grab.width / 2
    const py = grab.y + grab.height / 2
    await touch('touchStart', [{ x: px, y: py, id: 1 }])
    await touch('touchMove', [{ x: px, y: py - 22, id: 1 }])
    await touch('touchMove', [{ x, y: y + 70, id: 1 }])
    await expect(page.locator('.embedded-designer')).toHaveAttribute('data-dragging-material', 'true')
    await touch('touchEnd', [])
    await expect(design.getByText('Button', { exact: true })).toBeVisible()
  })

  test('fits the dock above a reduced visual viewport and keeps preview input through full screen', async ({ page }) => {
    await page.addInitScript(() => {
      class TestVisualViewport extends EventTarget {
        height = window.innerHeight
        offsetTop = 0
        scale = 1
      }
      Object.defineProperty(window, 'visualViewport', { configurable: true, value: new TestVisualViewport() })
    })
    await newPage(page)
    const agent = page.getByRole('complementary', { name: 'Agent', exact: true })
    const composer = agent.getByRole('textbox', { name: 'Message Agent' })
    await composer.tap()
    await page.evaluate(() => {
      Object.assign(window.visualViewport!, { height: 438, offsetTop: 18 })
      window.visualViewport!.dispatchEvent(new Event('resize'))
    })
    await expect(page.locator('.workbench-app')).toHaveAttribute('data-keyboard-open', 'true')
    const field = (await composer.boundingBox())!
    expect(field.y + field.height).toBeLessThanOrEqual(456)
    await composer.blur()
    await page.evaluate(() => {
      Object.assign(window.visualViewport!, { height: innerHeight, offsetTop: 0 })
      window.visualViewport!.dispatchEvent(new Event('resize'))
    })
    await page.getByRole('tab', { name: 'Components', exact: true }).tap()
    await material(page, 'native.input').tap()
    await page.getByRole('button', { name: 'Show preview', exact: true }).tap()
    const preview = page.getByRole('region', { name: 'Page preview', exact: true })
    const runtime = preview.frameLocator(experience)
    const input = runtime.getByRole('textbox').first()
    await input.fill('Value preserved')
    await preview.getByRole('button', { name: 'Full-screen preview', exact: true }).tap()
    await expect(input).toHaveValue('Value preserved')
    await expect(composer).toBeVisible()
    expect((await preview.boundingBox())!.height).toBeGreaterThan(400)
    await preview.getByRole('button', { name: 'Exit full screen', exact: true }).tap()
    await expect(input).toHaveValue('Value preserved')
  })
})
