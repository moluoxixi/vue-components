import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'
import { openProperties } from './helpers'
import { clickTitle, openPerformanceProject } from './performance-fixture'
import { dragFrames, response } from './performance-probes'

async function startReorder(page: Page) {
  await page.goto('/#/projects')
  const nodes = await openPerformanceProject(page, 8)
  const fourth = await clickTitle(page, 3)
  const id = (await fourth.getAttribute('data-config-node-id'))!
  await page.locator(`[data-designer-drag-node-id="${id}"]`).hover()
  const target = (await nodes.nth(1).boundingBox())!
  const y = target.y + target.height * 0.75
  await page.mouse.down()
  await page.mouse.move(target.x + target.width / 4, y)
  await expect(nodes.nth(2)).toHaveAttribute('data-config-node-state', /candidate/)
  await expect(nodes.nth(2)).toHaveText('Title 3')
  return { nodes, id, target, y }
}

test('targets the restored title in the inspector after undoing a canvas reorder', async ({ page }) => {
  const { nodes, id } = await startReorder(page)
  await page.mouse.up()
  await expect(nodes.nth(2)).not.toHaveAttribute('data-config-node-state', /candidate/)
  await expect(nodes.nth(2)).toHaveAttribute('data-config-node-id', id)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(nodes.nth(3)).toHaveAttribute('data-config-node-id', id)

  const text = (await openProperties(page)).getByRole('textbox', { name: 'Text', exact: true })
  await clickTitle(page, 0)
  await expect(text).toHaveValue('Title 0')
  await clickTitle(page, 3)
  await expect(text).toHaveValue('Title 3')
  await text.fill('Restored')
  await text.press('Tab')
  await expect(nodes.nth(3)).toHaveText('Restored')
  await expect(nodes.nth(2)).toHaveText('Title 2')
})

test('times a drag and release inside the canvas on the parent performance clock', async ({ page }) => {
  const { id, target, y } = await startReorder(page)
  const frames = await dragFrames(page, async () => {
    // WebKit can deliver one mouse.move batch in a single frame.
    for (const fraction of [0.375, 0.5, 0.625, 0.75]) {
      await page.mouse.move(target.x + target.width * fraction, y, { steps: 6 })
      await page.evaluate(() => new Promise<number>(resolve => requestAnimationFrame(resolve)))
    }
  })
  const before = await page.evaluate(() => performance.now())
  const drop = await response(page, { kind: 'drop', id }, () => page.mouse.up())
  expect(drop.start).toBeGreaterThanOrEqual(before)
  expect(drop.ms).toBeGreaterThan(0)
  expect(frames.moves).toBeGreaterThan(2)
  expect(frames.intervals.length).toBeGreaterThan(0)
})
