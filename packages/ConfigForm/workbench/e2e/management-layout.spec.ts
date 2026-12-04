import type { Locator, Page } from '@playwright/test'
import { Buffer } from 'node:buffer'
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { createProject, openPageManagement, selectDatasetView } from './helpers'

async function expectFitsViewport(locator: Locator): Promise<void> {
  await expect(locator).toBeInViewport({ ratio: 1 })
  const bounds = await locator.evaluate((node) => {
    const rect = node.getBoundingClientRect()
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: innerWidth, height: innerHeight }
  })
  expect(bounds.left).toBeGreaterThanOrEqual(0)
  expect(bounds.right).toBeLessThanOrEqual(bounds.width)
  expect(bounds.top).toBeGreaterThanOrEqual(0)
  expect(bounds.bottom).toBeLessThanOrEqual(bounds.height)
}

async function expectNoPageOverflow(page: Page): Promise<void> {
  const bounds = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    height: document.documentElement.clientHeight,
    scrollWidth: document.documentElement.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight,
  }))
  expect(bounds.scrollWidth).toBe(bounds.width)
  expect(bounds.scrollHeight).toBe(bounds.height)
}

async function expectSingleTableScroll(page: Page): Promise<void> {
  const competing = await page.locator('[data-asset-dataset-table]').evaluate((table) => {
    const result: string[] = []
    for (let node = table.parentElement; node; node = node.parentElement) {
      const css = getComputedStyle(node)
      if (['auto', 'scroll'].includes(css.overflowY) && node.scrollHeight > node.clientHeight + 1)
        result.push(node.className)
    }
    return result
  })
  expect(competing).toEqual([])
  const tableHeight = await page.locator('[data-asset-dataset-table]').evaluate(node => node.clientHeight)
  const workspaceHeight = await page.locator('.dataset-table-workspace').evaluate(node => node.clientHeight)
  expect(Math.abs(tableHeight - workspaceHeight)).toBeLessThanOrEqual(18)
}

const copy = {
  'en-US': { name: 'Project name', pages: 'Manage pages', data: 'Manage data', projects: 'Back to projects', dataset: 'Create dataset', import: 'Import data', raw: 'Raw data to import', templates: 'Template management', save: 'Save data', list: 'Datasets', details: 'Details', export: 'Export', help: 'Table help', collapse: 'Collapse asset list', expand: 'Expand asset list', discard: 'Discard draft', next: 'Next page', column: 'Add column', newColumn: 'New column name', cancelColumn: 'Cancel column', edit: 'Edit value', settings: 'Import settings' },
  'zh-CN': { name: '项目名称', pages: '管理页面', data: '管理数据', projects: '返回项目', dataset: '创建数据集', import: '导入数据', raw: '待导入数据', templates: '模板管理', save: '保存数据', list: '数据集', details: '编辑详情', export: '导出', help: '表格操作帮助', collapse: '收起数据列表', expand: '展开数据列表', discard: '放弃草稿', next: '下一页', column: '添加列', newColumn: '新列名', cancelColumn: '取消添加列', edit: '编辑内容', settings: '导入设置' },
} as const

