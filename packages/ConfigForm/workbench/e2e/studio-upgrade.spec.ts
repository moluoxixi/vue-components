import type { ChatHistoryEntry, ChatHistorySummary } from '@moluoxixi/ai-chat/protocol'
import type { ProjectDialogSurface, ProjectDocument, ProjectOperation, ProjectPageSurface } from '@moluoxixi/config-form-model'
import type { StudioProposalEvent } from '@moluoxixi/config-form-studio/client'
import type { Locator, Page } from '@playwright/test'
import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import { applyProjectTransaction } from '@moluoxixi/config-form-model'
import { createStudioNode, getStudioComponentRegistry } from '@moluoxixi/config-form-studio'
import { expect, test } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { openProperties, openWorkspaceResource, runWorkspaceAction, setWorkbenchDevice, showWorkbenchDesign } from './helpers'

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

async function newPage(page: Page, mode: 'design' | 'preview' = 'design'): Promise<void> {
  await page.goto('/#/projects')
  await page.locator('[data-project-create]').click()
  const dialog = page.locator('.project-creation-dialog:visible')
  await dialog.getByRole('textbox', { name: 'Project name', exact: true }).fill(projectName)
  await expect(dialog.getByRole('radio', { name: 'Built-in components' })).toBeChecked()
  await dialog.locator('[data-project-create-submit]').click()
  await expect(page.getByRole('button', { name: 'Hide preview', exact: true })).toHaveAttribute('aria-pressed', 'true', { timeout: 20_000 })
  if (mode === 'design') {
    await showWorkbenchDesign(page)
    await expect(page.frameLocator(canvas).locator('[data-mode="design"]')).toBeAttached({ timeout: 20_000 })
  }
}

async function editText(page: Page, value: string): Promise<void> {
  const inspector = await openProperties(page)
  const input = inspector.getByRole('textbox', { name: 'Text', exact: true })
  await input.fill(value)
  await input.press('Tab')
}

test('guides the first edit from a blank preview without adding content to the page', async ({ page }) => {
  await newPage(page, 'preview')
  const guide = page.locator('[data-preview-start]')
  await expect(guide.getByRole('button', { name: 'Start from a template' })).toBeVisible()
  await expect(page.frameLocator(experience).getByText('Add your first component')).toHaveCount(0)
  await guide.getByRole('button', { name: 'Add your first component' }).click()
  await expect(page.getByRole('textbox', { name: 'Search materials' })).toBeFocused()
  await material(page, 'native.input').click()
  await insertMaterial(page, 'native.button')
  await page.getByRole('button', { name: 'Show preview', exact: true }).click()
  await expect(page.frameLocator(experience).getByRole('textbox')).toHaveCount(1)
  await expect(page.frameLocator(experience).getByRole('button')).toHaveCount(1)
  await expect(guide).toHaveCount(0)
})

test('keeps Agent drafts from both tabs and ignores exits without edits', async ({ page, context }) => {
  test.slow()
  await newPage(page, 'preview')
  const url = page.url()
  const field = (tab: Page) => tab.getByRole('textbox', { name: 'Message Agent' })
  const exit = async (tab: Page) => {
    await tab.goto('/#/projects')
    await expect(tab.getByRole('heading', { name: 'My projects', exact: true })).toBeVisible()
  }
  const other = await context.newPage()
  await field(page).fill('Original draft')
  await exit(page)
  await Promise.all([page.goto(url), other.goto(url)])
  for (const tab of [page, other])
    await expect(field(tab)).toHaveValue('Original draft')
  await field(page).fill('Newer draft')
  await exit(page)
  await exit(other)
  await Promise.all([page.goto(url), other.goto(url)])
  for (const tab of [page, other])
    await expect(field(tab)).toHaveValue('Newer draft')
  await field(page).fill('First window')
  await exit(page)
  await field(other).fill('Second window')
  await other.getByRole('button', { name: 'Reload conversations' }).click()
  await expect(field(other)).toHaveValue('Second window')
  await other.getByLabel('Chat history', { exact: true }).click()
  const panel = other.getByRole('group', { name: 'Conversations', exact: true })
  await expect(panel.getByRole('listitem')).toHaveCount(2)
  await panel.getByRole('button', { name: 'First window', exact: true }).click()
  await expect(field(other)).toHaveValue('First window')
  await other.close()
})

test('edits directly, fits beside the inspector and preserves the chosen device across resizes', async ({ page }) => {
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

  await page.setViewportSize({ width: 900, height: 760 })
  await expect(sheet).toHaveAttribute('data-sheet-breakpoint', 'tablet')
  await expect(sheet).toHaveAttribute('data-intrinsic-width', '768')
  const inspector = page.locator('[data-workspace-panel="properties"]')
  await expect(inspector).toBeVisible()
  const canvasBox = (await camera.boundingBox())!
  expect(canvasBox.x + canvasBox.width).toBeLessThanOrEqual((await inspector.boundingBox())!.x + 1)
  await expect(sheet).toBeInViewport({ ratio: 0.99 })
  await page.getByRole('button', { name: 'Properties inspector', exact: true }).click()
  await expect(inspector).toBeHidden()
  await setWorkbenchDevice(page, 'Desktop')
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
  await expect(page.getByRole('button', { name: 'Hide preview', exact: true })).toHaveAttribute('aria-pressed', 'true')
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
  await showWorkbenchDesign(page)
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
  await page.getByRole('button', { name: 'Design', exact: true }).click()
  await page.getByRole('button', { name: 'Show preview', exact: true }).click()
  await expect(preview.getByRole('textbox', { name: 'Request details' })).toHaveValue('Custom request')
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
  await expect(page.locator('[data-export-data-boundary]')).toContainText('Success messages do not save entries')
  const downloaded = page.waitForEvent('download')
  await downloadButton.click()
  const archive = testInfo.outputPath('studio-vue.zip')
  await (await downloaded).saveAs(archive)
  const files = unzipSync(new Uint8Array(await readFile(archive)))
  const entry = Object.keys(files).find(path => path.endsWith('src/views/home/index.vue'))
  expect(entry).toBeTruthy()
  const sourceCode = strFromU8(files[entry!]!)
  const main = Object.keys(files).find(path => path.endsWith('src/main.ts'))
  const entrySource = strFromU8(files[main!]!)
  expect(entrySource).toContain('Input as AInput')
  expect(entrySource).toContain('ElText')
  expect(entrySource).not.toMatch(/\.use\((?:Antd|ElementPlus)\)/)
  const readme = Object.keys(files).find(path => path.endsWith('README.md'))
  expect(strFromU8(files[readme!]!)).toContain('不会保存访客填写的数据')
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
  const changeRequest = 'Make the button blue and 120 pixels wide. Keep its current label, align it with the form, and preserve the existing click action.'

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
    expect(input.message).toBe(changeRequest)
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
  await composer.fill(changeRequest)
  await send.click()
  const proposal = assistantPanel.getByRole('log').getByRole('region', { name: 'Change proposal' })
  const approve = proposal.getByRole('button', { name: 'Approve', exact: true })
  await expect(approve).toBeDisabled()
  const headerReview = assistantPanel.locator('.ai-chat-workspace__actions').getByRole('button', { name: 'Open pending proposal' })
  const viewport = page.viewportSize()!
  for (const width of [360, 781]) {
    await page.setViewportSize({ ...viewport, width })
    await expect(headerReview).toHaveText('')
    await expect(headerReview).toBeInViewport({ ratio: 1 })
  }
  await headerReview.hover()
  await expect(page.getByRole('tooltip').filter({ hasText: 'Open pending proposal' })).toBeVisible()
  await page.setViewportSize(viewport)
  await headerReview.click()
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
  await page.getByRole('button', { name: 'Back to Agent', exact: true }).click()
  await composer.fill(changeRequest)
  await assistantPanel.getByRole('button', { name: 'Queue message' }).click()
  await proposal.getByRole('button', { name: 'Reject', exact: true }).click()
  await expect(after).toHaveCount(0)
  await expect(assistantPanel.getByText('Rejected', { exact: true })).toBeVisible()
  await expect(approve).toBeDisabled()
  await proposal.getByRole('button', { name: 'Review changes' }).click()
  await expect(after).toHaveCSS('width', '120px', { timeout: 20_000 })
  await expect(comparisonViewport).toContainText('Phone · 390 px')
  await page.screenshot({ path: testInfo.outputPath('ai-review-test-provider.png') })
  await page.evaluate(() => {
    const url = new URL(location.href)
    url.searchParams.delete('workspace')
    history.replaceState(history.state, '', url)
  })
  await page.reload()
  await assistantPanel.getByRole('button', { name: 'Show chat history', exact: true }).click()
  await expect(approve).toBeDisabled()
  await proposal.getByRole('button', { name: 'Review changes' }).click()
  await expect(after).toHaveCSS('width', '120px', { timeout: 20_000 })
  await page.getByRole('button', { name: 'Approve and apply', exact: true }).click()
  await expect(assistantPanel.getByText('Applied', { exact: true })).toBeVisible()
  await showWorkbenchDesign(page)
  const committed = page.frameLocator(canvas).getByText('Send request', { exact: true })
  await expect(committed).toHaveCSS('width', '120px')
  const notice = page.getByRole('status').filter({ hasText: 'Changes applied. Undo restores the previous design.' })
  await expect(notice).toBeVisible()
  const toast = (await notice.boundingBox())!
  const input = (await composer.boundingBox())!
  expect(toast.y + toast.height).toBeLessThan(input.y)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(committed).not.toHaveCSS('width', '120px')
})

