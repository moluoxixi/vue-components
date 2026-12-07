import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ComponentKnowledge, validateManifest } from '../index'

const workspace = resolve(import.meta.dirname, '../../..')
const work = join(workspace, 'work')
let root: string
let cacheDirectory: string
let createdWork: boolean
let knowledge: ComponentKnowledge

function write(path: string, text: string) {
  const file = join(root, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}

function packageFiles(directory: string, name: string, publicName: string, privateName: string, missing: string[] = []) {
  write(`${directory}package.json`, JSON.stringify({
    name,
    dependencies: { vue: '^3.5.0' },
    exports: { '.': { source: './index.ts' }, ...Object.fromEntries(missing.map(key => [`./${key}`, { import: `./dist/${key}.js` }])) },
  }))
  write(`${directory}index.ts`, `export { default as ${publicName} } from './${publicName}.vue'`)
  for (const name of [publicName, privateName])
    write(`${directory}${name}.vue`, `<script setup lang="ts">const props = defineProps<{ label?: string }>()</script><template><span>{{ props.label }}</span></template>`)
}

describe('component-scoped package export diagnostics', () => {
  beforeAll(() => {
    createdWork = mkdirSync(work, { recursive: true }) !== undefined
    root = mkdtempSync(join(work, 'ci-diagnostic-scope-'))
    cacheDirectory = mkdtempSync(join(tmpdir(), 'ci-diagnostic-scope-'))
    mkdirSync(join(root, 'node_modules'))
    symlinkSync(resolve(import.meta.dirname, '../node_modules/vue'), join(root, 'node_modules/vue'), 'dir')
    packageFiles('', '@fixture/root', 'RootPublic', 'RootUnknown', ['generated-one', 'generated-two'])
    packageFiles('packages/alpha/', '@fixture/alpha', 'AlphaPublic', 'AlphaUnknown', ['generated'])
    // Identical names must not replace actual package boundaries as scope evidence.
    packageFiles('packages/beta/', '@fixture/alpha', 'BetaPublic', 'BetaInternal')
    packageFiles('packages/alpha/nested/', '@fixture/nested', 'NestedPublic', 'NestedInternal')
    write('tsconfig.json', JSON.stringify({ vueCompilerOptions: { plugins: ['not-executed'] } }))
    knowledge = new ComponentKnowledge({ root: workspace, cacheDirectory })
    knowledge.scanProject(root)
  }, 30_000)

  afterAll(() => {
    if (root)
      rmSync(root, { recursive: true, force: true })
    if (cacheDirectory)
      rmSync(cacheDirectory, { recursive: true, force: true })
    if (createdWork && !readdirSync(work).length)
      rmdirSync(work)
  })

  it.each([
    { component: 'RootUnknown', source: 'package.json', count: 2 },
    { component: 'AlphaUnknown', source: 'packages/alpha/package.json', count: 1 },
  ])('returns the package cause through every scoped query for $component', ({ component, source, count }) => {
    const detail = knowledge.getComponent(component, root)
    expect(detail.component).toMatchObject({ visibility: 'unknown', extraction: { missing: expect.arrayContaining(['exports']) } })
    expect(detail.diagnostics).toHaveLength(count)
    expect(detail.diagnostics.every(item => item.code === 'EXPORT_SOURCE_NOT_FOUND' && item.source?.path === source && item.componentId === undefined)).toBe(true)
    for (const section of ['props', 'events', 'slots', 'exposed'] as const)
      expect(knowledge.componentApi(component, section, root).diagnostics).toEqual(detail.diagnostics)
    expect(knowledge.getDiagnostics(root, component).items).toEqual(detail.diagnostics)
    expect(knowledge.getManifest(root, component).diagnostics).toEqual(detail.diagnostics)
    const exported = validateManifest(JSON.parse(knowledge.exportManifest(root, component).json))
    expect(exported.diagnostics).toEqual(detail.diagnostics)
    expect(exported.scope).toEqual({ kind: 'component', componentId: detail.component.id })
  })

  it('does not attach package-level uncertainty to confirmed public exports or unrelated internal components', () => {
    for (const name of ['RootPublic', 'AlphaPublic', 'BetaPublic', 'BetaInternal', 'NestedPublic', 'NestedInternal']) {
      const details = knowledge.getComponent(name, root)
      expect(details.component.visibility).not.toBe('unknown')
      expect(details.diagnostics.some(item => item.code === 'EXPORT_SOURCE_NOT_FOUND'), name).toBe(false)
      expect(knowledge.getDiagnostics(root, name).items).toEqual(details.diagnostics)
    }
  })

  it('keeps project-level diagnostics singular and applies pagination after selecting the component scope', () => {
    const before = knowledge.getManifest(root).diagnostics
    expect(before.filter(item => item.code === 'EXPORT_SOURCE_NOT_FOUND')).toHaveLength(3)
    expect(before.some(item => item.code === 'VUE_CONFIG_FEATURE_UNSUPPORTED')).toBe(true)
    const scoped = knowledge.getDiagnostics(root, 'RootUnknown', { offset: 1, limit: 1 })
    expect(scoped).toMatchObject({ total: 2, offset: 1, limit: 1, items: [expect.objectContaining({ code: 'EXPORT_SOURCE_NOT_FOUND' })] })
    expect(knowledge.getManifest(root).diagnostics).toEqual(before)
    expect(knowledge.getProjectInfo(root).stats.diagnostics).toBe(before.length)
  })

  it('preserves package boundaries when restoring a snapshot and when disk contents later change', () => {
    const restored = new ComponentKnowledge({ root: workspace, cacheDirectory })
    expect(restored.getComponent('AlphaUnknown', root).diagnostics).toEqual(knowledge.getComponent('AlphaUnknown', root).diagnostics)
    const path = join(root, 'packages/alpha/nested/package.json')
    const text = readFileSync(path, 'utf8')
    try {
      rmSync(path)
      expect(restored.getComponent('NestedInternal', root).diagnostics.some(item => item.code === 'EXPORT_SOURCE_NOT_FOUND')).toBe(false)
    }
    finally {
      writeFileSync(path, text)
    }
  })

  it('rejects missing or malformed native descriptions before using a cached index', () => {
    const path = join(cacheDirectory, readdirSync(cacheDirectory).find(path => path.endsWith('.json'))!)
    const original = readFileSync(path, 'utf8')
    const cache = JSON.parse(original)
    const id = cache.snapshot.manifest.components[0].id
    expect(cache.snapshot.nativeAnalysis[id].description === null || typeof cache.snapshot.nativeAnalysis[id].description === 'string').toBe(true)
    try {
      for (const description of [undefined, 42, { text: 'injected' }]) {
        const invalid = structuredClone(cache)
        invalid.snapshot.nativeAnalysis[id].description = description
        invalid.checksum = createHash('sha256').update(JSON.stringify(invalid.snapshot)).digest('hex')
        writeFileSync(path, JSON.stringify(invalid))
        expect(() => new ComponentKnowledge({ root: workspace, cacheDirectory }).getManifest(root)).toThrow(/no valid index/)
      }
    }
    finally {
      writeFileSync(path, original)
    }
    expect(new ComponentKnowledge({ root: workspace, cacheDirectory }).getManifest(root)).toEqual(knowledge.getManifest(root))
  })
})
