import type { ProjectDocument, ProjectOperation } from '@moluoxixi/config-form-model'
import type { StudioProposalEvent } from '@moluoxixi/config-form-studio/client'
import type { Locator, Page } from '@playwright/test'
import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { openProperties, openWorkspaceResource, runWorkspaceAction, setWorkbenchDevice } from './helpers'

const canvas = 'iframe[data-design-runtime-variant="canvas"]'
const experience = 'iframe[data-preview-runtime-host]'
const projectName = 'Service request'
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAIAAABvFaqvAAAAKklEQVR4nGPQcU+jCmIYNWgQGPTu21+saBgYNBrYo4E9qMJoGAf20DcIAGJKep9YFxp5AAAAAElFTkSuQmCC', 'base64')

function agentStream(...events: StudioProposalEvent[]) {
  return { contentType: 'application/x-ndjson', body: `${events.map(event => JSON.stringify(event)).join('\n')}\n` }
}

async function connectTestAgent(agent: Locator): Promise<void> {
  const ready = agent.getByText('Model ready', { exact: true })
  const reconnect = agent.getByRole('button', { name: 'Reconnect', exact: true })
  await expect(ready.or(reconnect)).toBeVisible()
  if (await reconnect.isVisible())
    await reconnect.click()
  await expect(ready).toBeVisible()
}

function material(page: Page, key: string) {
  return page.locator(`[data-material-key="${key}"]`)
}