test('shares Agent approval settings and fully applies interaction edits and removals in automatic mode', async ({ page }) => {
  await newPage(page)
  await insertMaterial(page, 'native.button')
  await editText(page, 'Send request')
  const agent = page.getByRole('complementary', { name: 'Agent', exact: true })
  const composer = agent.getByRole('textbox', { name: 'Message Agent' })
  const settings = page.getByRole('dialog', { name: 'Workbench settings' })
  const picker = (level: string) => agent.getByLabel(`Agent approval level · ${level}`, { exact: true })
  const proposal = agent.getByRole('region', { name: 'Change proposal' })
  const applied = agent.getByText('Applied automatically', { exact: true })
  const button = page.frameLocator(canvas).getByText('Send request', { exact: true })
  async function ask(message: string): Promise<void> {
    await composer.fill(message)
    await composer.press('Enter')
  }

  await expect(picker('Review every change')).toBeVisible()
  await page.getByRole('button', { name: 'Workbench settings', exact: true }).click()
  await settings.locator('.agent-approval-settings .el-select__wrapper').click()
  await page.getByRole('option', { name: 'Smart approval', exact: true }).click()
  await settings.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(picker('Smart approval')).toBeVisible()

  await page.evaluate(() => {
    const url = new URL(location.href)
    url.searchParams.set('workspace', location.origin)
    history.replaceState(history.state, '', url)
  })
  await page.route('**/ai/status', route => route.fulfill({ json: { data: { configured: true, provider: 'test' } } }))
  await page.route('**/ai/propose', (route) => {
    const { document, surfaceId, message } = route.request().postDataJSON() as { document: ProjectDocument, surfaceId: string, message: string }
    const surface = document.surfacesById[surfaceId]!
    const nodeId = surface.graph.root[0]!.nodeId
    const node = surface.graph.nodesById[nodeId]!
    let operation: ProjectOperation
    const removed: string[] = []
    if (message === 'Widen this button.') {
      node.props = { ...node.props, style: { ...(node.props.style as object), width: '120px' } }
      operation = { type: 'node.props', surfaceId, nodeId, props: node.props }
    }
    else if (message === 'Show a confirmation on click.' || message === 'Replace the confirmation.') {
      const replacing = message === 'Replace the confirmation.'
      const id = replacing ? 'queued-confirmation' : 'confirmation'
      surface.interactions = [{ kind: 'primaryUiAction', id, nodeId, trigger: 'activate', action: { kind: 'notify', message: replacing ? 'Request queued' : 'Request sent' } }]
      if (replacing)
        removed.push('Removed one interaction rule')
      operation = { type: 'surface.interactions', surfaceId, interactions: surface.interactions }
    }
    else if (message === 'Remove the confirmation.') {
      surface.interactions = []
      removed.push('Removed one interaction rule')
      operation = { type: 'surface.interactions', surfaceId, interactions: surface.interactions }
    }
    else {
      expect(message).toBe('Remove the button.')
      surface.graph.root = []
      delete surface.graph.nodesById[nodeId]
      surface.interactions = []
      removed.push('Send request')
      operation = { type: 'node.remove', surfaceId, nodeId }
    }
    return route.fulfill(agentStream({ type: 'proposal', data: { document, surfaceId, operations: [operation], explanation: message, removed } }))
  })
  await connectTestAgent(agent)
  await ask('Widen this button.')
  await expect(applied).toBeVisible()
  await expect(proposal).toHaveCount(0)
  await expect(button).toHaveCSS('width', '120px')
  await agent.getByRole('button', { name: 'Undo this change' }).click()
  await expect(button).not.toHaveCSS('width', '120px')
  await ask('Show a confirmation on click.')
  await expect(proposal).toBeVisible()
  await proposal.getByRole('button', { name: 'Reject', exact: true }).click()

  const viewport = page.viewportSize()!
  const menu = agent.getByRole('group', { name: 'Agent approval level' })
  await picker('Smart approval').click()
  await expect(menu).toBeInViewport({ ratio: 1 })
  const menuBounds = (await menu.boundingBox())!
  const triggerBounds = (await picker('Smart approval').boundingBox())!
  expect(menuBounds.x).toBeCloseTo(triggerBounds.x, 0)
  expect(triggerBounds.y - menuBounds.y - menuBounds.height).toBeCloseTo(6, 0)
  await picker('Smart approval').press('Escape')
  await page.setViewportSize({ width: 320, height: 800 })
  await picker('Smart approval').click()
  await expect(menu).toBeInViewport({ ratio: 1 })
  for (const icon of ['hand', 'shield-check', 'shield-alert'])
    await expect(menu.locator(`.lucide-${icon}`)).toBeVisible()
  const descriptions = menu.locator('small')
  await expect(descriptions).toHaveCount(3)
  for (const description of await descriptions.all()) {
    await expect(description).toHaveCSS('white-space', 'nowrap')
    expect(await description.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  }
  await expect(menu.getByRole('button', { name: 'Smart approval', exact: true })).toHaveAttribute('aria-pressed', 'true')
  const automaticOption = menu.getByRole('button', { name: 'Apply automatically', exact: true })
  const warningColor = await automaticOption.evaluate(element => getComputedStyle(element).color)
  await expect(menu.getByRole('button', { name: 'Review every change', exact: true })).not.toHaveCSS('color', warningColor)
  await automaticOption.click()
  await expect(picker('Apply automatically')).toHaveCSS('color', warningColor)
  await page.setViewportSize(viewport)

  await ask('Show a confirmation on click.')
  await expect(applied).toHaveCount(1)
  await expect(proposal).toHaveCount(0)
  await page.getByRole('button', { name: 'Show preview', exact: true }).click()
  const runtime = page.locator('.preview-workspace').frameLocator(experience)
  const previewButton = runtime.getByRole('button', { name: 'Send request', exact: true })
  const notice = runtime.getByRole('status')
  await previewButton.click()
  await expect(notice).toHaveText('Request sent')

  await ask('Replace the confirmation.')
  await expect(applied).toHaveCount(2)
  await previewButton.click()
  await expect(notice).toHaveText('Request queued')

  await ask('Remove the confirmation.')
  await expect(applied).toHaveCount(3)
  await previewButton.click()
  await expect(notice).toHaveCount(0)

  await ask('Remove the button.')
  await expect(applied).toHaveCount(4)
  await expect(proposal).toHaveCount(0)
  await expect(previewButton).toHaveCount(0)
  await agent.getByRole('button', { name: 'Undo this change' }).click()
  await expect(previewButton).toBeVisible()

  await page.evaluate(() => {
    const url = new URL(location.href)
    url.searchParams.delete('workspace')
    history.replaceState(history.state, '', url)
  })
  await page.reload()
  await expect(picker('Apply automatically')).toBeVisible()
})

test('starts in preview and reviews, applies and runs a multi-page Agent proposal', async ({ page }) => {
  test.slow()
  await newPage(page, 'preview')
  const preview = page.locator('.preview-workspace')
  await expect(preview.locator('.preview-canvas')).toHaveCSS('background-image', 'none')
  await page.evaluate(() => {
    const url = new URL(location.href)
    url.searchParams.set('workspace', location.origin)
    history.replaceState(history.state, '', url)
  })
  await page.route('**/ai/status', route => route.fulfill({ json: { data: { configured: true, provider: 'test' } } }))
  await page.route('**/ai/propose', async (route) => {
    const { document, surfaceId } = route.request().postDataJSON() as { document: ProjectDocument, surfaceId: string }
    const graph = document.surfacesById[surfaceId]!.graph
    const start = createStudioNode({ preset: 'studio', id: 'go-details', component: 'native.button', props: { text: 'See details' } })
    const detailsButton = createStudioNode({ preset: 'studio', id: 'open-dialog', component: 'native.button', props: { text: 'Open confirmation' } })
    const dialogText = createStudioNode({ preset: 'studio', id: 'confirmation-text', component: 'native.title', props: { text: 'Your visit is ready' } })
    const detail: ProjectPageSurface = {
      id: 'visit-details',
      kind: 'page',
      name: 'Visit details',
      route: '/details',
      parameters: [],
      outputs: [],
      graph: { ...graph, ...detailsButton },
      interactions: [{ kind: 'primaryUiAction', id: 'show-confirmation', nodeId: 'open-dialog', trigger: 'activate', action: { kind: 'open', targetSurfaceId: 'visit-confirmation', parameters: [] } }],
    }
    const dialog: ProjectDialogSurface = {
      id: 'visit-confirmation',
      kind: 'dialog',
      name: 'Confirmation',
      parameters: [],
      outputs: [],
      interactions: [],
      graph: { ...graph, ...dialogText },
      presentation: { kind: 'dialog', title: 'Confirmation', width: { desktop: { value: 560, unit: 'px' } }, mask: true, close: { escape: true, mask: true, button: true } },
    }
    const operations: ProjectOperation[] = [
      { type: 'surface.add', surface: dialog },
      { type: 'surface.add', surface: detail },
      { type: 'node.insert', surfaceId, subgraph: start, target: { parentId: null } },
      { type: 'surface.interactions', surfaceId, interactions: [{ kind: 'primaryUiAction', id: 'see-details', nodeId: 'go-details', trigger: 'activate', action: { kind: 'navigate', targetSurfaceId: detail.id, parameters: [] } }] },
    ]
    const result = applyProjectTransaction(document, { id: 'visit-flow', label: 'Build a visit flow', operations }, { registry: getStudioComponentRegistry('studio') })
    if (!result.success)
      throw new Error(JSON.stringify(result.diagnostics))
    await route.fulfill(agentStream({ type: 'proposal', data: { document: result.document, surfaceId, operations, explanation: 'Created a visit flow.', removed: [] } }))
  })
  const agent = page.getByRole('complementary', { name: 'Agent', exact: true })
  await connectTestAgent(agent)
  await agent.getByRole('textbox', { name: 'Message Agent' }).fill('Connect the request page, details page and confirmation dialog.')
  await agent.getByRole('button', { name: 'Send', exact: true }).click()
  await agent.getByRole('button', { name: 'Review changes', exact: true }).click()
  await expect(agent).toBeHidden()
  const after = page.frameLocator('iframe[title="After preview"]')
  await after.getByRole('button', { name: 'See details' }).click()
  await after.getByRole('button', { name: 'Open confirmation' }).click()
  await expect(after.getByRole('dialog', { name: 'Confirmation' }).getByText('Your visit is ready')).toBeVisible()

  await page.locator('.studio-assistant-review__surface .el-select__wrapper').click()
  await page.getByRole('option', { name: 'Visit details', exact: true }).click()
  await expect(after.getByRole('button', { name: 'Open confirmation' })).toBeVisible()
  await page.getByRole('button', { name: 'Approve and apply' }).click()

  const live = preview.frameLocator(experience)
  await live.getByRole('button', { name: 'See details' }).click()
  const context = agent.getByRole('button', { name: 'Attached context' })
  await expect(context).toHaveText('Visit details')
  await live.getByRole('button', { name: 'Open confirmation' }).click()
  const confirmation = live.getByRole('dialog', { name: 'Confirmation' })
  await expect(confirmation).toBeVisible()
  await expect(live.locator('.mx-prototype-host__overlay')).toHaveCount(1)
  await expect(context).toHaveText('Confirmation')
  await confirmation.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(confirmation).toBeHidden()
  await expect(context).toHaveText('Visit details')
  const navigation = page.locator('[data-preview-location]')
  await expect(navigation).toContainText('Visit details')
  await expect(page.locator('.workbench-topbar')).toContainText('Visit details')
  await navigation.getByRole('button', { name: 'Back to start' }).click()
  await live.getByRole('button', { name: 'See details' }).click()
  await live.getByRole('button', { name: 'Open confirmation' }).click()
  await expect(page.locator('.workbench-topbar')).toContainText('Confirmation')
  await navigation.getByRole('button', { name: 'Edit dialog' }).click()
  await expect(page).toHaveURL(/\/pages\/visit-confirmation\/design$/)
  await expect(page.frameLocator(canvas).getByText('Your visit is ready', { exact: true })).toBeVisible()
})

test('animates the Agent panel in place and preserves focus during rapid toggles', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await newPage(page)
  const agent = page.getByRole('complementary', { name: 'Agent', exact: true })
  const panel = agent.locator('.ai-chat-workspace__panel')
  const collapse = agent.getByRole('button', { name: 'Collapse Agent', exact: true })
  const launcher = agent.getByRole('button', { name: 'Expand Agent', exact: true })
  const composer = agent.getByRole('textbox', { name: 'Message Agent', exact: true })
  await composer.fill('Keep this draft.')
  const original = (await panel.boundingBox())!
  await panel.evaluate((element) => {
    element.addEventListener('transitionrun', (event) => {
      if (event.target === element && (event as TransitionEvent).propertyName === 'opacity') {
        const { left, width } = element.getBoundingClientRect()
        element.setAttribute(element.hasAttribute('inert') ? 'data-test-closing-center' : 'data-test-opening-center', String(left + width / 2))
      }
    })
  })
  await collapse.press('Enter')
  await expect(launcher).toBeFocused()
  await expect(panel).toHaveAttribute('data-test-closing-center', /\d/)
  expect(Number(await panel.getAttribute('data-test-closing-center'))).toBeCloseTo(original.x + original.width / 2, 0)
  await expect(panel).toBeHidden()
  await launcher.press('Enter')
  await expect(panel).toHaveAttribute('data-test-opening-center', /\d/)
  await expect(collapse).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(collapse).toBeFocused()
  await expect(composer).toHaveValue('Keep this draft.')

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await agent.getByRole('button', { name: 'Open full-page chat', exact: true }).click()
  await collapse.press('Enter')
  await expect(panel).toBeHidden()
  await launcher.press('Enter')
  await expect(agent).toHaveAttribute('data-layout', 'page')
  await expect(panel).toHaveCSS('transition-duration', '0s')
  await expect(composer).toHaveValue('Keep this draft.')
})

