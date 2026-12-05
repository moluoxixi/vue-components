import type * as Server from '../src/server'
import type { AssetDetails, ComponentPage } from '../src/shared'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { startScriptedModel } from '../__tests__/fixtures/scripted-model'
import { documentationFeedName } from '../src/shared/services/documentation-feed'

const runtime = new URL('../dist/node/server/index.js', import.meta.url)
const { startWorkbench } = await import(runtime.href) as typeof Server
const root = fileURLToPath(new URL('../../../', import.meta.url))
const coldScanTimeout = 60_000

function browserData() {
  const directory = mkdtempSync(join(tmpdir(), 'ci-workbench-browser-'))
  const verifiedIndex = process.env.CI_COMPONENT_TEST_INDEX
  if (verifiedIndex)
    cpSync(verifiedIndex, join(directory, 'indices'), { recursive: true })
  return directory
}

test.describe.configure({ timeout: 100_000 })

test('finds components beyond the first hundred and keeps the asset filter across searches and pages', async ({ page }) => {
  const fixture = mkdtempSync(join(tmpdir(), 'ci-workbench-picker-'))
  try {
    writeFileSync(join(fixture, 'package.json'), JSON.stringify({ name: 'inventory-widgets', dependencies: { vue: '^3.5.0' } }))
    writeFileSync(join(fixture, 'tsconfig.json'), JSON.stringify({ compilerOptions: { jsx: 'preserve' }, include: ['widgets.tsx'] }))
    const names = Array.from({ length: 106 }, (_, index) => `InventoryWidget${String(index + 1).padStart(3, '0')}`)
    writeFileSync(join(fixture, 'widgets.tsx'), names.map(name => `export function ${name}() { return <span>${name}</span> }`).join('\n'))

    const server = await startWorkbench({ root: fixture, dataDirectory: join(fixture, '.component-intelligence'), initialProjects: ['.'], scan: true, port: 0, env: {} })
    try {
      await page.setViewportSize({ width: 811, height: 1035 })
      await page.goto(server.url)
      await expect(page.getByRole('link', { name: 'InventoryWidget001', exact: true })).toBeVisible({ timeout: coldScanTimeout })
      const project = new URL(page.url()).pathname.split('/')[2]
      await page.getByRole('button', { name: '下一页', exact: true }).click()
      await expect(page.getByRole('link', { name: 'InventoryWidget025', exact: true })).toBeVisible()
      await page.goto(`${server.url}/p/${project}/components?q=InventoryWidget105`)
      await expect(page).toHaveURL(/\/overview\?q=InventoryWidget105$/)
      await page.getByRole('link', { name: 'InventoryWidget105', exact: true }).click()
      await expect(page.getByRole('heading', { name: 'InventoryWidget105', exact: true })).toBeVisible()
      const usageExamples = page.getByRole('region', { name: '使用示例', exact: true })
      await expect(usageExamples).toHaveCount(0)
      const endpoint = `${server.url}/api/projects/${project}`
      const headers = { 'X-Component-Intelligence': '1' }
      const response = await page.request.get(`${endpoint}/components?offset=100`, { headers })
      const indexed: ComponentPage = await response.json()
      expect(indexed.total).toBe(106)
      const component = indexed.items.find(item => item.name === 'InventoryWidget105')!
      for (const selected of [true, false]) {
        const saved = await page.request.post(`${endpoint}/assets`, { headers, data: { draft: {
          name: selected ? '后段组件示例' : '未关联示例',
          description: '',
          files: [{ path: 'Example.vue', encoding: 'utf8', content: '<template><span>示例</span></template>' }],
          componentIds: selected ? [component.id] : [],
          dependencies: [],
          tags: selected ? ['目录演示'] : [],
          category: '',
          favorite: false,
        } } })
        expect(saved.ok()).toBeTruthy()
      }
      await page.reload()
      await expect(page.getByRole('heading', { name: 'Props', exact: true })).toBeVisible()
      await expect(usageExamples).toHaveCount(0)

      const requests: string[] = []
      page.on('request', (request) => {
        if (new URL(request.url()).pathname.endsWith('/components'))
          requests.push(request.url())
      })
      await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '示例', exact: true }).click()
      await expect(page.getByRole('link', { name: '未关联示例', exact: true })).toBeVisible()
      await expect(page.getByRole('link', { name: component.name, exact: true })).toBeVisible()
      expect(requests).toEqual([])

      const openPicker = page.locator('.ci-component-picker .el-select__wrapper')
      const search = page.getByRole('combobox', { name: '关联组件' })
      const menu = page.locator('.ci-component-menu')
      const next = menu.getByRole('button', { name: '下一页组件' })
      const selected = menu.locator('.ci-component-selected')
      await openPicker.click()
      for (let offset = 0; offset < 100; offset += 20) {
        await expect(menu.getByText(`${offset + 1}–${offset + 20} / 106`, { exact: true })).toBeVisible()
        await next.click()
      }
      await expect(menu.getByText('101–106 / 106', { exact: true })).toBeVisible()
      await expect(next).toBeDisabled()
      await menu.getByRole('option', { name: /InventoryWidget105/ }).click()
      await expect(page.getByRole('link', { name: '未关联示例', exact: true })).toHaveCount(0)
      await expect(page.getByRole('link', { name: '后段组件示例', exact: true })).toBeVisible()
      expect(new URL(page.url()).searchParams.get('component')).toBe(component.id)

      await openPicker.click()
      await search.fill('InventoryWidget105')
      await expect(menu.getByText('1–1 / 1', { exact: true })).toBeVisible()
      await expect(menu.getByRole('option', { name: /InventoryWidget105/ })).toBeVisible()
      await search.fill('InventoryWidget00')
      await expect(menu.getByText('1–9 / 9', { exact: true })).toBeVisible()
      await expect(selected).toContainText(component.name)
      await expect(menu.getByRole('option', { name: /InventoryWidget105/ })).toHaveCount(0)
      await search.fill('')
      await expect(menu.getByText('1–20 / 106', { exact: true })).toBeVisible()
      await next.click()
      await expect(menu.getByText('21–40 / 106', { exact: true })).toBeVisible()
      await expect(selected).toContainText(component.name)
      expect(new URL(page.url()).searchParams.get('component')).toBe(component.id)

      await page.reload()
      await expect(openPicker).toContainText(component.name)
      await page.getByRole('combobox', { name: '标签' }).press('Enter')
      await page.getByRole('option', { name: '目录演示', exact: true }).click()
      await expect(page).toHaveURL(/tag=/)
      await expect(page.getByRole('link', { name: '后段组件示例', exact: true })).toBeVisible()
      await openPicker.click()
      await menu.getByRole('button', { name: '清除组件筛选' }).click()
      await expect(page).not.toHaveURL(/component=/)
      await expect(page).toHaveURL(/tag=/)
      await page.keyboard.press('Escape')
      await page.getByRole('combobox', { name: '示例导出格式' }).press('Enter')
      await page.getByRole('option', { name: 'JSON', exact: true }).click()
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: '导出整个项目库' }).click(),
      ])
      expect(download.suggestedFilename()).toMatch(/\.json$/)

      await page.setViewportSize({ width: 390, height: 844 })
      await page.getByRole('button', { name: '切换深色主题' }).click()
      await openPicker.click()
      await search.fill('InventoryWidget105')
      await expect(menu.getByRole('option', { name: /InventoryWidget105/ })).toBeVisible()
      await search.press('Enter')
      await expect(openPicker).toContainText(component.name)
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    }
    finally { await server.close() }
  }
  finally { rmSync(fixture, { recursive: true, force: true }) }
})