test('keeps long version content scrollable and restoration reachable on desktop and mobile', async ({ page }) => {
  await page.goto('/')
  await createProject(page, 'element')
  await page.getByRole('button', { name: 'Save options', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Create named checkpoint', exact: true }).click()
  const checkpoint = page.getByRole('dialog', { name: 'Create named checkpoint', exact: true })
  const create = checkpoint.getByRole('button', { name: 'Create checkpoint', exact: true })
  await expect(checkpoint.getByRole('textbox', { name: 'Checkpoint name', exact: true })).toBeFocused()
  await expect(create).toBeDisabled()
  await create.locator('..').hover()
  await expect(page.getByRole('tooltip')).toContainText('Enter a checkpoint name')
  await checkpoint.getByRole('textbox', { name: 'Checkpoint name', exact: true }).fill('Review baseline')
  await create.click()
  await expect(checkpoint).not.toBeVisible()
  await page.getByRole('button', { name: 'Save options', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Version history', exact: true }).click()
  const history = page.getByRole('dialog', { name: 'Version history', exact: true })
  await expect(history.locator('pre')).toContainText('surfacesById')
  for (const width of [1366, 667, 320]) {
    await page.setViewportSize({ width, height: 640 })
    await expectFitsViewport(history.getByRole('button', { name: 'Restore as new version', exact: true }))
    await expectFitsViewport(history.getByRole('textbox', { name: 'Version label', exact: true }))
    const pre = history.locator('pre')
    await expectFitsViewport(pre)
    const geometry = await pre.evaluate(node => ({ client: node.clientHeight, scroll: node.scrollHeight }))
    expect(geometry.client).toBeGreaterThan(80)
    expect(geometry.scroll).toBeGreaterThan(geometry.client)
    await pre.focus()
    await page.keyboard.press('Control+End')
    await expectFitsViewport(history.getByRole('button', { name: 'Restore as new version', exact: true }))
  }
})

for (const locale of ['en-US', 'zh-CN'] as const) {
  for (const viewport of [{ width: 1366, height: 768 }, { width: 1280, height: 540 }, { width: 1024, height: 600 }, { width: 667, height: 827 }, { width: 320, height: 568 }]) {
    test(`${locale} management keeps content, navigation and save actions reachable at ${viewport.width}x${viewport.height}`, async ({ page }) => {
      test.setTimeout(90_000)
      const labels = copy[locale]
      await page.addInitScript(value => localStorage.setItem('moluoxixi.config-form.workbench.locale', value), locale)
      await page.goto('/')
      await page.locator('[data-project-create]').first().click()
      const dialog = page.locator('.project-creation-dialog:visible')
      const name = ('Product operations / 产品研发、审批流程、业务页面与数据工作区 '.repeat(2)).slice(0, 88)
      await dialog.getByRole('textbox', { name: labels.name, exact: true }).fill(name)
      const projectName = await dialog.getByRole('textbox', { name: labels.name, exact: true }).inputValue()
      await dialog.locator('.project-creation-adapter').filter({ hasText: 'Element Plus' }).click()
      await dialog.locator('[data-project-create-submit]').click()
      await expect(page.locator('.page-manager')).toBeVisible()
      const pagesUrl = page.url()
      await page.locator('[data-create-trigger="page-manager-new-surface"]').click()
      await expect(page.locator('[data-designer-entry]')).toBeVisible()
      await page.goto(pagesUrl)
      await expect(page.locator('.page-manager')).toBeVisible()
      const more = page.locator('.page-manager__actions .el-dropdown button').first()
      for (let count = 2; count <= 9; count++) {
        await more.click()
        await page.getByRole('menuitem', { name: /Duplicate page|复制页面/, exact: true }).click()
        await expect(page.locator('.page-manager__row')).toHaveCount(count)
      }
      await page.setViewportSize(viewport)
      const compactHeader = page.locator('.project-workspace-header')
      await expect(compactHeader.locator('h1')).toHaveAttribute('title', projectName.trim())
      await expectFitsViewport(compactHeader.getByRole('link', { name: labels.pages, exact: true }))
      await expectFitsViewport(compactHeader.getByRole('link', { name: labels.data, exact: true }))
      const headerSize = await compactHeader.boundingBox()
      expect(headerSize!.height).toBeLessThanOrEqual(viewport.width > 700 ? 48 : 80)
      const pageList = await page.locator('.page-manager__table').boundingBox()
      expect(pageList!.y).toBeLessThanOrEqual(viewport.width > 1000 ? 180 : 260)
      expect(pageList!.height).toBeGreaterThan(viewport.height * (viewport.width > 700 ? 0.55 : 0.45))
      await page.locator('.page-manager__table').focus()
      await page.keyboard.press('End')
      const lastActions = page.locator('.page-manager__row').last().locator('.page-manager__actions')
      await expect(lastActions).toBeInViewport({ ratio: 1 })
      await expectNoPageOverflow(page)

      await compactHeader.getByRole('link', { name: labels.data, exact: true }).click()
      await expect(page.locator('[data-project-data]')).toBeVisible()
      if (viewport.width <= 700)
        await page.getByRole('tab', { name: labels.details, exact: true }).click()
      await page.getByRole('button', { name: labels.dataset, exact: true }).click()
      await selectDatasetView(page, labels.import)
      await page.getByRole('textbox', { name: labels.raw, exact: true }).fill(`id,name\n${Array.from({ length: 60 }, (_, index) => `${index + 1},Record ${index + 1}`).join('\n')}`)
      await page.locator('[data-dataset-ingest-apply]').click()
      const save = page.getByRole('button', { name: labels.save, exact: true })
      await expectFitsViewport(save)
      await expect(save).toBeDisabled()
      const tableBounds = await page.locator('[data-asset-dataset-table]').boundingBox()
      // The table keeps the remaining height; its header never pushes saving off screen.
      expect(tableBounds!.height).toBeGreaterThanOrEqual(viewport.width > 700 ? 144 : 112)
      const editorHeader = await page.locator('.asset-manager__editor-header').boundingBox()
      expect(editorHeader!.height).toBeLessThanOrEqual(60)
      const nameBounds = (await page.locator('.asset-manager__editor-title').boundingBox())!
      const statusBounds = (await page.locator('.asset-manager__save-state').boundingBox())!
      const actionsBounds = (await page.locator('.asset-manager__editor-actions').boundingBox())!
      for (const bounds of [statusBounds, actionsBounds])
        expect(Math.abs(bounds.y + bounds.height / 2 - nameBounds.y - nameBounds.height / 2)).toBeLessThanOrEqual(1)
      const viewTabs = await page.locator('.asset-manager__tabs > .el-tabs__header').boundingBox()
      expect(viewTabs!.y - (editorHeader!.y + editorHeader!.height)).toBeGreaterThanOrEqual(16)
      await expectSingleTableScroll(page)
      if (viewport.width > 700) {
        const tableWidth = tableBounds!.width
        await page.getByRole('button', { name: labels.collapse, exact: true }).click()
        const expandedTable = await page.locator('[data-asset-dataset-table]').boundingBox()
        expect(expandedTable!.width - tableWidth).toBeGreaterThanOrEqual(175)
        await expect(page.getByRole('button', { name: labels.expand, exact: true })).toBeFocused()
        await page.keyboard.press('Enter')
        await expect(page.getByRole('button', { name: labels.collapse, exact: true })).toBeFocused()
        await page.getByRole('button', { name: labels.settings, exact: true }).click()
        await expect(page.locator('.asset-import-settings:visible .el-select')).toBeVisible()
        await page.getByRole('button', { name: labels.settings, exact: true }).click()
      }
      await page.getByRole('button', { name: labels.column, exact: true }).click()
      await expectFitsViewport(page.getByRole('textbox', { name: labels.newColumn, exact: true }))
      await expectFitsViewport(save)
      await expectSingleTableScroll(page)
      await page.getByRole('button', { name: labels.cancelColumn, exact: true }).click()
      await expectFitsViewport(page.getByRole('button', { name: labels.export, exact: true }))
      if (viewport.width > 700)
        await expectFitsViewport(page.getByRole('button', { name: labels.help, exact: true }))
      if (await page.locator('[data-asset-dataset-table]').getAttribute('data-view') === 'records')
        await page.getByRole('button', { name: locale === 'zh-CN' ? '表格视图' : 'Table view', exact: true }).click()
      await page.getByRole('button', { name: '1 / id', exact: true }).click()
      await expect(page.locator('[data-dataset-cell-detail]')).toBeVisible()
      await expectFitsViewport(save)
      await expectNoPageOverflow(page)
      await expectSingleTableScroll(page)
      await expectFitsViewport(page.locator('.dataset-cell-detail-actions'))
      const detailsAccessibility = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
      expect(detailsAccessibility.violations).toEqual([])
      await page.locator('[data-dataset-cell-detail] header button').click()

      // The last row and save action remain reachable when the table scrolls.
      await page.locator('[data-asset-dataset-table]').evaluate((node) => {
        node.scrollTop = node.scrollHeight
        node.scrollLeft = 0
      })
      await expectFitsViewport(page.getByRole('button', { name: '25 / id', exact: true }))
      await page.getByRole('button', { name: '25 / id', exact: true }).click()
      await expect(page.locator('[data-dataset-cell-detail]')).toBeVisible()
      await expectFitsViewport(save)
      await expectSingleTableScroll(page)
      await page.getByRole('button', { name: labels.edit, exact: true }).click()
      const value = page.getByRole('textbox', { name: '25 / id', exact: true })
      await value.fill('999')
      const dirtyHeight = await page.locator('[data-asset-dataset-table]').boundingBox()
      expect(dirtyHeight!.height).toBeGreaterThanOrEqual(tableBounds!.height - 1)
      await expectFitsViewport(page.getByRole('button', { name: labels.discard, exact: true }))
      await expectFitsViewport(save)
      await expectFitsViewport(page.locator('.dataset-cell-detail-actions'))
      await value.press('Escape')
      await expect(page.locator('[data-dataset-cell-detail]')).not.toBeVisible()
      await expect(page.getByRole('button', { name: '25 / id', exact: true })).toBeFocused()
      await page.getByRole('button', { name: labels.discard, exact: true }).click()
      await expect(page.getByRole('button', { name: '25 / id', exact: true })).toHaveText('25')
      await expectSingleTableScroll(page)
      await page.getByRole('button', { name: labels.next, exact: true }).click()
      await expectFitsViewport(page.getByRole('button', { name: '26 / id', exact: true }))
      await page.locator('[data-asset-dataset-table]').evaluate((node) => {
        node.scrollLeft = node.scrollWidth
      })
      await expectFitsViewport(save)
      await compactHeader.getByRole('button', { name: labels.projects, exact: true }).click()
      await expect(page.locator('.project-card')).toHaveCount(1)
      const firstProject = await page.locator('.project-card').boundingBox()
      expect(firstProject!.y).toBeLessThanOrEqual(240)
      await expectFitsViewport(page.locator('.project-manager__import'))
      await expectFitsViewport(page.locator('[data-project-create]').first())
      await expectFitsViewport(page.locator('.project-card__footer'))
      await expectNoPageOverflow(page)

      await page.getByRole('link', { name: labels.templates, exact: true }).click()
      await expect(page.locator('.template-card')).toHaveCount(12)
      const templates = await page.locator('.template-manager__grid').boundingBox()
      expect(templates!.y).toBeLessThanOrEqual(viewport.width >= 1200 ? 210 : viewport.width > 700 ? 250 : 330)
      const templateHeading = page.locator('.template-manager__heading')
      for (const button of await templateHeading.getByRole('button').all())
        await expectFitsViewport(button)
      const storage = templateHeading.getByRole('button', { name: locale === 'zh-CN' ? '存储与备份' : 'Storage and backup', exact: true })
      const storageCopy = page.locator('.template-manager__storage-copy:visible')
      // Detailed storage guidance stays available to pointer and keyboard users
      // without displacing the template catalog on narrow screens.
      await storage.click()
      await expect(storageCopy).toContainText(locale === 'zh-CN' ? '导入会创建新副本，不覆盖已有模板。' : 'importing creates new copies without replacing existing templates.')
      await expectFitsViewport(storageCopy)
      await storage.click()
      await expect(storageCopy).not.toBeVisible()
      await storage.focus()
      await page.keyboard.press('Enter')
      await expect(storageCopy).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(storageCopy).not.toBeVisible()
      await expect(storage).toBeFocused()
      const templateSearch = page.locator('.template-manager').getByRole('searchbox')
      await templateSearch.fill('profile')
      const clearFilters = page.locator('.template-manager__controls').getByRole('button', { name: locale === 'zh-CN' ? '清除筛选' : 'Clear filters', exact: true })
      await expectFitsViewport(clearFilters)
      await expectFitsViewport(templateSearch)
      for (const filter of await page.locator('.template-manager__filters').getByRole('combobox').all())
        await expectFitsViewport(filter)
      await clearFilters.click()
      await expect(page.locator('.template-card')).toHaveCount(12)
      const lastTemplateAction = page.locator('.template-card__edit').last()
      await lastTemplateAction.focus()
      await expectFitsViewport(lastTemplateAction)
      await expectNoPageOverflow(page)
    })
  }
}

for (const viewport of [{ width: 1280, height: 540 }, { width: 320, height: 568 }]) {
  test(`creation dialogs keep their fields and primary action reachable at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('moluoxixi.config-form.workbench.locale', 'en-US'))
    await page.setViewportSize(viewport)
    await page.goto('/')
    await page.locator('[data-project-create]').first().click()
    const project = page.locator('.project-creation-dialog:visible')
    await expectFitsViewport(project)
    await expectFitsViewport(project.locator('[data-project-create-submit]'))
    await page.keyboard.press('Escape')
    await page.getByRole('link', { name: 'Template management', exact: true }).click()
    await page.getByRole('button', { name: 'New template', exact: true }).click()
    const template = page.locator('.template-details-dialog:visible')
    await expectFitsViewport(template)
    await expectFitsViewport(template.getByRole('button', { name: 'Start designing', exact: true }))
    await expectNoPageOverflow(page)
  })
}

test('large asset catalogs scroll without moving search and import settings', async ({ page }) => {
  await createManagementProject(page, 'Asset catalog review')
  await page.getByRole('link', { name: 'Manage data', exact: true }).click()
  for (let count = 1; count <= 20; count++) {
    await page.getByRole('button', { name: 'New Dataset', exact: true }).click()
    await expect(page.locator('nav[aria-label="Datasets"] button')).toHaveCount(count)
  }
  for (const viewport of [{ width: 1024, height: 600 }, { width: 320, height: 568 }]) {
    await page.setViewportSize(viewport)
    if (viewport.width <= 700)
      await page.getByRole('tab', { name: 'Asset list', exact: true }).click()
    const search = page.getByRole('textbox', { name: 'Search datasets and resources', exact: true })
    const settings = page.getByRole('button', { name: 'Import settings', exact: true })
    const last = page.locator('nav[aria-label="Datasets"] button').last()
    await last.focus()
    await expectFitsViewport(last)
    await expectFitsViewport(search)
    await expectFitsViewport(settings)
    expect(await page.locator('.asset-manager__catalog').evaluate(node => node.scrollTop)).toBeGreaterThan(0)
    expect(await page.locator('.asset-manager__list').evaluate(node => node.scrollTop)).toBe(0)
    await settings.click()
    await expectFitsViewport(page.locator('.asset-import-settings:visible'))
    const accessibility = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
    expect(accessibility.violations).toEqual([])
    await settings.click()
    await expectNoPageOverflow(page)
  }
})

async function createManagementProject(page: Page, name = 'Compact workspace'): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('moluoxixi.config-form.workbench.locale', 'en-US'))
  await page.goto('/#/projects')
  await page.locator('[data-project-create]').first().click()
  const dialog = page.locator('.project-creation-dialog:visible')
  await dialog.getByRole('textbox', { name: 'Project name', exact: true }).fill(name)
  await dialog.locator('.project-creation-adapter').filter({ hasText: 'Element Plus' }).click()
  await dialog.locator('[data-project-create-submit]').click()
  await expect(page.locator('.page-manager')).toBeVisible()
}

async function createReviewDataset(page: Page): Promise<void> {
  await createManagementProject(page)
  await page.getByRole('link', { name: 'Manage data', exact: true }).click()
  await page.getByRole('button', { name: 'Create dataset', exact: true }).click()
  await selectDatasetView(page, 'JSON')
  await page.getByRole('textbox', { name: 'Dataset JSON', exact: true }).fill(JSON.stringify([
    { id: '001', name: 'Ada Lovelace', email: 'ada@example.com', notes: 'A long note\nwith the complete customer history.' },
    { id: '002', name: 'Grace Hopper', email: 'grace@example.com', notes: 'Second record' },
  ]))
  await page.locator('[data-asset-dataset-save]').click()
  await selectDatasetView(page, 'Table')
}

test('keeps compact project cards accessible across phone widths and preserves image and menu actions', async ({ page }) => {
  await createManagementProject(page)
  await page.getByRole('button', { name: 'Back to projects', exact: true }).click()
  const projects = page.locator('.project-manager')
  await projects.getByRole('button', { name: 'Card view', exact: true }).click()
  const card = projects.locator('.project-card').first()
  const more = card.getByRole('button', { name: 'Project actions', exact: true })
  await more.hover()
  await expect(page.getByRole('tooltip')).toHaveText('Project actions')
  expect(await more.evaluate(node => node.matches(':focus-visible'))).toBe(false)
  await more.click()
  await expect(page.getByRole('menuitem', { name: 'Rename', exact: true })).toBeVisible()
  await expect(page.getByRole('tooltip')).not.toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menuitem', { name: 'Rename', exact: true })).not.toBeVisible()
  await expect(more).toBeFocused()
  await more.click()
  await page.getByRole('menuitem', { name: 'Rename', exact: true }).click()
  const rename = page.getByRole('dialog', { name: 'Rename project', exact: true })
  await rename.getByRole('textbox').fill('')
  const save = rename.getByRole('button', { name: 'Save', exact: true })
  await expect(save).toBeDisabled()
  await save.locator('..').hover()
  await expect(page.getByRole('tooltip')).toHaveText('Enter a project name to save.')
  const name = 'Product operations / 产品研发与业务审批工作区'
  await rename.getByRole('textbox').fill(name)
  await save.click()
  await expect(rename).not.toBeVisible()
  await expect(card.getByRole('button', { name, exact: true })).toBeEnabled()

  await card.locator('input[type="file"]').setInputFiles({
    name: 'project-cover.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#27665b"/></svg>'),
  })
  await expect(card.locator('.project-card__preview img')).toBeVisible()
  await expect(card.getByRole('button', { name: 'Replace image', exact: true })).toBeEnabled()
  await page.reload()
  await expect(card.locator('.project-card__preview img')).toBeVisible()

  for (const width of [1440, 678, 430, 390, 360, 320]) {
    await page.setViewportSize({ width, height: 827 })
    await expectFitsViewport(card)
    await expectFitsViewport(more)
    await expectFitsViewport(card.locator('.project-card__counts'))
    expect((await card.boundingBox())!.height).toBeLessThan(200)
    await expectNoPageOverflow(page)
  }

  await card.getByRole('button', { name: 'Replace image', exact: true }).focus()
  await page.keyboard.press('Tab')
  await expect(more).toBeFocused()
  expect(await more.evaluate(node => node.matches(':focus-visible'))).toBe(true)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitem', { name: 'Remove image', exact: true })).toBeVisible()
  await expect(page.getByRole('tooltip')).not.toBeVisible()
  await page.getByRole('menuitem', { name: 'Remove image', exact: true }).click()
  await expect(card.locator('.project-card__preview img')).toHaveCount(0)
  await expect(card.getByRole('button', { name: 'Upload image', exact: true })).toBeEnabled()
  await projects.getByRole('button', { name: 'List view', exact: true }).click()
  expect((await card.boundingBox())!.height).toBeLessThanOrEqual(100)
  await expectNoPageOverflow(page)
  expect((await new AxeBuilder({ page }).include('.project-manager').analyze()).violations).toEqual([])
  await card.getByRole('button', { name, exact: true }).click()
  await expect(page.locator('.page-manager')).toBeVisible()
})

test('remembers manager display preferences and keeps the current search when switching views', async ({ page }) => {
  await createManagementProject(page)
  await page.locator('[data-create-trigger="page-manager-new-surface"]').click()
  await expect(page.getByRole('region', { name: 'Design editor', exact: true })).toBeVisible()
  await expect(page.locator('.revision-state')).toContainText(/Saved|Autosaved/, { timeout: 20_000 })
  await openPageManagement(page)
  const pages = page.locator('.page-manager')
  const pagesUrl = page.url()
  const pageName = (await pages.locator('.page-manager__link-label').textContent())!.trim()
  await pages.getByRole('searchbox', { name: 'Search pages', exact: true }).fill(pageName)
  await pages.getByRole('button', { name: 'Card view', exact: true }).click()
  await expect(pages.getByRole('listitem')).toHaveCount(1)
  await expect(pages.getByRole('searchbox', { name: 'Search pages', exact: true })).toHaveValue(pageName)
  await page.reload()
  await expect(pages.getByRole('button', { name: 'Card view', exact: true })).toHaveAttribute('aria-pressed', 'true')
  const card = pages.getByRole('listitem').first()
  await card.click({ position: { x: 18, y: 18 } })
  await expect(page.getByRole('region', { name: 'Design editor', exact: true })).toBeVisible()
  await page.goto(pagesUrl)
  await pages.getByRole('button', { name: 'List view', exact: true }).click()
  const row = pages.getByRole('listitem').first()
  await row.getByRole('button', { name: 'Open design', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Design editor', exact: true })).toBeVisible()
  await page.goto(pagesUrl)

  await page.getByRole('button', { name: 'Back to projects', exact: true }).click()
  const projects = page.locator('.project-manager')
  const projectSearch = projects.getByRole('searchbox')
  await projectSearch.fill('Compact')
  await projects.getByRole('button', { name: 'Card view', exact: true }).click()
  await expect(projects.locator('.project-card')).toHaveCount(1)
  await expect(projectSearch).toHaveValue('Compact')
  await page.reload()
  await expect(projects.getByRole('button', { name: 'Card view', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await projects.getByRole('button', { name: 'List view', exact: true }).click()
  expect((await projects.locator('.project-row').boundingBox())!.height).toBeLessThan(100)

  await page.getByRole('link', { name: 'Template management', exact: true }).click()
  const templates = page.locator('.template-manager')
  await templates.getByRole('searchbox').fill('profile')
  const count = await templates.locator('.template-card').count()
  expect(count).toBeGreaterThan(0)
  await templates.getByRole('button', { name: 'List view', exact: true }).click()
  await expect(templates.locator('.template-card')).toHaveCount(count)
  await expect(templates.getByRole('searchbox')).toHaveValue('profile')
  await page.reload()
  await expect(templates.getByRole('button', { name: 'List view', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expectNoPageOverflow(page)
})

test('resizes, pins and hides data columns, restores the layout and resets it without changing records', async ({ page }) => {
  await createReviewDataset(page)
  const table = page.locator('[data-asset-dataset-table]')
  const resizer = page.getByRole('separator', { name: 'Resize column name', exact: true })
  const original = Number(await resizer.getAttribute('aria-valuenow'))
  const edge = (await resizer.boundingBox())!
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2)
  await page.mouse.down()
  await page.mouse.move(edge.x + edge.width / 2 + 120, edge.y + edge.height / 2, { steps: 4 })
  await page.mouse.up()
  await expect(resizer).toHaveAttribute('aria-valuenow', String(original + 120))
  await resizer.focus()
  await page.keyboard.press('Shift+ArrowRight')
  await expect(resizer).toHaveAttribute('aria-valuenow', String(original + 160))
  await page.getByRole('button', { name: 'Column settings', exact: true }).click()
  const settings = page.locator('.dataset-column-settings:visible')
  await settings.locator('.el-checkbox').filter({ hasText: 'notes' }).click()
  await expect(settings.getByRole('checkbox', { name: 'notes', exact: true })).not.toBeChecked()
  await settings.getByRole('button', { name: 'Pin column name', exact: true }).click()
  await page.getByRole('button', { name: 'Column settings', exact: true }).click()
  await expect(table.locator('thead .dataset-column-sort')).toHaveText(['name', 'id', 'email'])
  await expect(page.locator('.project-data-save-state')).toContainText(/Autosaved|Saved/)
  await page.reload()
  await expect(resizer).toHaveAttribute('aria-valuenow', String(original + 160))
  await expect(table.locator('thead .dataset-column-sort')).toHaveText(['name', 'id', 'email'])
  await page.setViewportSize({ width: 900, height: 768 })
  await table.evaluate(node => node.scrollLeft = node.scrollWidth)
  const sticky = await table.evaluate(node => ({
    table: node.getBoundingClientRect().left,
    pinned: node.querySelector('tbody td.is-pinned')!.getBoundingClientRect().left,
  }))
  expect(sticky.pinned).toBeCloseTo(sticky.table + 53, 0)
  await page.getByRole('button', { name: 'Column settings', exact: true }).click()
  await settings.getByRole('button', { name: 'Reset columns', exact: true }).click()
  await expect(settings.getByRole('checkbox', { name: 'notes', exact: true })).toBeChecked()
  await page.getByRole('button', { name: 'Column settings', exact: true }).click()
  await expect(table.locator('thead .dataset-column-sort')).toHaveText(['id', 'name', 'email', 'notes'])
  await expect(resizer).toHaveAttribute('aria-valuenow', String(original))
  await expect(page.getByRole('button', { name: '1 / id', exact: true })).toHaveText('001')
  await expect(page.getByRole('button', { name: '1 / name', exact: true })).toHaveText('Ada Lovelace')
  await expectNoPageOverflow(page)
})

test('reads and edits complete records on a narrow screen with a reachable save action', async ({ page }) => {
  await createReviewDataset(page)
  await page.setViewportSize({ width: 320, height: 568 })
  await page.getByRole('tab', { name: 'Details', exact: true }).click()
  const table = page.locator('[data-asset-dataset-table]')
  await expect(table).toHaveAttribute('data-view', 'records')
  await table.locator('.dataset-record summary').first().click()
  const note = page.getByRole('button', { name: '1 / notes', exact: true })
  await expect(note).toContainText('with the complete customer history.')
  await note.click()
  await page.getByRole('button', { name: 'Edit value', exact: true }).click()
  await page.getByRole('textbox', { name: '1 / notes', exact: true }).fill('Reviewed customer history\nReady to follow up.')
  const save = page.getByRole('button', { name: 'Save data', exact: true })
  await expectFitsViewport(save)
  await save.click()
  await page.getByRole('button', { name: 'Close cell details', exact: true }).click()
  await expect(note).toContainText('Ready to follow up.')
  await expectSingleTableScroll(page)
  await expectNoPageOverflow(page)
  const accessibility = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
  expect(accessibility.violations).toEqual([])
  await expect(page.locator('.project-data-save-state')).toContainText(/Autosaved|Saved/)
  await page.reload()
  await page.getByRole('tab', { name: 'Details', exact: true }).click()
  await table.locator('.dataset-record summary').first().click()
  await expect(note).toContainText('Ready to follow up.')
})

test('focuses the canvas, restores panels and uses the full workspace for experience preview', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('moluoxixi.config-form.workbench.locale', 'en-US'))
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.goto('/')
  await createProject(page, 'element')
  const palette = page.locator('[data-workspace-panel="palette"]')
  const properties = page.locator('[data-workspace-panel="properties"]')
  const canvas = page.locator('[data-workspace-panel="canvas"]')
  await expect(palette).toBeVisible()
  await expect(properties).toBeVisible()
  const initialWidth = (await canvas.boundingBox())!.width
  const paletteWidth = (await palette.boundingBox())!.width
  const agentWidth = (await properties.boundingBox())!.width
  await page.locator('[data-canvas-focus]').click()
  await expect(palette).not.toBeVisible()
  await expect(properties).not.toBeVisible()
  await expect.poll(async () => (await canvas.boundingBox())!.width - initialWidth).toBeCloseTo(paletteWidth + agentWidth, 0)
  await page.locator('[data-canvas-focus]').click()
  await expect(palette).toBeVisible()
  const input = page.frameLocator('iframe[data-design-runtime-variant="canvas"]').locator('input').first()
  const bounds = (await input.boundingBox())!
  await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
  await expect(properties).toBeVisible()
  await page.locator('[data-canvas-focus]').click()
  await expect(properties).not.toBeVisible()
  await page.locator('[data-canvas-focus]').click()
  await expect(properties).toBeVisible()
  await page.reload()
  await expect(properties).toBeVisible()
  await page.getByRole('button', { name: 'Show preview', exact: true }).click()
  const preview = page.locator('.preview-pane')
  await expect(preview).toBeVisible()
  await expect(palette).toBeVisible()
  await expect(properties).toBeVisible()
  await page.getByRole('button', { name: 'Full-screen preview', exact: true }).click()
  await expect(palette).not.toBeVisible()
  await expect(properties).not.toBeVisible()
  expect((await preview.boundingBox())!.width).toBe(1366)
  await expect(preview.locator('.experience-inspector')).toHaveCount(0)
  await preview.getByRole('button', { name: 'Experience state', exact: true }).click()
  await expect(preview.locator('.experience-inspector')).toBeVisible()
  await expectNoPageOverflow(page)
  await page.setViewportSize({ width: 320, height: 568 })
  await expect(page.getByRole('tablist', { name: 'Designer navigation', exact: true })).not.toBeVisible()
  expect((await preview.boundingBox())!.height).toBeGreaterThan(350)
  await page.getByRole('button', { name: 'Exit full screen', exact: true }).click()
  await page.getByRole('button', { name: 'Design', exact: true }).click()
  await expect(page.getByRole('tablist', { name: 'Designer navigation', exact: true })).toBeVisible()
  await expectNoPageOverflow(page)
})

test('keeps the design commands and device controls inside a 320px touch viewport', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 320, height: 568 }, hasTouch: true })
  try {
    const page = await context.newPage()
    await page.addInitScript(() => localStorage.setItem('moluoxixi.config-form.workbench.locale', 'en-US'))
    await page.goto('/')
    await createProject(page, 'element')
    const commands = page.locator('.mx-config-form-designer__toolbar')
    const toolbarBounds = (await commands.boundingBox())!
    for (const button of await commands.getByRole('button').all()) {
      if (!await button.isVisible())
        continue
      await expectFitsViewport(button)
      const bounds = (await button.boundingBox())!
      expect(bounds.width).toBeGreaterThanOrEqual(44)
      expect(bounds.height).toBeGreaterThanOrEqual(44)
      expect(bounds.y).toBeGreaterThanOrEqual(toolbarBounds.y)
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(toolbarBounds.y + toolbarBounds.height)
    }
    await commands.getByRole('button', { name: 'Designer commands', exact: true }).click()
    await expect(page.getByRole('menuitem', { name: 'Copy selection', exact: true })).toHaveAttribute('aria-disabled', 'true')
    await expectFitsViewport(page.getByRole('menuitem', { name: 'Compare responsive layouts', exact: true }))
    await page.keyboard.press('Escape')
    await commands.getByRole('button', { name: 'Tablet', exact: true }).click()
    await expect(commands.getByRole('button', { name: 'Tablet', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expectFitsViewport(page.getByRole('button', { name: 'Save options', exact: true }))
    await expectNoPageOverflow(page)
  }
  finally {
    await context.close()
  }
})