test('sends element annotations and keeps the Agent draft and active request through collapse', async ({ page }) => {
  await newPage(page)
  const agent = page.getByRole('complementary', { name: 'Agent', exact: true })
  const composer = agent.getByRole('textbox', { name: 'Message Agent' })
  const annotation = page.getByRole('dialog', { name: 'Element annotation' })
  const notes = agent.getByRole('list', { name: 'Pending annotations' })
  const selection = page.locator('[data-editor-focus-node-id]')
  const canvasArea = page.locator('.editor-pane')
  const dock = page.locator('.studio-assistant-dock')
  const collapse = agent.getByRole('button', { name: 'Collapse Agent' })
  const launcher = agent.getByRole('button', { name: 'Expand Agent' })

  await expect(dock).toHaveAttribute('data-layout', 'bottom')
  await expect(agent.locator('header').getByRole('button', { name: 'Collapse Agent' })).toBeVisible()

  await insertMaterial(page, 'native.title')
  const headingId = await selection.getAttribute('data-editor-focus-node-id')
  const resourceClose = page.getByRole('button', { name: 'Close resources' })
  if (await resourceClose.isVisible())
    await resourceClose.click()
  await page.getByRole('button', { name: 'Add annotation', exact: true }).click()
  const noteInput = annotation.getByRole('textbox', { name: 'Annotation text' })
  await expect(noteInput).toBeFocused()
  await expect(annotation.getByRole('button', { name: 'Add to Agent' })).toBeDisabled()
  await noteInput.fill('Shorten this heading.')
  await noteInput.press('Enter')
  await expect(agent.getByText('1 annotation', { exact: true })).toBeVisible()
  await expect(notes).toBeHidden()
  await agent.getByRole('button', { name: 'Open full-page chat', exact: true }).click()
  await agent.getByText('1 annotation', { exact: true }).click()
  await expect(notes).toContainText('Shorten this heading.')
  await notes.getByRole('button', { name: 'Edit annotation for Heading' }).click()
  await noteInput.fill('Shorten this heading to two words.')
  await annotation.getByRole('button', { name: 'Save annotation' }).click()
  await agent.getByRole('button', { name: 'Return to bottom chat', exact: true }).click()

  await insertMaterial(page, 'native.button')
  const buttonId = await selection.getAttribute('data-editor-focus-node-id')
  await editText(page, 'Send request')
  await page.getByRole('button', { name: 'Show preview', exact: true }).click()
  const previewButton = page.frameLocator(experience).getByRole('button', { name: 'Send request', exact: true })
  await previewButton.evaluate(button => button.addEventListener('click', () => button.setAttribute('data-activated', 'true')))
  await expect(page.locator('.workbench-topbar').getByRole('button', { name: 'Annotate preview', exact: true })).toHaveCount(0)
  await agent.getByRole('button', { name: 'Annotate preview', exact: true }).click()
  await previewButton.click()
  await expect(previewButton).not.toHaveAttribute('data-activated')
  await noteInput.fill('Make the button label shorter.')
  await annotation.getByRole('button', { name: 'Add to Agent' }).click()
  await expect(agent.getByText('2 annotations', { exact: true })).toBeVisible()
  const marker = page.frameLocator(experience).getByRole('button', { name: 'Edit annotation 2 · Send request', exact: true })
  const markerBounds = (await marker.boundingBox())!
  const buttonBounds = (await previewButton.boundingBox())!
  const markerCenter = markerBounds.x + markerBounds.width / 2
  expect(markerCenter).toBeGreaterThan(buttonBounds.x)
  expect(markerCenter).toBeLessThan(buttonBounds.x + buttonBounds.width + 1)
  await previewButton.click()
  await noteInput.fill('Temporary note for deletion.')
  await noteInput.press('Enter')
  await agent.getByText('3 annotations', { exact: true }).click()
  await notes.getByRole('listitem').filter({ hasText: 'Temporary note for deletion.' }).getByRole('button', { name: 'Remove annotation for Send request' }).click()
  await expect(notes.getByRole('listitem')).toHaveCount(2)
  await agent.getByRole('button', { name: 'Exit annotation mode', exact: true }).click()
  await previewButton.click()
  await expect(previewButton).toHaveAttribute('data-activated', 'true')

  await composer.fill('Keep the existing layout.')
  const canvasBounds = await canvasArea.boundingBox()
  await collapse.click()
  await expect(composer).toBeHidden()
  await expect(agent.getByRole('status')).toHaveText('2 annotations')
  await expect(launcher).toBeFocused()
  const bubble = (await launcher.boundingBox())!
  const viewport = page.viewportSize()!
  expect(bubble.x + bubble.width).toBeCloseTo(viewport.width - 16, 0)
  expect(bubble.y + bubble.height).toBeCloseTo(viewport.height - 16, 0)
  expect(await canvasArea.boundingBox()).toEqual(canvasBounds)
  await runWorkspaceAction(page, 'Full-screen preview')
  await expect(composer).toBeHidden()
  await runWorkspaceAction(page, 'Exit full screen')
  await launcher.hover()
  await expect(composer).toHaveValue('Keep the existing layout.')
  await expect(composer).toBeVisible()
  await agent.getByText('2 annotations', { exact: true }).click()
  await expect(notes.getByRole('listitem')).toHaveCount(2)

  const gate = Promise.withResolvers<void>()
  await page.evaluate(() => {
    const url = new URL(location.href)
    url.searchParams.set('workspace', location.origin)
    history.replaceState(history.state, '', url)
  })
  await page.route('**/ai/status', route => route.fulfill({ json: { data: { configured: true, provider: 'test' } } }))
  await page.route('**/ai/propose', async (route) => {
    const input = route.request().postDataJSON() as { document: ProjectDocument, selectedIds: string[], message: string, annotations: { target: { nodeId: string }, text: string }[] }
    expect(input.selectedIds).toEqual([headingId, buttonId])
    expect(input.message).toContain('Keep the existing layout.')
    expect(input.annotations).toMatchObject([
      { target: { nodeId: headingId }, text: 'Shorten this heading to two words.' },
      { target: { nodeId: buttonId }, text: 'Make the button label shorter.' },
    ])
    await gate.promise
    await route.fulfill(agentStream({ type: 'proposal', data: { document: input.document, operations: [], explanation: 'Both annotations were read.', removed: [] } }))
  })
  await connectTestAgent(agent)
  try {
    await agent.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(agent.getByRole('button', { name: 'Stop', exact: true })).toBeVisible()
    await collapse.click()
    await expect(agent.getByRole('status')).toHaveText('Working')
    await expect(launcher.locator('.ai-chat-spinner')).toHaveCSS('animation-name', 'ai-chat-spin')
  }
  finally {
    gate.resolve()
  }
  await expect(launcher.locator('.ai-chat-spinner')).toHaveCount(0)
  await launcher.press('Enter')
  await expect(agent.getByText('Both annotations were read.')).toBeVisible()
  await expect(notes).toHaveCount(0)
})