async function insertMaterial(page: Page, key: string): Promise<void> {
  await openWorkspaceResource(page, 'Components')
  await material(page, key).click()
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
  await page.getByRole('button', { name: 'Find a component', exact: true }).click()
  const search = page.getByRole('textbox', { name: 'Search materials' })
  await expect(search).toBeFocused()
  await search.fill('Heading')
  await search.press('ArrowDown')
  const heading = material(page, 'native.title')
  await expect(heading).toBeFocused()
  await expect(page.getByRole('region', { name: 'Resources drawer', exact: true })).toBeVisible()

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
  await openWorkspaceResource(page, 'Pages')
  await page.getByRole('button', { name: 'New page', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Page created.' })).toBeVisible()
  await openWorkspaceResource(page, 'Components')
  await insertMaterial(page, 'native.section')
  await insertMaterial(page, 'native.title')
  await editText(page, 'Section heading')

  await openWorkspaceResource(page, 'Layers')
  const layers = page.getByRole('tree', { name: 'Page layers', exact: true })
  const heading = layers.getByRole('treeitem', { name: /Section heading/ })
  await expect(heading).toHaveAttribute('aria-level', '2')
  await heading.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Outdent', exact: true }).click()
  await expect(heading).toHaveAttribute('aria-level', '1')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(heading).toHaveAttribute('aria-level', '2')

  const resize = page.getByRole('separator', { name: 'Resize navigator', exact: true })
  const initialWidth = Number(await resize.getAttribute('aria-valuenow'))
  await resize.press('Shift+ArrowRight')
  await expect(resize).toHaveAttribute('aria-valuenow', String(initialWidth + 40))
  await resize.dblclick()
  await expect(resize).toHaveAttribute('aria-valuenow', String(initialWidth))
})

test('duplicates, switches and deletes a page from the resources panel', async ({ page }) => {
  await newPage(page)
  await openWorkspaceResource(page, 'Pages')
  const pages = page.getByRole('listbox', { name: 'Pages', exact: true })
  const actions = page.getByRole('button', { name: 'Actions', exact: true })
  await actions.click()
  await page.getByRole('menuitem', { name: 'Duplicate page', exact: true }).click()
  const copy = pages.getByRole('option', { name: /copy/ })
  await copy.click()
  await expect(page.locator('.workspace-context__current')).toContainText('Service request copy')
  await openWorkspaceResource(page, 'Pages')
  await expect(copy).toHaveAttribute('aria-selected', 'true')
  await actions.click()
  await page.getByRole('menuitem', { name: 'Delete page', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete page', exact: true }).click()
  await openWorkspaceResource(page, 'Pages')
  await expect(copy).toHaveCount(0)
  await expect(pages.getByRole('option')).toHaveAttribute('aria-selected', 'true')
  await page.reload()
  await expect(page.getByRole('region', { name: 'Design editor', exact: true })).toBeVisible()
})

async function addImage(page: Page): Promise<void> {
  await openWorkspaceResource(page, 'Data')
  await page.getByRole('button', { name: 'Quick edit', exact: true }).click()
  const assets = page.getByRole('dialog', { name: 'Assets', exact: true })
  await assets.locator('[data-asset-resource-file] input[type="file"]').setInputFiles({
    name: 'service-icon.png',
    mimeType: 'image/png',
    buffer: image,
  })
  await expect(assets.locator('[data-asset-resource-editor]')).toContainText('service-icon.png')
  await assets.locator('.el-dialog__headerbtn').click()
  await openWorkspaceResource(page, 'Components')
  await page.getByRole('combobox', { name: 'Material source' }).press('Enter')
  await page.getByRole('option', { name: 'Built-in components' }).click()
  await insertMaterial(page, 'native.image')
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
  await openWorkspaceResource(page, 'Components')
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

  await insertMaterial(page, 'native.title')
  await editText(page, projectName)
  await expect(grid.getByText(projectName, { exact: true })).toBeVisible()
  await openWorkspaceResource(page, 'Layers')
  await page.locator(`[data-layer-id="${gridId}"] .designer-layer-select`).click()
  await openWorkspaceResource(page, 'Components')
  await insertMaterial(page, 'native.input')
  const inspector = page.getByRole('complementary', { name: 'Properties', exact: true })
  await openProperties(page)
  const label = inspector.getByRole('textbox', { name: 'Label', exact: true })
  await label.fill('Request details')
  await label.press('Tab')

  await insertMaterial(page, 'native.button')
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

  await insertMaterial(page, 'native.button')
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

  await openWorkspaceResource(page, 'Components')
  const libraries = page.getByRole('button', { name: 'Component libraries', exact: true })
  await libraries.click()
  await page.getByRole('button', { name: 'Import Ant Design Vue', exact: true }).click()
  await insertMaterial(page, 'antd.input')
  await openProperties(page)
  const placeholder = inspector.getByRole('textbox', { name: 'Placeholder', exact: true })
  await placeholder.fill('Optional reference')
  await placeholder.press('Tab')
  await openWorkspaceResource(page, 'Components')
  await libraries.click()
  await page.getByRole('button', { name: 'Import Element Plus', exact: true }).click()
  await insertMaterial(page, 'element.text')
  await editText(page, 'Requests are reviewed within one business day.')

  await addImage(page)

  await expect(page.locator('.revision-state')).toContainText(/Saved|Autosaved/)
  await page.reload()
  await expect(page.frameLocator(canvas).getByText(projectName, { exact: true })).toBeVisible()
  await openWorkspaceResource(page, 'Components')
  await page.getByRole('combobox', { name: 'Material source' }).press('Enter')
  await expect(page.getByRole('option', { name: 'Ant Design Vue' })).toBeVisible()
  await expect(page.getByRole('option', { name: 'Element Plus' })).toBeVisible()
  await page.keyboard.press('Escape')
  await openWorkspaceResource(page, 'Layers')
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
  await setWorkbenchDevice(page, 'Mobile')
  await expect(page.locator('.preview-stage')).toHaveAttribute('data-viewport', 'mobile')
  await expect.poll(rowOffset).toBeGreaterThan(36)
  await page.screenshot({ path: testInfo.outputPath('mobile-preview.png') })

  await runWorkspaceAction(page, 'Handoff')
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
})

test('reviews and applies an AI proposal as one undoable design edit with a test provider', async ({ page }, testInfo) => {
  await newPage(page)
  await addImage(page)
  await insertMaterial(page, 'native.button')
  await editText(page, 'Send request')

  const assistantPanel = page.getByRole('complementary', { name: 'Agent', exact: true })
  await expect(assistantPanel.getByRole('status')).toHaveText('Workspace disconnected')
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
    return route.fulfill(agentStream({ type: 'proposal', data: { document: input.document, operations: [operation], explanation: 'Updated button color and width.', removed: [] } }))
  })
  await connectTestAgent(assistantPanel)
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
  const comparisonViewport = page.locator('.el-select__wrapper')
    .filter({ has: page.getByRole('combobox', { name: 'Comparison viewport' }) })
  await comparisonViewport.click()
  await page.getByRole('option', { name: 'Phone · 390 px' }).click()
  await assistantPanel.getByRole('button', { name: 'Discard', exact: true }).click()
  await expect(after).toHaveCount(0)
  await composer.fill('Make the button blue and 120 pixels wide.')
  await send.click()
  await expect(after).toHaveCSS('width', '120px', { timeout: 20_000 })
  await expect(comparisonViewport).toContainText('Phone · 390 px')
  await page.screenshot({ path: testInfo.outputPath('ai-review-test-provider.png') })
  await assistantPanel.getByRole('button', { name: 'Apply changes' }).click()
  await expect(assistantPanel.getByText('Applied', { exact: true })).toBeVisible()
  const committed = page.frameLocator(canvas).getByText('Send request', { exact: true })
  await expect(committed).toHaveCSS('width', '120px')
  const notice = page.getByRole('status').filter({ hasText: 'Changes applied. Undo restores the previous design.' })
  await expect(notice).toBeVisible()
  const toast = (await notice.boundingBox())!
  const dock = (await assistantPanel.boundingBox())!
  expect(toast.y + toast.height).toBeLessThan(dock.y)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(committed).not.toHaveCSS('width', '120px')
})

