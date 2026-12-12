import type { Projects } from '../src/server/services/projects'
import type { ExampleAsset, ExampleFile } from '../src/shared'
import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { documentationFeedLimit, documentationFeedName } from '@moluoxixi/ai-doc-assistant/api-contract'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ExampleAssets, safeUnzip } from '../src/assets'
import { readTransfer } from '../src/assets/services/archive'
import { syncDocumentation } from '../src/server/services/delivery'
import { FILE_LIMIT } from '../src/shared'

const project = randomUUID()
let directory: string
let assets: ExampleAssets

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'ciw-delivery-test-'))
  assets = new ExampleAssets(directory, join(directory, 'files'), () => undefined)
})

afterEach(() => {
  assets.close()
  rmSync(directory, { recursive: true, force: true })
})

function save(files: ExampleFile[], componentIds = ['Card']) {
  return assets.save(project, {
    name: '示例',
    description: '',
    componentIds,
    files,
    dependencies: [],
    tags: [],
    category: '',
    favorite: false,
  }).asset
}

const library = 'component-intelligence-library.json'
const index = 'component-intelligence-sources.json'
it.each([library, index, index.toUpperCase(), `${index}/entry.json`])('round-trips source paths conflicting with ZIP metadata at %s', (path) => {
  const files: ExampleFile[] = [
    { path, encoding: 'utf8', content: '{"project": true}' },
    { path: 'assets/image.bin', encoding: 'base64', content: 'AP8=' },
  ]
  save(files)
  const { filename, data } = assets.export(project, 'source')
  expect(readTransfer({ format: 'zip', filename, content: Buffer.from(data).toString('base64') })).toEqual({
    format: 'source',
    files: 2,
    unknown: [],
    sources: [{ name: '示例', componentIds: ['Card'], files }],
  })
})

it('keeps ordinary single-example files at the ZIP root', () => {
  const paths = ['Card.vue', `nested/${library}`, `nested/${index}`, `${index}.txt`]
  save(paths.map(path => ({ path, encoding: 'utf8', content: '' })))
  const archive = safeUnzip(Buffer.from(assets.export(project, 'source').data))
  expect([...archive.keys()]).toEqual([...paths, index])
})

function sync(asset: ExampleAsset, selected: string[]) {
  const version = asset.versions[0]
  const components = version.draft.componentIds.map(id => ({ id, name: id, visibility: 'public', packageName: 'ui' }))
  const projects = {
    view: () => ({ manifest: { components } }),
    delivery: () => ({ excludedComponents: [], exampleVersions: { [asset.id]: version.id } }),
  } as unknown as Projects
  return syncDocumentation(projects, assets, project, selected, directory)
}

it.each([0, 1])('rejects oversized JSON before joining repeated content with %i existing components', (existing) => {
  const ids = Array.from({ length: 16 }, (_, i) => `Card${i}`)
  const asset = save([{ path: 'data.txt', encoding: 'utf8', content: '\n'.repeat(FILE_LIMIT / 2) }], ids)
  const path = join(directory, documentationFeedName)
  if (existing)
    sync(asset, ids.slice(0, existing))
  else
    writeFileSync(path, '{"version":1,"components":[]}')
  const original = readFileSync(path, 'utf8')
  const stringify = vi.spyOn(JSON, 'stringify')
  try {
    expect(() => sync(asset, ids.slice(existing))).toThrow(/文档交付文件超过 32 MiB/)
    expect(stringify.mock.results.some(result => result.type === 'return' && Buffer.byteLength(result.value) > documentationFeedLimit)).toBe(false)
  }
  finally {
    stringify.mockRestore()
  }
  expect(readFileSync(path, 'utf8')).toBe(original)
  expect(sync(asset, ids.slice(0, 1))).toMatchObject({ components: 1, examples: 1 })
})

it('preserves the formatted feed and every association when syncing shared examples in batches', () => {
  const files: ExampleFile[] = [{ path: '示例.txt', encoding: 'utf8', content: '"中文"\n\\' }]
  const asset = save(files, ['Card', 'Button'])
  const { path } = sync(asset, ['Card'])
  sync(asset, ['Button'])
  const examples = [{ id: asset.id, version: 1, name: '示例', description: '', files }]
  const components = ['Button', 'Card'].map(name => ({ packageName: 'ui', name, provided: true, examples }))
  expect(readFileSync(path, 'utf8')).toBe(`${JSON.stringify({ version: 1, components }, null, 2)}\n`)
})