test('restores an unfinished canvas annotation and sends a numbered area annotation with both targets', async ({ page }) => {
  await newPage(page)
  await insertMaterial(page, 'native.title')
  await insertMaterial(page, 'native.button')
  const closeResources = page.getByRole('button', { name: 'Close resources' })
  if (await closeResources.isVisible())
    await closeResources.click()
  const design = page.frameLocator(canvas)
  const annotation = page.getByRole('dialog', { name: 'Element annotation' })
  const note = annotation.getByRole('textbox', { name: 'Annotation text' })
  const title = design.getByText('Heading', { exact: true })
  const button = design.getByText('Button', { exact: true })
  const identify = (element: Element) => element.closest('[data-config-node-id]')?.getAttribute('data-config-node-id')
  const titleId = await title.evaluate(identify)
  const buttonId = await button.evaluate(identify)
  const agent = page.getByRole('complementary', { name: 'Agent', exact: true })
  const annotateTool = agent.getByRole('button', { name: 'Annotate canvas', exact: true })
  const notes = agent.getByRole('list', { name: 'Pending annotations' })
  const projectId = new URL(page.url()).hash.split('/')[2]!
  const unfinished = 'Keep the heading short.'

  async function clickTitle(): Promise<void> {
    const bounds = (await title.boundingBox())!
    await page.mouse.click(bounds.x + 18, bounds.y + bounds.height / 2)
  }

  await annotateTool.click()
  await clickTitle()
  await note.fill(unfinished)
  await note.press('Escape')
  await expect(annotation).toBeHidden()
  await expect(notes).toBeHidden()
  await expect.poll(() => page.evaluate(async ({ id, modulePath }) => {
    const { LocalStorageAdapter } = await import(modulePath) as typeof import('../src/storage')
    const storage = await LocalStorageAdapter.open()
    try {
      return JSON.stringify(await storage.records.get('conversations', id))
    }
    finally { storage.close() }
  }, { id: projectId, modulePath: '/src/storage/index.ts' })).toContain(unfinished)
  await expect(page.locator('.revision-state')).toContainText('Autosaved')
  await page.reload()
  await showWorkbenchDesign(page)
  await annotateTool.click()
  await clickTitle()
  await expect(note).toHaveValue(unfinished)
  await annotation.getByRole('button', { name: 'Cancel', exact: true }).click()
  await clickTitle()
  await expect(note).toHaveValue('')
  await note.press('Escape')

  const head = (await title.boundingBox())!
  const action = (await button.boundingBox())!
  await page.mouse.move(head.x + 10, head.y + 3)
  await page.mouse.down()
  await page.mouse.move(action.x + Math.min(60, action.width - 3), action.y + action.height - 2, { steps: 7 })
  await expect(design.locator('.runtime-host-annotation-outline.is-region')).toBeVisible()
  await page.mouse.up()
  await expect(annotation).toContainText('2 elements')
  await note.fill('Align these two elements.')
  await note.press('Control+Enter')
  await agent.getByText('1 annotation', { exact: true }).click()
  await expect(notes.getByRole('listitem')).toHaveText(/1.*2 elements.*Align these two elements/)
  const pin = design.getByRole('button', { name: 'Edit annotation 1 · 2 elements', exact: true })
  await pin.click()
  await expect(note).toHaveValue('Align these two elements.')
  await note.fill('Use the same left edge for both.')
  await annotation.getByRole('button', { name: 'Save annotation' }).click()
  await agent.getByRole('button', { name: 'Exit annotation mode', exact: true }).click()
  await page.getByRole('button', { name: 'Show preview', exact: true }).click()
  const previewPin = page.frameLocator(experience).getByRole('button', { name: 'Edit annotation 1 · 2 elements', exact: true })
  await expect(previewPin).toBeVisible()
  await agent.getByText('1 annotation', { exact: true }).click()
  await notes.getByRole('button', { name: 'Locate annotation for 2 elements' }).click()
  await expect(previewPin).toBeFocused()

  await page.evaluate(() => {
    const url = new URL(location.href)
    url.searchParams.set('workspace', location.origin)
    history.replaceState(history.state, '', url)
  })
  await page.route('**/ai/status', route => route.fulfill({ json: { data: { configured: true, provider: 'test' } } }))
  await page.route('**/ai/propose', (route) => {
    const input = route.request().postDataJSON()
    expect(input.selectedIds).toEqual([titleId, buttonId])
    expect(input.annotations).toMatchObject([{ target: { nodeId: titleId, relatedNodeIds: [buttonId] }, text: 'Use the same left edge for both.' }])
    return route.fulfill(agentStream({ type: 'proposal', data: { document: input.document, operations: [], explanation: 'Read the area note.', removed: [] } }))
  })
  await connectTestAgent(agent)
  await agent.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(agent.getByText('Read the area note.', { exact: true })).toBeVisible()
  await expect(notes).toBeHidden()
})