test('resizes the Agent history while keeping the composer and resource drawer independent', async ({ page }) => {
  await newPage(page)
  const editor = page.locator('.editor-pane')
  const resource = page.getByRole('region', { name: 'Resources drawer', exact: true })
  const agent = page.getByRole('complementary', { name: 'Agent', exact: true })
  const composer = agent.getByRole('textbox', { name: 'Message Agent' })
  const history = agent.getByRole('log')
  const toggle = agent.getByRole('button', { name: 'Conversation and progress' })
  const width = (await editor.boundingBox())!.width
  await expect(resource).toBeHidden()
  await expect(history).toBeHidden()
  await composer.fill('Keep this draft while changing the layout.')
  await toggle.click()
  await expect(history).toBeVisible()
  const initialHeight = (await history.boundingBox())!.height
  const resize = agent.getByRole('separator', { name: 'Resize Agent conversation' })
  const handle = (await resize.boundingBox())!
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(handle.x + handle.width / 2, handle.y - 65, { steps: 8 })
  await page.mouse.up()
  await expect.poll(async () => (await history.boundingBox())!.height).toBeGreaterThan(initialHeight + 50)
  const tallerHeight = (await history.boundingBox())!.height

  await openWorkspaceResource(page, 'Pages')
  await expect(resource).toBeVisible()
  expect((await editor.boundingBox())!.width).toBe(width)
  await toggle.click()
  await expect(history).toBeHidden()
  await expect(composer).toHaveValue('Keep this draft while changing the layout.')
  await expect(resource).toBeVisible()
  await toggle.click()
  await expect.poll(async () => (await history.boundingBox())!.height).toBe(tallerHeight)

  await runWorkspaceAction(page, 'Full-screen preview')
  await expect(page.getByRole('navigation', { name: 'Designer navigation' })).toBeHidden()
  await expect(resource).toBeHidden()
  await expect(composer).toHaveValue('Keep this draft while changing the layout.')
  await runWorkspaceAction(page, 'Exit full screen')
  await expect(page.getByRole('button', { name: 'Design', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(resource).toBeVisible()
  expect((await editor.boundingBox())!.width).toBe(width)
  await expect.poll(async () => (await history.boundingBox())!.height).toBe(tallerHeight)
})

test('continues the same Agent conversation in full preview and restores the design selection on exit', async ({ page }) => {
  await newPage(page)
  await insertMaterial(page, 'native.button')
  await editText(page, 'Continue')
  const context = page.getByRole('complementary', { name: 'Agent', exact: true })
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
      return route.fulfill(agentStream({ type: 'proposal', data: { document: input.document, operations: [], explanation: 'This is the Continue button.', removed: [] } }))
    }
    expect(input.context).toEqual({ mode: 'fullscreen', breakpoint: 'mobile' })
    expect(input.history[0]?.content).toBe('Give me a summary of this button.')
    expect(input.history[1]?.content).toContain('This is the Continue button.')
    const nodeId = input.selectedIds[0]!
    const node = input.document.surfacesById[input.surfaceId]!.graph.nodesById[nodeId]!
    node.props = { ...node.props, text: 'Confirm visit' }
    const operation: ProjectOperation = { type: 'node.props', surfaceId: input.surfaceId, nodeId, props: node.props }
    return route.fulfill(agentStream(
      { type: 'progress', stage: 'context' },
      { type: 'progress', stage: 'changes', count: 1 },
      { type: 'proposal', data: { document: input.document, operations: [operation], explanation: 'Renamed the selected button.', removed: [] } },
    ))
  })
  await connectTestAgent(context)
  const composer = context.getByRole('textbox', { name: 'Message Agent' })
  await composer.fill('Give me a summary of this button.')
  await context.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(context.getByText('This is the Continue button.', { exact: true })).toBeVisible()
  await context.getByRole('button', { name: 'Conversation and progress' }).click()
  await expect(context.getByText('This is the Continue button.', { exact: true })).toBeHidden()
  await page.getByRole('button', { name: 'Show preview', exact: true }).click()
  await setWorkbenchDevice(page, 'Mobile')
  await runWorkspaceAction(page, 'Full-screen preview')
  await expect(page.locator('[data-workspace-panel="palette"]')).toBeHidden()
  await expect(page.locator('[data-workspace-panel="properties"]')).toBeHidden()
  await expect(page.locator('.studio-assistant-dock')).toBeVisible()
  const previewArea = page.getByRole('region', { name: 'Page preview', exact: true })
  const previewBounds = (await previewArea.boundingBox())!
  const dockBounds = (await page.locator('.studio-assistant-dock').boundingBox())!
  expect(previewBounds.width).toBe(page.viewportSize()?.width)
  expect(dockBounds.y).toBeGreaterThanOrEqual(previewBounds.y + previewBounds.height - 1)
  await expect(context.getByText('This is the Continue button.', { exact: true })).toBeHidden()
  await context.getByRole('button', { name: 'Conversation and progress' }).click()
  await expect(context.getByText('This is the Continue button.', { exact: true })).toBeVisible()
  await composer.fill('Rename it to Confirm visit.')
  await composer.press('Enter')
  const runtime = previewArea.frameLocator(experience)
  await expect(runtime.getByRole('button', { name: 'Confirm visit', exact: true })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('status', { name: 'Agent draft preview', exact: true })).toBeVisible()
  await context.getByRole('button', { name: 'Apply changes', exact: true }).click()
  await expect(runtime.getByRole('button', { name: 'Confirm visit', exact: true })).toBeVisible()
  await expect(page.getByRole('status', { name: 'Agent draft preview', exact: true })).toBeHidden()
  await runWorkspaceAction(page, 'Exit full screen')
  await expect(page.getByRole('navigation', { name: 'Designer navigation' })).toBeVisible()
  await page.getByRole('button', { name: 'Design', exact: true }).click()
  await openWorkspaceResource(page, 'Layers')
  await expect(page.getByRole('treeitem', { selected: true })).toContainText('Confirm visit')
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
    return route.fulfill(agentStream({ type: 'proposal', data: { document, operations, surfaceId: added.id, explanation: 'Created Client overview.', removed: [] } }))
  })
  const agent = page.getByRole('complementary', { name: 'Agent', exact: true })
  await connectTestAgent(agent)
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
  test.setTimeout(120_000)
  await newPage(page)
  const editor = page.locator('.editor-pane')
  const resource = page.getByRole('region', { name: 'Resources drawer', exact: true })
  const agent = page.getByRole('complementary', { name: 'Agent', exact: true })
  const composer = agent.getByRole('textbox', { name: 'Message Agent' })
  const sheet = page.locator('.mx-config-form-designer__canvas-sheet')
  const camera = page.locator('[data-camera-scale]')
  const more = page.getByRole('button', { name: 'More actions', exact: true })
  await setWorkbenchDevice(page, 'Desktop')
  for (const [width, height] of [[1920, 1080], [1440, 900], [1366, 768], [1280, 800], [1024, 768], [900, 700], [820, 1180], [768, 1024], [390, 844], [360, 800]] as const) {
    await page.setViewportSize({ width, height })
    await expect(sheet).toHaveAttribute('data-intrinsic-width', '1440')
    if (width <= 390)
      await expect.poll(async () => Number(await camera.getAttribute('data-camera-scale'))).toBeLessThan(0.3)
    await expect(composer).toBeInViewport({ ratio: 1 })
    await expect(more).toBeInViewport({ ratio: 1 })
    const canvasBefore = await editor.boundingBox()
    await openWorkspaceResource(page, 'Pages')
    await expect(resource).toBeInViewport({ ratio: 0.99 })
    expect(await editor.boundingBox()).toEqual(canvasBefore)
    await resource.getByRole('button', { name: 'Close resources', exact: true }).click()
    await expect(resource).toBeHidden()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }

  await page.getByRole('button', { name: 'Show preview', exact: true }).click()
  await expect(page.locator('.preview-stage')).toHaveAttribute('data-viewport', 'desktop')
  await setWorkbenchDevice(page, 'Mobile')
  await expect(page.locator('.preview-stage')).toHaveAttribute('data-viewport', 'mobile')
  await expect(page.locator('.preview-stage')).toBeInViewport({ ratio: 0.99 })
  await expect(composer).toBeInViewport({ ratio: 1 })
})