test('filters projects, reads component API and explains when no AI model is configured', async ({ page }) => {
  page.setDefaultTimeout(8_000)
  const data = browserData()
  try {
    const server = await startWorkbench({ root, dataDirectory: data, initialProjects: ['packages/components'], scan: true, port: 0, env: {} })
    try {
      const added = await page.request.post(`${server.url}/api/projects`, {
        headers: { 'X-Component-Intelligence': '1' },
        data: { directory: 'packages/ConfigForm/element', name: '表单组件适配' },
      })
      expect(added.ok()).toBe(true)
      await page.setViewportSize({ width: 869, height: 1035 })
      await page.goto(server.url)
      await expect(page.getByRole('link', { name: 'CopyText', exact: true })).toBeVisible({ timeout: coldScanTimeout })

      const project = page.getByRole('combobox', { name: '切换项目' })
      const menu = page.locator('.el-popper.ci-project-menu')
      const trigger = page.locator('.ci-project-picker .el-select__wrapper')
      const more = page.getByRole('button', { name: '更多操作' })
      await more.click()
      await page.getByRole('menuitem', { name: '切换项目' }).click()
      await trigger.click()
      await expect(menu).toBeVisible()
      const anchor = await trigger.boundingBox()
      const dropdown = await menu.boundingBox()
      expect(Math.abs(anchor!.x - dropdown!.x)).toBeLessThan(2)
      expect(Math.abs(anchor!.width - dropdown!.width)).toBeLessThan(2)
      await project.fill('表单')
      await expect(menu.getByText('表单组件适配')).toBeVisible()
      await expect(menu.getByText('packages/components')).toHaveCount(0)
      await project.fill('CONFIGFORM\\element')
      await expect(menu.getByText('packages/ConfigForm/element')).toBeVisible()
      await project.fill('missing-project')
      await expect(menu.getByText('没有匹配的项目')).toBeVisible()
      await project.fill('表单')
      await expect(menu.getByText('表单组件适配')).toBeVisible()
      await project.press('Enter')
      await expect(page.getByRole('heading', { name: '表单组件适配' })).toBeVisible()

      const dialog = page.getByRole('dialog', { name: '搜索组件' })
      const searchTrigger = page.getByRole('button', { name: '搜索组件', exact: true })
      await searchTrigger.click()
      await expect(dialog.getByRole('link', { name: '打开扫描' })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()

      await more.click()
      const unavailableAssistant = page.getByRole('menuitem', { name: 'AI 助手', exact: true })
      await expect(unavailableAssistant).toBeDisabled()
      await expect(unavailableAssistant).toHaveAttribute('title', /完成首次扫描/)
      await page.keyboard.press('Escape')
      await expect(unavailableAssistant).toBeHidden()

      await more.press('Enter')
      await page.getByRole('menuitem', { name: '切换项目' }).press('Enter')
      await trigger.click()
      await expect(menu.getByText('packages/ConfigForm/element')).toBeVisible()
      await menu.getByText('packages/components').click()
      await expect(page.getByRole('heading', { name: '@moluoxixi/components' })).toBeVisible()

      await page.keyboard.press('Control+k')
      const search = dialog.getByRole('combobox', { name: '搜索组件名称或属性' })
      await expect(search).toBeFocused()
      await search.fill('CopyText')
      const components = dialog.getByRole('listbox', { name: '组件搜索结果' })
      await expect(components.getByRole('option', { name: /CopyText/ }).first()).toBeVisible()
      await expect(dialog.getByRole('group')).toHaveCount(0)
      await search.press('ArrowDown')
      await expect(components.getByRole('option', { selected: true })).toContainText('HeadlessCopyText')
      await search.press('Enter')
      await expect(page.getByRole('heading', { name: 'HeadlessCopyText', exact: true })).toBeVisible()
      await expect(dialog).toBeHidden()
      const dock = page.getByRole('complementary', { name: '组件 AI 助手', exact: true })
      const prompt = dock.getByRole('textbox', { name: '组件问题' })
      await expect(prompt).toBeVisible()
      await expect(dock.locator('.assistant-context')).toContainText('HeadlessCopyText')

      const navigation = page.getByRole('navigation', { name: '主导航' })
      await expect(page.getByRole('complementary', { name: '工作台侧栏' })).toHaveCount(0)
      await expect(navigation.getByRole('link')).toHaveText(['组件', '示例'])
      const path = new URL(page.url()).pathname.split('/').slice(0, 3).join('/')
      for (const formerIndex of ['types', 'examples', 'relations']) {
        await page.goto(`${server.url}${path}/${formerIndex}`)
        await expect(page).toHaveURL(/\/overview$/)
      }

      await page.getByRole('link', { name: 'ConfigTable', exact: true }).click()
      const usageExamples = page.getByRole('region', { name: '使用示例', exact: true })
      await expect(usageExamples).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'AI 生成示例', exact: true })).toHaveCount(0)
      await expect(prompt).toBeVisible()
      await expect(prompt).not.toBeFocused()
      await expect(dock.locator('.assistant-context')).toContainText('ConfigTable')
      await expect(page.getByText(/基于 Element Plus ElTableV2 的高性能/)).toBeVisible()
      await expect(page.getByRole('link', { name: '关系图谱', exact: true })).toBeVisible()
      await page.getByRole('button', { name: '本页目录', exact: true }).click()
      await page.getByRole('menuitem', { name: /^Props/ }).click()
      await expect(page).toHaveURL(/#props$/)
      const numericProp = page.getByRole('row').filter({ hasText: 'currentRowIndex' })
      await expect(numericProp.getByText('number | undefined', { exact: true })).toBeVisible()
      await expect(numericProp.locator('details')).toHaveCount(0)
      const complexType = page.getByRole('row').filter({ hasText: 'getRowId' }).locator('.type-node')
      await expect(complexType.locator('.tree-children')).toHaveCount(0)
      await complexType.locator('summary').click()
      await expect(complexType.locator('.tree-children').first()).toBeVisible()

      await page.getByRole('link', { name: /查看诊断/ }).click()
      await expect(page).toHaveURL(/#diagnostics$/)
      await expect(page.getByRole('heading', { name: '分析诊断', exact: true })).toBeInViewport()
      await expect(page.locator('#diagnostics')).toContainText('TYPE_STRUCTURE_LIMIT')
      await page.getByRole('button', { name: '导出', exact: true }).click()
      const exportDialog = page.getByRole('dialog', { name: '导出组件知识' })
      await exportDialog.getByRole('radio', { name: '选定组件 ZIP' }).check()
      const componentSearch = exportDialog.getByRole('searchbox', { name: '筛选待导出组件' })
      await componentSearch.fill('ConfigTable')
      await exportDialog.getByRole('checkbox', { name: 'ConfigTable', exact: true }).check()
      await componentSearch.fill('CopyText')
      await exportDialog.getByRole('checkbox', { name: 'CopyText', exact: true }).check()
      await expect(exportDialog.getByRole('button', { name: '取消选择 ConfigTable' })).toBeVisible()
      const [download] = await Promise.all([page.waitForEvent('download'), exportDialog.getByRole('button', { name: '下载 ZIP' }).click()])
      const files = unzipSync(readFileSync((await download.path())!))
      expect(JSON.parse(strFromU8(files['index.json'])).components.map((item: { name: string }) => item.name)).toEqual(['ConfigTable', 'CopyText'])

      await page.setViewportSize({ width: 390, height: 844 })
      await page.getByRole('link', { name: '关系图谱', exact: true }).click()
      await expect(page.getByRole('button', { name: '组件 PopoverTableSelectBase', exact: true })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
      const tableKnowledge = page.getByRole('complementary', { name: '所选组件详情', exact: true })
      await tableKnowledge.getByText('Events', { exact: true }).click()
      await tableKnowledge.getByText('loaded', { exact: true }).click()
      await expect(tableKnowledge.getByText(/请求表格标准返回结构/)).toBeVisible()
      await tableKnowledge.getByText('Slots', { exact: true }).click()
      await tableKnowledge.getByText('empty', { exact: true }).click()
      await expect(tableKnowledge.getByRole('link', { name: 'ConfigTableEmptyScope', exact: true })).toBeVisible()
      await page.getByRole('link', { name: '返回 ConfigTable', exact: true }).click()
      await page.getByRole('button', { name: '切换深色主题' }).click()
      await expect(dock).toHaveAttribute('data-layout', 'bottom')
      await expect(prompt).toBeVisible()
      await expect(dock.getByText('在本地服务配置模型并重启后即可发送。')).toBeVisible()
      await expect(dock.getByRole('link', { name: '模型接入' })).toBeVisible()
      const send = dock.getByRole('button', { name: '发送', exact: true })
      await expect(send).toBeDisabled()
      await expect(send.locator('..')).toHaveAttribute('title', /配置模型/)
      const dockPanel = dock.locator('.ai-chat-workspace__panel')
      const dockBox = (await dockPanel.boundingBox())!
      expect(dockBox.x).toBeGreaterThan(0)
      expect(dockBox.x + dockBox.width).toBeLessThanOrEqual(390)
      await expect.poll(() => dockPanel.evaluate(el => el.getBoundingClientRect().bottom)).toBeCloseTo(832, 0)
      await dock.getByRole('button', { name: '收起 组件 AI 助手' }).click()
      await page.getByRole('button', { name: '本页目录', exact: true }).click()
      await page.getByRole('menuitem', { name: /^Props/ }).click()
      await expect(page).toHaveURL(/#props$/)
      await expect(prompt).toBeHidden()
      await navigation.getByRole('link', { name: '示例', exact: true }).click()
      const generateButton = page.getByRole('button', { name: 'AI 生成示例', exact: true })
      await generateButton.click()
      await expect(prompt).toHaveValue(/当前项目的组件/)
      await dock.getByRole('button', { name: '收起 组件 AI 助手' }).click()
      await navigation.getByRole('link', { name: '组件', exact: true }).click()
      await page.getByRole('link', { name: 'CopyText', exact: true }).click()
      await expect(prompt).toBeVisible()
      await expect(prompt).toHaveValue('')
      await expect(dock.locator('.assistant-context')).toContainText('CopyText')
      await page.goto(`${server.url}${path}/assets/new`)
      await expect(page).toHaveURL(/\/assets$/)
      await expect(generateButton).toBeVisible()
      await searchTrigger.click()
      await search.fill('zz-no-matches')
      await expect(dialog.getByText('没有找到匹配结果。试试更短的关键词。')).toBeVisible()
      await dialog.getByRole('button', { name: '清除搜索' }).click()
      await expect(search).toBeFocused()
      await expect(search).toHaveValue('')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    }
    finally { await server.close() }
  }
  finally { rmSync(data, { recursive: true, force: true }) }
})

test('reads a component, generates with the dock and synchronizes the selected example version', async ({ page }) => {
  const data = browserData()
  let copyText = ''
  const modelFixture = await startScriptedModel(({ messages }) => {
    const toolResults = messages.filter(message => message.role === 'tool')
    const revision = messages.some(message => message.role === 'user' && message.content.includes('改成第二版'))
    const name = revision ? '浏览器验收示例 v2' : '浏览器验收示例'
    switch (toolResults.length) {
      case 0: return [['get_component_props', { component: copyText, name: 'text' }]]
      case 1: return [['stage_example', {
        name,
        description: '使用 CopyText 复制文本。',
        componentIds: [copyText],
        dependencies: ['@moluoxixi/components'],
        tags: ['复制'],
        files: [{ path: 'Example.vue', encoding: 'utf8', content: `<script setup lang="ts">\nimport { CopyText } from '@moluoxixi/components/CopyText'\n</script>\n<template><CopyText text="${revision ? 'second' : 'browser'}" /></template>` }],
      }]]
      default: return '已使用 CopyText 的 text 属性生成示例。'
    }
  })
  let server: Awaited<ReturnType<typeof startWorkbench>> | undefined
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    server = await startWorkbench({ root, dataDirectory: data, documentationDirectory: data, initialProjects: ['packages/components'], scan: true, port: 0, env: modelFixture.env })
    await page.goto(server.url)
    await expect(page.getByRole('link', { name: 'CopyText', exact: true })).toBeVisible({ timeout: coldScanTimeout })
    await expect(page.getByRole('heading', { name: '@moluoxixi/components', exact: true })).toBeVisible()
    await expect(page.locator('.catalog-card').first().getByText('公开', { exact: true })).toBeVisible()
    const topbar = page.getByRole('banner')
    const more = topbar.getByRole('button', { name: '更多操作' })
    await expect(topbar.getByRole('button', { name: 'AI 助手', exact: true })).toHaveCount(0)
    await more.press('Enter')
    const assistant = page.getByRole('menuitem', { name: 'AI 助手', exact: true })
    await expect(assistant).toBeEnabled()
    await assistant.press('Enter')
    await expect(page.getByText('组件 AI 助手', { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')

    await page.getByRole('searchbox', { name: '搜索组件' }).fill('CopyText')
    await page.getByRole('combobox', { name: '公开状态' }).press('Enter')
    await page.getByRole('option', { name: '公开', exact: true }).click()
    await expect(page).toHaveURL(/visibility=public/)
    await page.getByRole('link', { name: 'CopyText', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'CopyText', exact: true })).toBeVisible()
    const copyImport = page.getByRole('button', { name: '复制导入语句 @moluoxixi/components/CopyText' })
    await expect(copyImport).toBeVisible()
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await copyImport.click()
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('import { CopyText } from "@moluoxixi/components/CopyText"')
    const outline = page.getByRole('navigation', { name: '本页目录' })
    const sections = page.getByRole('article', { name: 'CopyText 组件说明' }).locator('section')
    await expect.poll(() => sections.evaluateAll(elements => elements.slice(0, 4).map(element => element.id))).toEqual(['props', 'events', 'slots', 'exposed'])
    const usageExamples = page.getByRole('region', { name: '使用示例', exact: true })
    await expect(usageExamples).toHaveCount(0)

    await outline.getByRole('link', { name: /^Props/ }).click()
    await expect(page).toHaveURL(/#props$/)
    await expect(page.getByRole('heading', { name: /^Props/ })).toBeInViewport()
    const propsTable = page.getByRole('table', { name: /^Props/ })
    await expect(propsTable.getByRole('columnheader')).toHaveText(['名称', '类型', '默认值', '必填', '说明'])
    await expect(propsTable.getByRole('button', { name: /^询问/ })).toHaveCount(0)
    await expect(propsTable.locator('.evidence, .raw-type, .type-chip')).toHaveCount(0)
    const prop = propsTable.getByRole('row').filter({ hasText: /Plain text written to the clipboard/ })
    await expect(prop.getByText('string', { exact: true })).toBeVisible()
    await expect(prop.getByRole('cell', { name: '是', exact: true })).toBeVisible()
    const graphLink = page.getByRole('link', { name: '关系图谱', exact: true })
    await expect(graphLink).toBeInViewport()
    const graphTop = (await graphLink.boundingBox())!.y
    await outline.getByRole('link', { name: /^Events/ }).click()
    await expect(page.locator('#events').getByRole('columnheader', { name: '参数', exact: true })).toBeVisible()
    await outline.getByRole('link', { name: /^Slots/ }).click()
    await expect(outline.getByRole('link', { name: /^Slots/ })).toHaveAttribute('aria-current', 'location')
    await expect.poll(async () => (await graphLink.boundingBox())?.y).toBeCloseTo(graphTop, 0)
    await page.reload()
    await expect(page.getByRole('heading', { name: /^Slots/ })).toBeInViewport()
    await expect(outline.getByRole('link', { name: /类型定义|组件关系|导出与源码/ })).toHaveCount(0)
    await outline.getByRole('link', { name: '文档交付', exact: true }).click()
    await expect(page.getByRole('checkbox', { name: '提供给组件库文档' })).toBeChecked()
    const componentUrl = new URL(page.url())
    copyText = decodeURIComponent(componentUrl.pathname.split('/').at(-1)!)
    componentUrl.hash = 'examples'
    await page.goto(componentUrl.href)
    await expect(page).toHaveURL(url => url.hash === '')
    await expect(page.getByRole('heading', { name: /^Props/ })).toBeInViewport()
    componentUrl.hash = ''
    componentUrl.searchParams.set('tab', 'events')
    await page.goto(componentUrl.href)
    await expect(page.getByRole('heading', { name: /^Events/ })).toBeInViewport()
    const dock = page.getByRole('complementary', { name: '组件 AI 助手', exact: true })
    const prompt = dock.getByRole('textbox', { name: '组件问题' })
    await expect(prompt).toBeVisible()
    await expect(prompt).not.toBeFocused()
    await expect(dock).toHaveAttribute('data-layout', 'bottom')
    await expect(dock).toContainText('CopyText / events')
    await dock.getByRole('button', { name: '打开整页对话' }).click()
    await expect(dock).toHaveAttribute('data-layout', 'page')
    await expect(page.locator('main')).toHaveAttribute('inert', '')
    await dock.getByRole('button', { name: '返回底部对话' }).click()
    await expect(dock).toHaveAttribute('data-layout', 'bottom')
    await page.keyboard.press('Escape')
    await graphLink.click()
    await expect(page).toHaveURL(/\/relations\?root=/)
    const graphRoot = `c:${decodeURIComponent(componentUrl.pathname.split('/').at(-1)!)}`
    expect(new URL(page.url()).searchParams.get('root')).toBe(graphRoot)
    const graphCanvas = page.getByRole('region', { name: '组件关系画布', exact: true })
    await expect(graphCanvas.locator('.graph-node')).toHaveCount(2)
    await expect(graphCanvas.locator('.graph-edge[marker-end]')).toHaveCount(1)
    const relationEvidence = page.locator('details.relation-list')
    const relationPair = relationEvidence.locator('.relation-pair > summary').first()
    await expect(relationPair).toBeHidden()
    await relationEvidence.locator(':scope > summary').click()
    await expect(relationPair).toBeVisible()
    const definition = page.locator('.graph-inspector .evidence summary').filter({ hasText: /定义位置.*CopyText/ })
    await definition.click()
    await expect(page.locator('.graph-inspector pre').first()).toContainText('defineProps')
    await page.route('**/open-editor', route => route.fulfill({ json: { editor: 'webstorm' } }), { times: 1 })
    const editorRequest = page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/open-editor'))
    await page.locator('.graph-inspector').getByRole('button', { name: /在编辑器打开.*CopyText\/components\/index\.vue/ }).click()
    expect((await editorRequest).postDataJSON()).toEqual({ path: 'src/CopyText/components/index.vue', start: expect.any(Number), end: expect.any(Number) })
    await expect(page.getByText('已请求 WebStorm 打开源码。')).toBeVisible()
    await expect(page.getByRole('button', { name: '放大图谱' })).toBeVisible()
    await page.getByRole('button', { name: '放大图谱' }).click()
    await expect(page.getByText('118%', { exact: true })).toBeVisible()
    const relationKind = page.getByRole('combobox', { name: '关系类型' })
    await relationKind.press('Enter')
    await Promise.all([
      page.waitForResponse(response => response.url().includes('/graph?') && new URL(response.url()).searchParams.get('kind') === 'renders' && response.ok()),
      page.getByRole('option', { name: '渲染', exact: true }).click(),
    ])
    await expect(page).toHaveURL(/kind=renders/)
    const legacyGraph = new URL(page.url())
    legacyGraph.searchParams.set('view', 'tree')
    await page.goto(legacyGraph.href)
    await expect(page).toHaveURL(url => url.searchParams.get('root') === graphRoot && url.searchParams.get('kind') === 'renders' && !url.searchParams.has('view'))
    await expect(page.getByRole('button', { name: '层级视图', exact: true })).toHaveCount(0)
    await graphCanvas.getByRole('button', { name: '组件 HeadlessCopyText', exact: true }).press('Enter')
    const inspector = page.getByRole('complementary', { name: '所选组件详情', exact: true })
    await expect(inspector.getByRole('heading', { name: 'HeadlessCopyText', exact: true })).toBeVisible()
    await graphCanvas.getByRole('button', { name: '组件 CopyText', exact: true }).press('Enter')
    await inspector.getByText('Props', { exact: true }).click()
    await expect(inspector.getByText('Plain text written to the clipboard.', { exact: true })).toBeVisible()
    await inspector.locator('.knowledge-sources > details > summary').filter({ hasText: /^源码用例/ }).click({ timeout: 5000 })
    await inspector.getByRole('link', { name: /CopyText\.test\.ts/ }).first().click()
    await expect(page.getByRole('heading', { name: '实际使用代码' })).toBeVisible()
    await page.getByRole('link', { name: '返回关系图谱' }).click()
    await expect(page).toHaveURL(/kind=usage/)
    await expect(graphCanvas).toBeVisible()
    await expect(inspector.getByRole('link', { name: /CopyText\.test\.ts/ }).first()).toBeVisible()
    await inspector.getByText('Slots', { exact: true }).click()
    await inspector.getByText('icon', { exact: true }).click()
    await inspector.getByRole('link', { name: 'HeadlessCopyTextDefaultScope', exact: true }).click()
    await expect(page.getByRole('heading', { name: '类型结构', exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: '使用此定义的组件' })).toBeVisible()
    await page.getByRole('link', { name: '返回关系图谱' }).click()
    await expect(page).toHaveURL(/kind=type/)
    expect(new URL(page.url()).searchParams.get('root')).toBe(graphRoot)
    await expect(graphCanvas).toBeVisible()
    await expect(inspector.getByRole('link', { name: 'HeadlessCopyTextDefaultScope', exact: true })).toBeVisible()
    const navigation = page.getByRole('navigation', { name: '主导航' })
    await navigation.getByRole('link', { name: '组件', exact: true }).click()
    await page.getByRole('link', { name: '索引状态' }).click()
    await page.getByRole('button', { name: '刷新索引' }).click()
    const refresh = page.getByRole('row').nth(1)
    await expect(refresh.getByText('增量', { exact: true })).toBeVisible()
    await expect(refresh.getByText(/^(无变化|完成)$/)).toBeVisible({ timeout: coldScanTimeout })
    await page.getByRole('button', { name: /诊断问题/ }).click()
    await expect(page.getByText('EXPORT_SOURCE_NOT_FOUND', { exact: true })).toBeVisible()
    await more.click()
    await page.getByRole('menuitem', { name: '项目配置', exact: true }).click()
    await expect(page.getByRole('heading', { name: '索引与 TypeScript' })).toBeVisible()
    await expect(page.getByRole('heading', { name: '示例存储' })).toBeVisible()
    const editorSettings = page.getByRole('region', { name: '源码跳转', exact: true })
    const editorOrder = editorSettings.locator('li .editor-name')
    await expect(editorOrder).toContainText(['VS Code', 'WebStorm', '用户默认编辑器'])
    await expect(editorSettings.getByRole('button', { name: '上移 VS Code' }).locator('..')).toHaveAttribute('title', '已经是第一顺位。')
    await editorSettings.getByRole('button', { name: '上移 WebStorm' }).click()
    await editorSettings.getByRole('combobox', { name: '添加编辑器' }).press('Enter')
    await page.getByRole('option', { name: 'IntelliJ IDEA', exact: true }).click()
    await editorSettings.getByRole('button', { name: '保存跳转策略' }).click()
    await expect(page.getByText('编辑器跳转策略已保存。')).toBeVisible()
    await page.reload()
    await expect(editorOrder).toContainText(['WebStorm', 'VS Code', '用户默认编辑器', 'IntelliJ IDEA'])
    await navigation.getByRole('link', { name: '组件', exact: true }).click()
    await page.getByRole('link', { name: 'CopyText', exact: true }).click()
    await expect(prompt).toBeVisible()
    await expect(prompt).toHaveValue('')
    await prompt.fill('请用当前组件生成一个可静态检查的 Vue 示例。')
    const dockPanel = dock.locator('.ai-chat-workspace__panel')
    expect(await dock.evaluate(el => getComputedStyle(el).position)).toBe('fixed')
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    await expect.poll(() => dockPanel.evaluate(el => el.getBoundingClientRect().bottom)).toBeCloseTo(908, 0)
    const [generation] = await Promise.all([
      page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/chat')),
      dock.getByRole('button', { name: '发送', exact: true }).click(),
    ])
    expect(generation.postDataJSON().context.component).toBe(copyText)
    await expect(dock.getByText('静态检查通过', { exact: true })).toBeVisible()
    await expect(dock.locator('pre').filter({ hasText: 'text="browser"' })).toBeVisible()
    expect(modelFixture.requests.some(request => request.messages.some(message => message.role === 'tool' && message.content.includes('Plain text written to the clipboard')))).toBe(true)
    await dock.getByRole('button', { name: '在编辑器中调整' }).click()
    await expect(page.getByRole('heading', { name: '保存 AI 示例', exact: true })).toBeVisible()
    await expect(page.getByRole('complementary').getByRole('link', { name: 'CopyText', exact: true })).toBeVisible()
    await expect(page.getByRole('textbox', { name: '编辑 Example.vue', exact: true })).toHaveValue(/text="browser"/)
    await page.getByRole('button', { name: '检查当前代码' }).click()
    await expect(page.getByRole('main').getByText('静态检查通过', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '保存示例', exact: true }).click()
    await expect(page.getByRole('heading', { name: '浏览器验收示例' })).toBeVisible()
    await page.getByRole('checkbox', { name: '将此版本提供给文档' }).check()
    await expect(page.getByRole('checkbox', { name: '将此版本提供给文档' })).toBeChecked()
    const storedAsset = page.url()
    await navigation.getByRole('link', { name: '示例', exact: true }).click()
    await page.getByRole('link', { name: '浏览器验收示例', exact: true }).click()
    await page.reload()
    await expect(page.getByRole('heading', { name: '浏览器验收示例' })).toBeVisible()
    await page.getByRole('button', { name: '继续 AI 修改', exact: true }).click()
    await prompt.fill('保留 CopyText，改成第二版。')
    await dock.getByRole('button', { name: '发送', exact: true }).click()
    await expect(dock.locator('.assistant-draft > summary')).toContainText('浏览器验收示例 v2')
    await dock.getByRole('button', { name: '保存新版本', exact: true }).click()
    await dock.getByRole('button', { name: '打开资产', exact: true }).click()
    await expect(page.getByRole('heading', { name: '浏览器验收示例 v2' })).toBeVisible()
    const assetResponse = await page.request.get(storedAsset.replace('/p/', '/api/projects/'), { headers: { 'X-Component-Intelligence': '1' } })
    const persisted: AssetDetails = await assetResponse.json()
    expect(persisted.asset.versions.map(version => [version.source, version.draft.componentIds, version.validation.state])).toEqual([['ai', [copyText], 'passed'], ['ai', [copyText], 'passed']])
    await page.getByRole('button', { name: 'v1 · AI 生成', exact: true }).click()
    await page.getByRole('button', { name: '恢复此版本', exact: true }).click()
    await expect(page.getByRole('heading', { name: '浏览器验收示例', exact: true })).toBeVisible()
    await topbar.getByRole('button', { name: '导出', exact: true }).click()
    const exportDialog = page.getByRole('dialog', { name: '导出组件知识' })
    await exportDialog.getByRole('radio', { name: '同步到文档' }).check()
    await exportDialog.getByRole('searchbox', { name: '筛选待导出组件' }).fill('CopyText')
    await exportDialog.getByRole('checkbox', { name: 'CopyText', exact: true }).check()
    await exportDialog.getByRole('button', { name: '同步到组件库文档' }).click()
    await expect(exportDialog.getByText(/已同步 1 个组件、1 条示例/)).toBeVisible()
    expect(JSON.parse(readFileSync(join(data, documentationFeedName), 'utf8')).components).toMatchObject([{
      name: 'CopyText',
      provided: true,
      examples: [{ name: '浏览器验收示例', version: 1 }],
    }])
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 390, height: 844 })
    await topbar.getByRole('button', { name: '切换深色主题' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await navigation.getByRole('link', { name: '组件', exact: true }).click()
    await expect(page.getByRole('heading', { name: '@moluoxixi/components', exact: true })).toBeVisible()
    await page.getByRole('link', { name: 'CopyText', exact: true }).click()
    await expect(usageExamples).toHaveCount(0)
    const toc = outline.getByRole('button', { name: '本页目录', exact: true })
    await toc.click()
    await page.getByRole('menuitem', { name: /^Props/ }).click()
    await expect(page.getByRole('heading', { name: 'Props', exact: true })).toBeInViewport()
    const mobileTable = page.locator('#props .api-panel')
    const firstColumn = mobileTable.getByRole('columnheader', { name: '名称' })
    const nameX = (await firstColumn.boundingBox())!.x
    await mobileTable.evaluate((el) => {
      el.scrollLeft = 240
    })
    await expect.poll(() => mobileTable.evaluate(el => el.scrollLeft)).toBeGreaterThan(100)
    await expect.poll(async () => (await firstColumn.boundingBox())?.x).toBeCloseTo(nameX, 0)
    await toc.click()
    await page.getByRole('menuitem', { name: /^Slots/ }).click()
    await expect(page.getByRole('heading', { name: /^Slots/ })).toBeInViewport()
    await expect(graphLink).toBeInViewport({ ratio: 1 })
    await expect.poll(async () => (await graphLink.boundingBox())?.y).toBeLessThan(75)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    await expect(topbar.getByRole('button', { name: '切换浅色主题' })).toBeInViewport()
    await more.click()
    const model = page.getByRole('menuitem', { name: '模型接入', exact: true })
    await expect(model).toBeInViewport()
    await model.click()
    await expect(page).toHaveURL(/\/settings#ai-model$/)
    const modelHeading = page.getByRole('heading', { name: 'AI 模型', exact: true })
    await expect(modelHeading).toBeInViewport()
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(modelHeading).toBeInViewport()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    expect(errors).toEqual([])
  }
  finally {
    try {
      await server?.close()
    }
    finally {
      await modelFixture.close()
      rmSync(data, { recursive: true, force: true })
    }
  }
})
