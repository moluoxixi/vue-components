import type { Page } from '@playwright/test'
import { writeProjectTransfer } from '@moluoxixi/config-form-model'
import { createStudioNode, createStudioProject } from '@moluoxixi/config-form-studio'
import { expect } from '@playwright/test'
import { openProperties, setWorkbenchDevice, showWorkbenchDesign } from './helpers'
import { canvas, node } from './performance-probes'

// A real, flat Studio page, not the model benchmark's unrenderable test.input.
// Clone two registered prototypes instead of cloning the entire catalog per row.
async function projectJSON(size: number): Promise<string> {
  const preset = 'studio'
  const document = createStudioProject({ id: 'bench', name: `Workbench ${size}`, preset })
  const { graph } = document.surfacesById[document.homeSurfaceId]!
  const title = createStudioNode({ preset, component: 'native.title', id: 'title' }).nodesById.title!
  const input = createStudioNode({ preset, component: 'native.input', id: 'input', field: 'input' }).nodesById.input!
  for (let index = 0; index < size; index++) {
    const id = `row-${index}`
    const node = structuredClone(index < 4 ? title : input)
    node.id = id
    if (node.kind === 'field') {
      node.field = `field_${index}`
      node.label = `Field ${index}`
    }
    else {
      node.props = { ...node.props, text: `Title ${index}` }
    }
    graph.root.push({ nodeId: id, placement: { span: 24 } })
    graph.nodesById[id] = node
  }
  const transfer = await writeProjectTransfer({ document, readEmbedded: async () => undefined })
  if (!transfer.success)
    throw new Error(JSON.stringify(transfer.diagnostics))
  return JSON.stringify(transfer.data)
}

export async function openPerformanceProject(page: Page, size: number) {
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
  return runtime.locator(node)
}

export async function clickTitle(page: Page, index: number) {
  const title = page.frameLocator(canvas).locator(node).nth(index)
  const close = page.getByRole('button', { name: 'Close resources' })
  if (await close.isVisible())
    await close.click()
  await title.scrollIntoViewIfNeeded()
  await expect(title).toBeInViewport()
  const box = (await title.boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  return title
}