test('prioritizes a queued message and resumes the queue only after reviewing and approving its changes', async ({ page }) => {
  await newPage(page)
  await insertMaterial(page, 'native.button')
  await editText(page, 'Send request')
  const agent = page.getByRole('complementary', { name: 'Agent', exact: true })
  const composer = agent.getByRole('textbox', { name: 'Message Agent' })
  const queued = agent.getByRole('region', { name: 'Queued messages', exact: true })
  const proposal = agent.getByRole('log').getByRole('region', { name: 'Change proposal' })
  const calls: string[] = []
  const releaseFirst = Promise.withResolvers<void>()
  const original = 'Check the button placement.'
  const firstDraft = 'Try another label for the selected button. Keep its layout and interactions exactly as they are while checking the alternatives.'
  const priority = 'Rename the button to Save.'
  const deleted = 'Remove this queued request.'
  const following = 'Check the approved label.'

  await page.evaluate(() => {
    const url = new URL(location.href)
    url.searchParams.set('workspace', location.origin)
    history.replaceState(history.state, '', url)
  })
  await page.route('**/ai/status', route => route.fulfill({ json: { data: { configured: true, provider: 'test' } } }))
  await page.route('**/ai/propose', async (route) => {
    const { document, surfaceId, selectedIds, message } = route.request().postDataJSON() as { document: ProjectDocument, surfaceId: string, selectedIds: string[], message: string }
    const nodeId = selectedIds[0]!
    const node = document.surfacesById[surfaceId]!.graph.nodesById[nodeId]!
    calls.push(message)
    if (calls.length === 1) {
      await releaseFirst.promise
      await route.abort().catch(() => {})
      return
    }
    if (message === priority) {
      expect(node.props.text).toBe('Send request')
      node.props = { ...node.props, text: 'Save' }
      const operation: ProjectOperation = { type: 'node.props', surfaceId, nodeId, props: node.props }
      await route.fulfill(agentStream({ type: 'proposal', data: { document, operations: [operation], explanation: 'Proposed the Save label.', removed: [] } }))
      return
    }
    expect(node.props.text).toBe('Save')
    await route.fulfill(agentStream({ type: 'proposal', data: { document, operations: [], explanation: `Checked: ${message}`, removed: [] } }))
  })
  await connectTestAgent(agent)
  await composer.fill(original)
  await agent.getByRole('button', { name: 'Send', exact: true }).click()
  try {
    await expect.poll(() => calls).toEqual([original])
    for (const message of [deleted, firstDraft, following]) {
      await composer.fill(message)
      await agent.getByRole('button', { name: 'Queue message' }).click()
    }
    const row = (message: string) => queued.getByRole('listitem').filter({ hasText: message })
    const more = (message: string) => row(message).getByRole('button', { name: 'More queued message actions' })
    await expect(queued.getByRole('listitem')).toHaveCount(3)
    const expandQueued = row(firstDraft).getByRole('button', { name: firstDraft, exact: true })
    await expect(expandQueued).toHaveAttribute('aria-expanded', 'false')
    await expandQueued.click()
    await expect(expandQueued).toHaveAttribute('aria-expanded', 'true')
    await agent.getByRole('button', { name: 'Open full-page chat', exact: true }).click()
    await expect(agent).toHaveAttribute('data-layout', 'page')
    await expect(expandQueued).toHaveAttribute('aria-expanded', 'true')
    await expandQueued.click()
    await row(deleted).getByRole('button', { name: 'Remove queued message' }).click()
    await test.step('Shows a grabbing cursor and a whole-row preview during reorder', async () => {
      const dragImages = await page.evaluateHandle(() => {
        const images: { tag: string, text?: string }[] = []
        const setDragImage = DataTransfer.prototype.setDragImage
        DataTransfer.prototype.setDragImage = function (element, x, y) {
          images.push({ tag: element.tagName, text: element.querySelector('.ai-chat-queue__preview')?.textContent?.trim() })
          setDragImage.call(this, element, x, y)
        }
        return images
      })
      const source = (await expandQueued.boundingBox())!
      const target = (await row(following).boundingBox())!
      const targetY = target.y + target.height / 2
      await page.mouse.move(source.x + 12, source.y + source.height / 2)
      await expect(expandQueued).toHaveCSS('cursor', 'grab')
      await page.mouse.down()
      await expect(expandQueued).toHaveCSS('cursor', 'grabbing')
      await page.mouse.move(target.x + 30, targetY, { steps: 6 })
      await page.mouse.move(target.x + 32, targetY)
      await expect(row(firstDraft)).toHaveCSS('opacity', '0.45')
      await expect(row(following)).toHaveAttribute('data-drop', 'after')
      expect(await dragImages.jsonValue()).toEqual([{ tag: 'LI', text: firstDraft }])
      await page.mouse.up()
      await expect(queued.locator('[data-dragging="true"], [data-drop]')).toHaveCount(0)
    })
    await expect(queued.getByRole('listitem')).toHaveText([following, firstDraft].map(text => new RegExp(text)))
    const editAction = row(firstDraft).getByRole('button', { name: 'Edit queued message' })
    await expect(editAction).toBeHidden()
    await more(firstDraft).click()
    await expect(editAction).toBeInViewport()
    await page.keyboard.press('Escape')
    await expect(editAction).toBeHidden()
    await expect(agent).toHaveAttribute('data-layout', 'page')
    await more(firstDraft).click()
    await editAction.click()
    const edit = queued.getByRole('textbox', { name: 'Edit queued message' })
    await expect(edit).toBeFocused()
    await edit.fill(priority)
    await queued.getByRole('button', { name: 'Move queued message earlier' }).click()
    await queued.getByRole('button', { name: 'Save message' }).click()
    await expect(queued.getByRole('listitem')).toHaveText([priority, following].map(text => new RegExp(text)))
    await expect(more(priority)).toBeFocused()
    await more(priority).click()
    await row(priority).getByRole('button', { name: 'Send now' }).click()
    await expect(queued.getByRole('listitem')).toHaveText([original, following].map(text => new RegExp(text)))
    await expect(proposal.getByRole('button', { name: 'Approve', exact: true })).toBeDisabled()
    await expect(proposal.getByText('Edit element properties · Send request')).toBeVisible()
    await agent.getByRole('button', { name: 'Open pending proposal' }).click()
    expect(calls).toEqual([original, priority])
    await expect(page.frameLocator('iframe[title="After preview"]').getByRole('button', { name: 'Save', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Approve and apply', exact: true }).click()
    await expect(agent).toHaveAttribute('data-layout', 'page')
    await expect(agent.getByText(`Checked: ${following}`, { exact: true })).toBeVisible()
    expect(calls).toEqual([original, priority, original, following])
    await expect(queued).toHaveCount(0)
  }
  finally {
    releaseFirst.resolve()
  }
})

test('steers the same running turn from a queued row, composer action and shortcut', async ({ page }) => {
  await newPage(page)
  const agent = page.getByRole('complementary', { name: 'Agent', exact: true })
  const field = agent.getByRole('textbox', { name: 'Message Agent' })
  const transcript = agent.getByRole('log', { name: 'Agent conversation' })
  const queue = agent.getByRole('region', { name: 'Queued messages' })
  const received: string[] = []
  const stream = await page.evaluateHandle(() => {
    const url = new URL(location.href)
    url.searchParams.set('workspace', location.origin)
    history.replaceState(history.state, '', url)
    const fetchOriginal = window.fetch.bind(window)
    let finish: () => void
    window.fetch = async (input, init) => {
      if (typeof input !== 'string' || !input.endsWith('/ai/propose'))
        return fetchOriginal(input, init)
      const { document } = JSON.parse(init?.body as string) as { document: ProjectDocument }
      const encoder = new TextEncoder()
      const body = new ReadableStream({ start(controller) {
        controller.enqueue(encoder.encode(`${JSON.stringify({ type: 'delta', text: 'Reviewing the layout.' })}\n`))
        finish = () => {
          controller.enqueue(encoder.encode(`${JSON.stringify({ type: 'proposal', data: { document, operations: [], explanation: 'Follow-ups received.', removed: [] } })}\n`))
          controller.close()
        }
      } })
      return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson' } })
    }
    return () => finish()
  })
  await page.route('**/ai/status', route => route.fulfill({ json: { data: { configured: true, provider: 'test' } } }))
  await page.route('**/ai/propose/steer', (route) => {
    received.push(route.request().postDataJSON().message)
    return route.fulfill({ json: { data: { accepted: true } } })
  })
  await connectTestAgent(agent)
  await field.fill('Check the layout.')
  await field.press('Enter')
  await expect(transcript.getByText('Reviewing the layout.')).toBeVisible()
  await field.fill('Keep the heading.')
  await field.press('Enter')
  const hideHistory = agent.getByRole('button', { name: 'Hide chat history' })
  const showHistory = agent.getByRole('button', { name: 'Show chat history' })
  await expect(hideHistory.locator('.ai-chat-spinner')).toBeVisible()
  await hideHistory.click()
  await expect(transcript).toBeHidden()
  await expect(queue.getByRole('listitem')).toHaveCount(1)
  await expect(showHistory.locator('.ai-chat-spinner')).toBeVisible()
  await expect(agent.getByRole('button', { name: 'Queue message' })).toBeHidden()
  await expect(agent.getByRole('button', { name: 'Stop', exact: true })).toBeVisible()
  await showHistory.click()
  await expect(transcript).toBeVisible()
  await queue.getByRole('button', { name: 'Steer', exact: true }).click()
  await expect(transcript.getByText('Keep the heading.')).toBeVisible()
  await agent.getByRole('button', { name: 'Open full-page chat', exact: true }).click()
  await page.setViewportSize({ width: 360, height: 800 })
  await field.fill('Keep the current font as well.')
  const guide = agent.getByRole('button', { name: 'Steer current task' })
  await expect(guide).toBeInViewport()
  await guide.click()
  await expect(transcript.getByText('Keep the current font as well.')).toBeVisible()
  await field.fill('Keep the colors.')
  await field.press('Control+Enter')
  await expect(transcript.getByText('Keep the colors.')).toBeVisible()
  expect(received).toEqual(['Keep the heading.', 'Keep the current font as well.', 'Keep the colors.'])
  await expect(queue).toBeHidden()
  await stream.evaluate(finish => finish())
  await expect(transcript.getByText('Follow-ups received.')).toBeVisible()
})

test('manages Agent conversations without visible scrollbars or clipped actions', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await newPage(page)
  const designUrl = page.url()
  const projectId = decodeURIComponent(new URL(designUrl).hash.split('/')[2]!)
  await page.goto('/#/projects')
  await expect(page.getByRole('heading', { name: 'My projects', exact: true })).toBeVisible()
  await page.evaluate(async ({ id, modulePath }) => {
    const { LocalStorageAdapter } = await import(modulePath) as typeof import('../src/storage')
    const storage = await LocalStorageAdapter.open()
    try {
      await storage.records.write('conversations', [{
        key: id,
        value: {
          activeId: '0',
          sessions: Array.from({ length: 16 }, (_, index) => ({
            id: String(index),
            created: index,
            draft: { text: index === 0 ? 'Preserve the archived draft' : '', attachments: [], annotations: [], references: [] },
            pending: [],
            turns: [{ id: `turn-${index}`, prompt: index === 1 ? 'Short title' : `Chat ${index} · ${'Long title '.repeat(8)}`, state: 'done' }],
          })),
        },
      }])
    }
    finally {
      storage.close()
    }
  }, { id: projectId, modulePath: '/src/storage/index.ts' })
  await page.setViewportSize({ width: 320, height: 800 })
  await page.goto(designUrl)
  const agent = page.getByRole('complementary', { name: 'Agent', exact: true })
  const field = agent.getByRole('textbox', { name: 'Message Agent' })
  await expect(field).toHaveValue('Preserve the archived draft')
  const trigger = agent.getByLabel('Chat history', { exact: true })
  const panel = agent.getByRole('group', { name: 'Conversations', exact: true })
  const list = panel.getByRole('list')
  const original = list.getByRole('listitem').filter({ hasText: /^Chat 0 ·/ })
  await trigger.click()
  await expect(panel).toBeInViewport({ ratio: 1 })
  await expect(list).toHaveCSS('scrollbar-width', 'none')
  expect(await list.evaluate(element => element.scrollWidth)).toBe(await list.evaluate(element => element.clientWidth))
  const title = original.getByRole('button', { name: /^Chat 0 ·/ })
  const titleViewport = original.locator('.ai-chat-history__title-viewport')
  const titleText = original.locator('.ai-chat-history__title-text')
  const actions = original.locator('.ai-chat-history__actions')
  await expect(title).toHaveCSS('text-overflow', 'clip')
  expect((await title.boundingBox())?.width).toBe((await original.boundingBox())?.width)
  await expect(actions).toHaveCSS('opacity', '0')
  await expect(titleViewport).toHaveCSS('mask-image', 'none')
  await list.hover()
  await page.mouse.wheel(0, 400)
  await expect.poll(() => list.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
  await original.hover()
  await expect(actions).toHaveCSS('opacity', '1')
  await expect(actions).toHaveCSS('position', 'absolute')
  await expect(actions).toHaveCSS('background-color', await panel.evaluate(element => getComputedStyle(element).backgroundColor))
  await expect(actions).toHaveCSS('mask-image', 'none')
  await expect(titleViewport).toHaveCSS('mask-image', /linear-gradient/)
  const actionBounds = (await actions.boundingBox())!
  const viewportBounds = (await titleViewport.boundingBox())!
  expect(viewportBounds.x + viewportBounds.width).toBeLessThanOrEqual(actionBounds.x + 0.5)
  await expect.poll(() => titleText.evaluate((element) => {
    const transform = getComputedStyle(element).transform
    return transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m41
  })).toBeLessThan(-1)
  await titleText.evaluate(element => element.getAnimations().forEach(animation => animation.finish()))
  const finish = (await titleText.boundingBox())!
  expect(viewportBounds.x + viewportBounds.width - finish.x - finish.width).toBeGreaterThanOrEqual(9)
  expect(await actions.boundingBox()).toEqual(actionBounds)
  const shortTitle = list.getByRole('listitem').filter({ hasText: 'Short title' })
  await shortTitle.hover()
  await expect(titleViewport).toHaveCSS('mask-image', 'none')
  await expect(titleText).toHaveCSS('transform', 'none')
  expect(await shortTitle.locator('.ai-chat-history__title-text').evaluate(element => element.getAnimations().length)).toBe(0)
  await original.hover()
  await original.getByRole('button', { name: 'Archive conversation', exact: true }).click()
  await expect(original).toHaveCount(0)
  await expect(field).toHaveValue('')

  await page.reload()
  await trigger.click()
  await panel.getByRole('button', { name: 'Archived', exact: true }).click()
  await original.getByRole('button', { name: 'Restore conversation', exact: true }).focus()
  await expect(actions).toHaveCSS('opacity', '1')
  await original.getByRole('button', { name: 'Restore conversation', exact: true }).press('Enter')
  await panel.getByRole('button', { name: 'Back to conversations', exact: true }).click()
  await original.getByRole('button', { name: /^Chat 0 ·/ }).click()
  await expect(field).toHaveValue('Preserve the archived draft')

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await trigger.click()
  await original.hover()
  expect(await titleText.evaluate(element => element.getAnimations().length)).toBe(0)
  const deleteButton = original.getByRole('button', { name: 'Delete conversation', exact: true })
  const confirmation = agent.getByRole('dialog', { name: 'Delete conversation', exact: true })
  await deleteButton.click()
  await expect(confirmation).toBeVisible()
  await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(original).toBeVisible()
  await deleteButton.click()
  await confirmation.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(original).toHaveCount(0)
  await expect(field).toHaveValue('')
  await page.reload()
  await trigger.click()
  await expect(list.getByRole('listitem')).toHaveCount(15)
  await expect(original).toHaveCount(0)
})

test('explains model setup and preserves the message and attachment across provider limits', async ({ page }) => {
  await newPage(page, 'preview')
  const agent = page.getByRole('complementary', { name: 'Agent', exact: true })
  const field = agent.getByRole('textbox', { name: 'Message Agent' })
  await page.evaluate(() => {
    const url = new URL(location.href)
    url.searchParams.set('workspace', location.origin)
    history.replaceState(history.state, '', url)
  })
  let configured = false
  await page.route('**/ai/status', route => route.fulfill({ json: { data: { configured } } }))
  await field.fill('Check the attached note')
  const reconnect = agent.getByRole('button', { name: 'Reconnect', exact: true })
  const instructions = agent.getByRole('button', { name: 'Set up model' })
  await expect(reconnect.or(instructions)).toBeVisible()
  if (await reconnect.isVisible())
    await reconnect.click()
  await instructions.click()
  const setup = page.getByRole('dialog', { name: 'Set up an AI model' })
  await expect(setup).toContainText('CONFIG_FORM_AI_MODEL')
  await setup.getByRole('button', { name: 'Check again' }).click()
  await expect(setup.getByRole('alert')).toContainText('No model detected')
  configured = true
  await setup.getByRole('button', { name: 'Check again' }).click()
  await expect(field).toHaveValue('Check the attached note')
  await agent.locator('input[type=file]').first().setInputFiles({ name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('Review this field') })
  await expect(agent.getByRole('list', { name: 'Attachments and references' })).toContainText('note.txt')
  let attempts = 0
  await page.route('**/ai/propose', async (route) => {
    const { attachments, message, document } = route.request().postDataJSON()
    expect(message).toBe('Check the attached note')
    expect(attachments[0]).toMatchObject({ name: 'note.txt', data: 'Review this field' })
    attempts++
    if (attempts === 1)
      return route.fulfill(agentStream({ type: 'error', code: 'AI_QUOTA', message: 'private provider details' }))
    if (attempts < 4)
      return route.fulfill({ status: 429, json: { error: { code: attempts === 2 ? 'AI_RATE_LIMIT' : undefined, message: 'private provider details' } } })
    await route.fulfill(agentStream({ type: 'proposal', data: { document, operations: [], explanation: 'Review complete.', removed: [] } }))
  })
  await field.press('Enter')
  for (const notice of ['Model quota exhausted', 'Too many requests', 'The provider did not specify']) {
    await expect(agent.getByText(notice).last()).toBeVisible()
    await expect(agent).not.toContainText('private provider details')
    await expect(agent.getByRole('region', { name: 'Queued messages' })).toContainText('Check the attached note')
    await agent.getByRole('button', { name: 'Retry message' }).last().click()
  }
  await expect(agent.getByText('Review complete.')).toBeVisible()
  expect(attempts).toBe(4)
})

test('restores a virtualized conversation, retries once and reloads the saved conversation summary', async ({ page }) => {
  await newPage(page)
  await page.route('**/ai/status', route => route.fulfill({ json: { data: {
    configured: true,
    provider: 'test',
    model: 'image-model',
    profiles: [{ id: 'test', provider: 'Local test', models: [{ id: 'image-model', tools: true, images: true, reasoning: [] }] }],
  } } }))
  await page.route('**/ai/models', route => route.fulfill({ json: { data: [{ id: 'test', provider: 'Local test', models: [{ id: 'image-model', tools: true, images: true, reasoning: [] }] }] } }))
  const designUrl = page.url()
  const projectId = decodeURIComponent(new URL(designUrl).hash.split('/')[2]!)
  await page.goto('/#/projects')
  await expect(page.getByRole('heading', { name: 'My projects', exact: true })).toBeVisible()
  await page.evaluate(async ({ id, modulePath }) => {
    const { LocalStorageAdapter } = await import(modulePath) as typeof import('../src/storage')
    const storage = await LocalStorageAdapter.open()
    try {
      await storage.records.write('conversations', [{
        key: id,
        value: {
          activeId: 'long',
          sessions: [{
            id: 'long',
            created: 1,
            draft: { text: 'Recover this message', attachments: [], annotations: [], references: [] },
            pending: [],
            turns: Array.from({ length: 90 }, (_, index) => ({
              id: String(index),
              prompt: `Message ${index}`,
              reply: `Answer ${index}`,
              state: 'done',
            })),
          }],
        },
      }])
    }
    finally {
      storage.close()
    }
  }, { id: projectId, modulePath: '/src/storage/index.ts' })
  await page.goto(designUrl)
  const agent = page.getByRole('complementary', { name: 'Agent', exact: true })
  const field = agent.getByRole('textbox', { name: 'Message Agent' })
  const transcript = agent.getByRole('log', { name: 'Agent conversation' })
  await expect(field).toHaveValue('Recover this message')
  await agent.getByRole('button', { name: 'Show chat history', exact: true }).click()
  await expect(transcript.getByText('Answer 89', { exact: true })).toBeVisible()
  expect(await transcript.locator('article').count()).toBeLessThan(30)
  await transcript.evaluate(element => element.scrollTop = 0)
  await expect(agent.getByRole('button', { name: 'Jump to latest' })).toBeVisible()
  await agent.getByRole('button', { name: 'Jump to latest' }).click()
  await expect(transcript.getByText('Answer 89', { exact: true })).toBeInViewport()
  async function connectMockModel(): Promise<void> {
    const reconnect = agent.getByRole('button', { name: 'Reconnect', exact: true })
    await expect(reconnect).toBeVisible()
    await page.evaluate(() => {
      const url = new URL(location.href)
      url.searchParams.set('workspace', location.origin)
      history.replaceState(history.state, '', url)
    })
    await reconnect.click()
    await expect(agent.getByRole('button', { name: 'Attach files', exact: true })).toBeVisible()
  }
  await connectMockModel()

  await field.evaluate((element, bytes) => {
    const files = new DataTransfer()
    files.items.add(new File([new Uint8Array(bytes)], 'reference.png', { type: 'image/png' }))
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData: files }))
  }, Array.from(image))
  await expect(agent.getByRole('list', { name: 'Attachments and references' })).toContainText('reference.png')
  const summary: ChatHistorySummary = { throughTurnId: '79', text: 'Earlier decisions and page requirements.' }
  let requests = 0
  await page.route('**/ai/propose', async (route) => {
    requests++
    const input = route.request().postDataJSON() as {
      document: ProjectDocument
      message: string
      attachments: { name: string }[]
      history: ChatHistoryEntry[]
      historySummary?: ChatHistorySummary
    }
    if (input.message === 'Continue after reloading') {
      expect(input.historySummary).toEqual(summary)
      expect(input.history[0]?.user).toBe('Message 80')
      expect(input.history.at(-1)?.user).toBe('Recover this message\nAttachment: reference.png')
      await route.fulfill(agentStream({ type: 'proposal', data: { document: input.document, operations: [], explanation: 'Previous decisions restored.', removed: [] } }))
      return
    }
    expect(input.message).toBe('Recover this message')
    expect(input.attachments[0]?.name).toBe('reference.png')
    expect(input.history[0]?.user).toBe('Message 0')
    if (requests === 1) {
      await route.abort('internetdisconnected')
      return
    }
    await route.fulfill(agentStream(
      { type: 'history-summary', summary },
      { type: 'delta', text: '| Check ' },
      { type: 'delta', text: '| Result |\n| --- | --- |\n| Network | Recovered |\n\n```js\nconst ready = true\n```' },
      { type: 'usage', usage: { input: 14, output: 6, total: 20 } },
      { type: 'proposal', data: { document: input.document, operations: [], explanation: '| Check | Result |\n| --- | --- |\n| Network | Recovered |\n\n```js\nconst ready = true\n```', removed: [] } },
    ))
  })
  await field.press('Enter')
  await expect(agent.getByRole('region', { name: 'Queued messages' })).toContainText('Recover this message')
  await agent.getByRole('button', { name: 'Retry message' }).click()
  await expect(transcript.getByRole('cell', { name: 'Recovered' })).toBeVisible()
  await expect(transcript.getByRole('button', { name: 'Copy code' })).toBeVisible()
  await expect(transcript.getByText('20 tokens')).toBeVisible()
  await expect(agent.getByRole('button', { name: 'Stop', exact: true })).toBeHidden()
  expect(requests).toBe(2)
  await page.evaluate(() => {
    const url = new URL(location.href)
    url.searchParams.delete('workspace')
    history.replaceState(history.state, '', url)
  })
  await page.reload()
  await connectMockModel()
  const showHistory = agent.getByRole('button', { name: 'Show chat history', exact: true })
  if (await showHistory.isVisible())
    await showHistory.click()
  await field.fill('Continue after reloading')
  await field.press('Enter')
  await expect(transcript.getByText('Previous decisions restored.', { exact: true })).toBeVisible()
})