test.describe('touch studio', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('adds and drags with touch, opens long-press commands and moves a zoomed canvas', async ({ page, context }) => {
    await newPage(page)
    const mobile = page.getByRole('navigation', { name: 'Designer navigation', exact: true })
    const design = page.frameLocator(canvas)
    const sheet = page.locator('.mx-config-form-designer__canvas-sheet')
    const viewport = page.locator('[data-canvas-camera-viewport]')
    await expect(sheet).toHaveAttribute('data-intrinsic-width', '390')
    await mobile.getByRole('button', { name: 'Components', exact: true }).tap()
    await material(page, 'native.title').tap()
    const title = design.getByText('Heading', { exact: true })
    await expect(title).toBeVisible()
    await expect(mobile.getByRole('button', { name: 'Components', exact: true })).toHaveAttribute('aria-expanded', 'false')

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
    const x = viewportBox.x + viewportBox.width / 2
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

    await mobile.getByRole('button', { name: 'Components', exact: true }).tap()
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
    await page.getByRole('button', { name: 'Components', exact: true }).tap()
    await material(page, 'native.input').tap()
    await page.getByRole('button', { name: 'Show preview', exact: true }).tap()
    const preview = page.getByRole('region', { name: 'Page preview', exact: true })
    const runtime = preview.frameLocator(experience)
    const input = runtime.getByRole('textbox').first()
    await input.fill('Value preserved')
    await runWorkspaceAction(page, 'Full-screen preview')
    await expect(input).toHaveValue('Value preserved')
    await expect(composer).toBeVisible()
    expect((await preview.boundingBox())!.height).toBeGreaterThan(400)
    await page.getByRole('button', { name: 'Exit full screen', exact: true }).tap()
    await expect(input).toHaveValue('Value preserved')
  })
})
