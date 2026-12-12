import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ComponentKnowledge } from '../index'
import { inventory, scopedSystem } from '../src/core/analysis/services/project-files'

const id = randomUUID()
const version = randomUUID()
const folder = `objects/${id}/${version}-1234567890abcdef1234`
const metadata = JSON.stringify({ formatVersion: 1, assets: [{ id, projectId: randomUUID(), versions: [{ id: version, number: 1 }] }] })

describe('workbench example storage in project sources', () => {
  let root: string

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'component-example-storage-')))
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  function addSource(store: string) {
    const path = join(root, store, folder)
    mkdirSync(path, { recursive: true })
    writeFileSync(join(path, 'Example.ts'), 'export const example = true')
    return join(path, 'Example.ts')
  }

  it('drops old cached inputs and filters generated files from imports, aliases and TypeScript globs', () => {
    const generated = addSource('examples')
    writeFileSync(join(root, 'examples/Source.ts'), 'export const source = true')
    const options = { root, cacheDirectory: join(root, '.cache') }
    const old = new ComponentKnowledge(options).scanProject()
    expect(old.project.files).toBe(2)
    writeFileSync(join(root, 'examples/library.json'), metadata)
    symlinkSync(generated, join(root, 'Alias.ts'), 'file')
    const cleaned = new ComponentKnowledge(options).refreshProject()
    expect(cleaned.changes.removed).toEqual([`examples/${folder}/Example.ts`])
    expect(cleaned.project.files).toBe(1)
    const host = scopedSystem(root, root, inventory(root))
    expect(host.read(generated)).toBeUndefined()
    expect(host.sourceFile(join(root, 'Alias.ts'))).toBeUndefined()
    expect(host.sys.getDirectories(join(root, 'examples'))).not.toContain('objects')
    expect(host.sys.readDirectory(root, ['.ts'], undefined, ['**/*.ts'])).toEqual([join(root, 'examples/Source.ts')])
  })

  it('keeps ordinary and malformed collections, ignores symlink markers and bounds metadata reads', () => {
    const expected = ['ordinary', 'invalid', 'mismatch', 'link', 'oversized'].map(addSource)
    addSource('known')
    writeFileSync(join(root, 'ordinary/library.json'), '{"formatVersion":1,"assets":[]}')
    writeFileSync(join(root, 'invalid/library.json'), '{')
    writeFileSync(join(root, 'mismatch/library.json'), metadata.replace(version, randomUUID()))
    writeFileSync(join(root, 'oversized/library.json'), ' '.repeat(128 * 1024))
    writeFileSync(join(root, 'known/library.json'), metadata + ' '.repeat(128 * 1024))
    symlinkSync(join(root, 'known/library.json'), join(root, 'link/library.json'), 'file')
    expect([...inventory(root).keys()].sort()).toEqual(expected.sort())
  })
})
