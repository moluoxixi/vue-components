// @vitest-environment node
import { Buffer } from 'node:buffer'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { synchronizeElementPlusDocsContent } from '@moluoxixi/vitepress-theme-element-plus/node'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { documentationFeed, documentationKey } from '../../../../packages/component-intelligence-workbench/src/shared/services/documentation-feed'
import { docsProject, getLocalizedComponents, getLocalizedUtilities } from '../../.vitepress/catalog'
import { docsLocales } from '../../.vitepress/site/config'
import { hiddenComponentSlugs } from '../component-delivery.mts'
import { GENERATED_COMPONENT_ROUTE_MARKER } from '../component-routes.mts'
import { generateComponentRoutes } from '../generate-component-routes.mts'
import {
  GENERATED_UTILITY_ROUTE_MARKER,
  generateUtilityRoutes,
} from '../generate-utility-routes.mts'

const projectRoot = resolve(import.meta.dirname, '../../../..')
const docsRoot = resolve(projectRoot, 'docs/vitepress')
mkdirSync(resolve(docsRoot, '.generated'), { recursive: true })
const generatedRoot = mkdtempSync(resolve(docsRoot, '.generated/ci-doc-component-routes-'))
const contentRoot = resolve(generatedRoot, 'content')

beforeAll(async () => {
  synchronizeElementPlusDocsContent({
    docsRoot,
    generatedRoot,
    project: docsProject,
    projectRoot,
  })
  generateComponentRoutes(contentRoot, new Map())
  generateUtilityRoutes(contentRoot)
})

afterAll(() => {
  rmSync(generatedRoot, { force: true, recursive: true })
})

describe('generated searchable component routes', () => {
  it('materializes every localized component as a VitePress Markdown page', () => {
    for (const locale of Object.keys(docsLocales) as Array<keyof typeof docsLocales>) {
      const configured = docsLocales[locale]
      const directory = resolve(
        contentRoot,
        configured.sourceDirectory,
        docsProject.documentation.componentsRoute,
      )
      const expected = getLocalizedComponents(locale).map(component => `${component.slug}.md`).sort()
      const actual = readdirSync(directory)
        .filter(fileName => fileName !== 'index.md' && fileName.endsWith('.md'))
        .sort()
      expect(actual).toEqual(expected)

      for (const fileName of actual) {
        expect(readFileSync(resolve(directory, fileName), 'utf8'))
          .toContain(GENERATED_COMPONENT_ROUTE_MARKER)
      }
    }
  })

  it('includes the ConfigForm family alias in both adapter routes', () => {
    for (const relativePath of [
      'zh/components/antd-config-form.md',
      'zh/components/element-config-form.md',
      'en/components/antd-config-form.md',
      'en/components/element-config-form.md',
    ]) {
      expect(readFileSync(resolve(contentRoot, relativePath), 'utf8'))
        .toContain('<span hidden data-doc-search-aliases>ConfigForm config form config-form</span>')
    }
  })

  it('materializes every localized utility inside the runtime content tree', () => {
    for (const locale of Object.keys(docsLocales) as Array<keyof typeof docsLocales>) {
      const configured = docsLocales[locale]
      const directory = resolve(contentRoot, configured.sourceDirectory, 'utils')
      const generated = readdirSync(directory)
        .filter(fileName => fileName !== 'index.md' && fileName.endsWith('.md'))
      const expectedCount = getLocalizedUtilities(locale).length
      expect(generated).toHaveLength(expectedCount)
      for (const fileName of generated) {
        const source = readFileSync(resolve(directory, fileName), 'utf8')
        expect(source).toContain(GENERATED_UTILITY_ROUTE_MARKER)
        expect(source).toContain('lastUpdated: false')
      }
    }
  })

  it('injects the selected example files as preview data and removes hidden component routes', () => {
    const source = '<template><CopyText text="选中的文档示例" /></template>\n<!-- </script><inert-test> -->'
    const feed = documentationFeed.parse({ version: 1, components: [
      { packageName: '@moluoxixi/components', name: 'ConfigTable', provided: false, examples: [] },
      { packageName: '@moluoxixi/components', name: 'CopyText', provided: true, examples: [{
        id: 'e93d9489-d7fa-4a17-8dc3-d116cac426a1',
        version: 2,
        name: '已审核示例',
        description: '',
        files: [{ path: 'Example.vue', encoding: 'utf8', content: source }, { path: 'data.txt', encoding: 'utf8', content: '示例资源' }],
      }] },
    ] })
    const delivery = new Map(feed.components.map(entry => [documentationKey(entry), entry]))
    expect(hiddenComponentSlugs(delivery)).toEqual(['config-table'])
    generateComponentRoutes(contentRoot, delivery)
    for (const locale of ['zh', 'en']) {
      expect(existsSync(resolve(contentRoot, `${locale}/components/config-table.md`))).toBe(false)
      const page = readFileSync(resolve(contentRoot, `${locale}/components/copy-text.md`), 'utf8')
      expect(page).not.toContain('<inert-test>')
      const payload = /<WorkbenchExamplePreview payload="([^"]+)"\s*\/>/.exec(page)?.[1]
      expect(JSON.parse(Buffer.from(payload!, 'base64').toString('utf8'))).toEqual(feed.components[1].examples)
    }
  })
})
