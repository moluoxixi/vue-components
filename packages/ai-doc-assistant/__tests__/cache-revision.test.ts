import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ComponentKnowledge } from '../index'

const root = resolve(import.meta.dirname, '../../..')
const project = resolve(import.meta.dirname, 'fixtures/IntelligenceProject')

describe('knowledge cache algorithm revisions', () => {
  it('rebuilds an older algorithm index even when the project sources have not changed', () => {
    const cacheDirectory = mkdtempSync(join(tmpdir(), 'component-knowledge-revision-'))
    try {
      const initial = new ComponentKnowledge({ root, cacheDirectory })
      initial.scanProject(project)
      const path = join(cacheDirectory, readdirSync(cacheDirectory).find(path => path.endsWith('.json'))!)
      const cache = JSON.parse(readFileSync(path, 'utf8'))
      cache.version -= 1
      writeFileSync(path, JSON.stringify(cache))

      const restored = new ComponentKnowledge({ root, cacheDirectory })
      expect(() => restored.getManifest(project)).toThrow(/no valid index/)
      expect(restored.scanProject(project).changes.mode).toBe('full')
      expect(new ComponentKnowledge({ root, cacheDirectory }).getManifest(project)).toEqual(restored.getManifest(project))
    }
    finally {
      rmSync(cacheDirectory, { recursive: true, force: true })
    }
  }, 30_000)

  it('rejects a cache that cannot separate native and forwarded knowledge', () => {
    const cacheDirectory = mkdtempSync(join(tmpdir(), 'component-knowledge-native-'))
    try {
      const initial = new ComponentKnowledge({ root, cacheDirectory })
      initial.scanProject(project)
      const path = join(cacheDirectory, readdirSync(cacheDirectory).find(path => path.endsWith('.json'))!)
      const cache = JSON.parse(readFileSync(path, 'utf8'))
      const componentId = cache.snapshot.manifest.components[0].id
      for (const invalid of [undefined, { types: ['not-in-the-manifest'], extraction: cache.snapshot.nativeAnalysis[componentId].extraction }, { types: [], extraction: {} }]) {
        const altered = structuredClone(cache)
        altered.snapshot.nativeAnalysis[componentId] = invalid
        altered.checksum = createHash('sha256').update(JSON.stringify(altered.snapshot)).digest('hex')
        writeFileSync(path, JSON.stringify(altered))
        expect(() => new ComponentKnowledge({ root, cacheDirectory }).getManifest(project)).toThrow(/no valid index/)
      }
    }
    finally {
      rmSync(cacheDirectory, { recursive: true, force: true })
    }
  }, 30_000)
})