test('switches between bottom and full-page Agent without losing the draft', async ({ page }) => {
  await newPage(page)
  const editor = page.locator('.editor-pane')
  const stage = page.locator('#workspace-panel')
  const resource = page.getByRole('region', { name: 'Resources drawer', exact: true })
  const agent = page.getByRole('complementary', { name: 'Agent', exact: true })
  const agentPanel = agent.locator('.ai-chat-workspace__panel')
  const composer = agent.getByRole('textbox', { name: 'Message Agent' })
  const history = agent.getByRole('log')
  const fullPage = agent.getByRole('button', { name: 'Open full-page chat', exact: true })
  const backToBottom = agent.getByRole('button', { name: 'Return to bottom chat', exact: true })
  const bench = (await stage.boundingBox())!
  const canvasBox = (await editor.boundingBox())!
  const bottom = (await agentPanel.boundingBox())!
  expect(canvasBox).toEqual(bench)
  expect(bottom.x + bottom.width / 2).toBeCloseTo(bench.x + bench.width / 2, 0)
  expect(bottom.y).toBeGreaterThan(canvasBox.y)
  expect(bottom.y + bottom.height).toBeCloseTo(bench.y + bench.height - 16, 0)
  await expect(history).toBeHidden()
  await expect(resource).toBeHidden()
  await composer.fill('Keep this draft while changing the layout.')
  await fullPage.click()
  await expect(agent).toHaveAttribute('data-layout', 'page')
  await expect(editor).toHaveAttribute('inert', '')
  expect(await agentPanel.boundingBox()).toEqual(bench)
  await expect(history).toBeVisible()
  await expect(composer).toHaveValue('Keep this draft while changing the layout.')
  await expect(page.getByRole('button', { name: 'Device size', exact: true })).toBeHidden()

  await backToBottom.click()
  await expect(agent).toHaveAttribute('data-layout', 'bottom')
  await expect(editor).not.toHaveAttribute('inert')
  expect(await editor.boundingBox()).toEqual(canvasBox)
  await expect(composer).toHaveValue('Keep this draft while changing the layout.')
  await fullPage.click()
  await agent.getByRole('button', { name: 'Annotate canvas', exact: true }).click()
  await expect(agent).toHaveAttribute('data-layout', 'bottom')
  await expect(page.getByRole('button', { name: 'Exit annotation mode', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Annotate canvas', exact: true })).toBeVisible()

  await runWorkspaceAction(page, 'Handoff')
  await expect(page.locator('.source-pane')).toBeVisible()
  const launcher = agent.getByRole('button', { name: 'Expand Agent', exact: true })
  await expect(launcher).toBeVisible()
  const sourceStatus = page.locator('.source-workspace__statusbar')
  await expect(sourceStatus).toBeVisible()
  expect((await launcher.boundingBox())!.y).toBeGreaterThanOrEqual((await sourceStatus.boundingBox())!.y)
  await launcher.click()
  await expect(composer).toHaveValue('Keep this draft while changing the layout.')
  await agent.getByRole('button', { name: 'Annotate canvas', exact: true }).click()
  await expect(editor).toBeVisible()
  await expect(agent.getByRole('button', { name: 'Exit annotation mode', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')

  await openWorkspaceResource(page, 'Pages')
  await expect(resource).toBeVisible()
  await runWorkspaceAction(page, 'Full-screen design')
  await expect(page.getByRole('navigation', { name: 'Designer navigation' })).toBeHidden()
  await expect(resource).toBeHidden()
  await expect(page.getByRole('region', { name: 'Design editor' })).toBeVisible()
  const maximizedCanvas = (await editor.boundingBox())!
  const maximizedAgent = (await agentPanel.boundingBox())!
  expect(maximizedCanvas.width).toBe(page.viewportSize()?.width)
  expect(maximizedAgent.y + maximizedAgent.height).toBeCloseTo(maximizedCanvas.y + maximizedCanvas.height - 16, 0)
  await expect(composer).toHaveValue('Keep this draft while changing the layout.')
  await page.keyboard.press('Escape')
  await expect(resource).toBeVisible()
  expect((await editor.boundingBox())!.width).toBe(canvasBox.width)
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
      history: ChatHistoryEntry[]
      context: { mode: string, breakpoint: string }
    }
    expect(input.selectedIds).toHaveLength(1)
    const first = input.message === 'Give me a summary of this button.'
    if (first) {
      expect(input.context.mode).toBe('edit')
      return route.fulfill(agentStream({ type: 'proposal', data: { document: input.document, operations: [], explanation: 'This is the Continue button.', removed: [] } }))
    }
    expect(input.context).toEqual({ mode: 'fullscreen', breakpoint: 'mobile' })
    expect(input.history[0]?.user).toBe('Give me a summary of this button.')
    expect(input.history[0]?.assistant).toContain('This is the Continue button.')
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
  const thread = context.getByRole('log')
  const handle = context.getByRole('separator', { name: 'Resize bottom chat' })
  const threadHeight = (await thread.boundingBox())!.height
  const handleBounds = (await handle.boundingBox())!
  await page.mouse.move(handleBounds.x + handleBounds.width / 2, handleBounds.y + handleBounds.height / 2)
  await page.mouse.down()
  await page.mouse.move(handleBounds.x + handleBounds.width / 2, handleBounds.y + handleBounds.height / 2 - 48)
  await page.mouse.up()
  await expect.poll(async () => (await thread.boundingBox())!.height).toBeGreaterThan(threadHeight + 32)
  await handle.press('ArrowDown')
  await expect.poll(async () => (await thread.boundingBox())!.height).toBeLessThan(threadHeight + 32)
  await context.getByRole('button', { name: 'Hide chat history', exact: true }).click()
  await expect(thread).toBeHidden()
  await expect(composer).toBeVisible()
  await context.getByRole('button', { name: 'Open full-page chat', exact: true }).click()
  await expect(context.getByText('This is the Continue button.', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Show preview', exact: true }).click()
  await expect(context).toHaveAttribute('data-layout', 'bottom')
  await expect(thread).toBeHidden()
  await setWorkbenchDevice(page, 'Mobile')
  await runWorkspaceAction(page, 'Full-screen preview')
  await expect(page.locator('[data-workspace-panel="palette"]')).toBeHidden()
  await expect(page.locator('[data-workspace-panel="properties"]')).toBeHidden()
  const agentPanel = context.locator('.ai-chat-workspace__panel')
  await expect(agentPanel).toBeVisible()
  const previewArea = page.getByRole('region', { name: 'Page preview', exact: true })
  const previewBounds = (await previewArea.boundingBox())!
  const dockBounds = (await agentPanel.boundingBox())!
  expect(previewBounds.width).toBe(page.viewportSize()?.width)
  expect(dockBounds.y + dockBounds.height).toBeCloseTo(previewBounds.y + previewBounds.height - 16, 0)
  await composer.fill('Rename it to Confirm visit.')
  await composer.press('Enter')
  await expect(thread).toBeVisible()
  await expect(context.getByText('This is the Continue button.', { exact: true })).toBeVisible()
  const runtime = previewArea.frameLocator(experience)
  await expect(runtime.getByRole('button', { name: 'Confirm visit', exact: true })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('status', { name: 'Agent draft preview', exact: true })).toBeVisible()
  await context.getByRole('button', { name: 'Review changes', exact: true }).click()
  await expect(page.frameLocator('iframe[title="After preview"]').getByRole('button', { name: 'Confirm visit', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Approve and apply', exact: true }).click()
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
  await agent.getByRole('button', { name: 'Review changes', exact: true }).click()
  await expect(page.frameLocator('iframe[title="After preview"]').getByRole('heading', { name: 'Clients', exact: true })).toBeVisible({ timeout: 20_000 })
  await page.getByRole('button', { name: 'Approve and apply', exact: true }).click()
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
  await expect(page.getByRole('region', { name: 'Page preview' }).frameLocator(experience).getByRole('heading', { name: 'Clients', exact: true })).toBeVisible({ timeout: 20_000 })
})

test('keeps the artboard fixed across studio breakpoints and opens resources without squeezing the canvas', async ({ page }) => {
  test.setTimeout(120_000)
  await newPage(page)
  const editor = page.locator('.editor-pane')
  const resource = page.getByRole('region', { name: 'Resources drawer', exact: true })
  const agent = page.getByRole('complementary', { name: 'Agent', exact: true })
  const agentPanel = agent.locator('.ai-chat-workspace__panel')
  const composer = agent.getByRole('textbox', { name: 'Message Agent' })
  const launcher = agent.getByRole('button', { name: 'Expand Agent', exact: true })
  const sheet = page.locator('.mx-config-form-designer__canvas-sheet')
  const camera = page.locator('[data-camera-scale]')
  const more = page.getByRole('button', { name: 'More actions', exact: true })
  await setWorkbenchDevice(page, 'Desktop')
  for (const [width, height] of [[1920, 1080], [1440, 900], [1366, 768], [1280, 800], [1024, 768], [900, 700], [820, 1180], [768, 1024], [390, 844], [360, 800]] as const) {
    await page.setViewportSize({ width, height })
    await expect(sheet).toHaveAttribute('data-intrinsic-width', '1440')
    if (width <= 390)
      await expect.poll(async () => Number(await camera.getAttribute('data-camera-scale'))).toBeLessThan(0.3)
    if (await launcher.isVisible())
      await launcher.click()
    await expect(composer).toBeInViewport({ ratio: 1 })
    const agentBounds = (await agentPanel.boundingBox())!
    const editorBounds = (await editor.boundingBox())!
    expect(agentBounds.y + agentBounds.height).toBeLessThan(editorBounds.y + editorBounds.height)
    expect(agentBounds.y).toBeGreaterThan(editorBounds.y)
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

  test('fits both Agent layouts above the soft keyboard and preserves preview input through full screen', async ({ page }) => {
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
    await expect(composer).toBeVisible()
    const history = agent.getByLabel('Chat history', { exact: true })
    await history.tap()
    const archive = agent.getByRole('button', { name: 'Archive conversation', exact: true })
    await expect(archive).toBeInViewport({ ratio: 1 })
    await expect(archive).toHaveCSS('min-height', '40px')
    await history.tap()
    await composer.tap()
    await page.evaluate(() => {
      Object.assign(window.visualViewport!, { height: 438, offsetTop: 18 })
      window.visualViewport!.dispatchEvent(new Event('resize'))
    })
    await expect(page.locator('.workbench-app')).toHaveAttribute('data-keyboard-open', 'true')
    const field = (await composer.boundingBox())!
    expect(field.y + field.height).toBeLessThanOrEqual(456)
    await composer.fill('Draft on a phone')
    await agent.getByRole('button', { name: 'Open full-page chat', exact: true }).tap()
    await expect(composer).toHaveValue('Draft on a phone')
    await agent.getByRole('button', { name: 'Return to bottom chat', exact: true }).tap()
    await expect(composer).toHaveValue('Draft on a phone')
    await composer.blur()
    await page.evaluate(() => {
      Object.assign(window.visualViewport!, { height: innerHeight, offsetTop: 0 })
      window.visualViewport!.dispatchEvent(new Event('resize'))
    })
    await agent.getByRole('button', { name: 'Collapse Agent' }).tap()
    await page.getByRole('button', { name: 'Components', exact: true }).tap()
    await material(page, 'native.input').tap()
    await page.getByRole('button', { name: 'Show preview', exact: true }).tap()
    const preview = page.getByRole('region', { name: 'Page preview', exact: true })
    const runtime = preview.frameLocator(experience)
    const input = runtime.getByRole('textbox').first()
    await input.fill('Value preserved')
    await runWorkspaceAction(page, 'Full-screen preview')
    await expect(input).toHaveValue('Value preserved')
    await agent.getByRole('button', { name: 'Expand Agent' }).tap()
    await expect(composer).toHaveValue('Draft on a phone')
    await agent.getByRole('button', { name: 'Collapse Agent' }).tap()
    expect((await preview.boundingBox())!.height).toBeGreaterThan(400)
    await page.getByRole('button', { name: 'Exit full screen', exact: true }).tap()
    await expect(input).toHaveValue('Value preserved')
  })
})
