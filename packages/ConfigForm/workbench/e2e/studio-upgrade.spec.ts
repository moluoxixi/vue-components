import type { ProjectDocument, ProjectOperation } from '@moluoxixi/config-form-model'
import type { Page } from '@playwright/test'
import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'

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
  await expect(page.getByRole('region', { name: 'Design editor' })).toBeVisible()
  await expect(page.frameLocator(canvas).locator('[data-mode="design"]')).toBeAttached()
}

async function editText(page: Page, value: string): Promise<void> {
  const input = page.getByRole('complementary', { name: 'Properties', exact: true }).getByRole('textbox', { name: 'Text', exact: true })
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

  const sheet = page.locator('.mx-config-form-designer__canvas-sheet')
  const source = await heading.boundingBox()
  const target = await sheet.boundingBox()
  expect(source && target).toBeTruthy()
  await page.mouse.move(source!.x + 16, source!.y + source!.height / 2)
  await page.mouse.down()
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
    await expect.poll(async () => (await camera.boundingBox())?.width ?? 0).toBeGreaterThan(640)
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
  const inspector = page.getByRole('complementary', { name: 'Properties', exact: true })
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
  const mobileCanvas = page.frameLocator('#current iframe').locator('[data-preview-breakpoint="mobile"][data-camera-scale]')
  await expect.poll(async () => Number(await mobileCanvas.getAttribute('data-camera-scale'))).toBeGreaterThan(0.8)
  await page.screenshot({ path: testInfo.outputPath('compare-mobile.png') })
})

test('reviews and applies an AI proposal as one undoable design edit with a test provider', async ({ page }, testInfo) => {
  await newPage(page)
  await addImage(page)
  await material(page, 'native.button').click()
  await editText(page, 'Send request')

  const assistant = page.getByRole('button', { name: 'AI edit', exact: true })
  await assistant.click()
  const assistantPanel = page.getByRole('complementary', { name: 'AI edit', exact: true })
  await expect(assistantPanel.getByText(/local ConfigForm workspace/)).toBeVisible()
  await expect(assistantPanel.getByRole('button', { name: 'Generate proposal' })).toBeDisabled()
  await assistantPanel.getByRole('button', { name: 'Close AI edit' }).click()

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
  await assistant.click()
  await assistantPanel.getByRole('textbox', { name: 'Describe the change' }).fill('Make the button blue and 120 pixels wide.')
  await assistantPanel.getByRole('button', { name: 'Generate proposal' }).click()
  const before = page.frameLocator('iframe[title="Before preview"]').getByRole('button', { name: 'Send request' })
  const after = page.frameLocator('iframe[title="After preview"]').getByRole('button', { name: 'Send request' })
  await expect(before).not.toHaveCSS('width', '120px')
  await expect(after).toHaveCSS('width', '120px')
  for (const title of ['Before preview', 'After preview']) {
    const asset = page.frameLocator(`iframe[title="${title}"]`).getByRole('img', { name: 'Service icon' })
    await expect(asset).toHaveAttribute('src', /^blob:/u)
    await expect.poll(() => asset.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBe(24)
  }
  await assistantPanel.getByRole('button', { name: 'Discard proposal' }).click()
  await expect(after).toHaveCount(0)
  await assistantPanel.getByRole('button', { name: 'Generate proposal' }).click()
  await expect(after).toHaveCSS('width', '120px')
  await page.screenshot({ path: testInfo.outputPath('ai-review-test-provider.png') })
  await assistantPanel.getByRole('button', { name: 'Apply changes' }).click()
  await expect(assistantPanel).not.toBeVisible()
  const committed = page.frameLocator(canvas).getByText('Send request', { exact: true })
  await expect(committed).toHaveCSS('width', '120px')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(committed).not.toHaveCSS('width', '120px')
})
