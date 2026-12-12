// @vitest-environment node
import type { WorkspaceArchive } from '@moluoxixi/config-form-model'
import { decodeWorkspaceBytes, encodeWorkspaceBytes, sha256ContentHash, validateWorkspaceArchive, validateWorkspaceSnapshot } from '@moluoxixi/config-form-model'
import { mapRepositoryArguments, mapRepositoryResult } from '@moluoxixi/config-form-studio/client'
import { describe, expect, it } from 'vitest'

function bytes(length: number): Uint8Array {
  return Uint8Array.from({ length }, (_, index) => (index * 31 + (index >>> 8)) & 255)
}

describe('workspace binary codec capacity and canonical data', () => {
  it.each([0, 1, 2, 3, 4, 32767, 32768, 32769, 1024 * 1024])('preserves all bytes at length %i', async (length) => {
    const original = bytes(length)
    const decoded = decodeWorkspaceBytes(encodeWorkspaceBytes(original))
    expect(decoded.byteLength).toBe(length)
    expect(await sha256ContentHash(decoded)).toBe(await sha256ContentHash(original))
  })

  it.each(['Zg', 'Zg===', 'Z g=', 'Zg==\n', 'Zg--', 'AA=A', '=AAA', 'Zh==', 'Zm9='])('rejects noncanonical encoding %j', (encoded) => {
    expect(() => decodeWorkspaceBytes(encoded)).toThrow(expect.objectContaining({ code: 'STORAGE_INVALID' }))
  })

  it('saves and reads a four MiB resource through the existing HTTP codec', async () => {
    const original = bytes(4 * 1024 * 1024)
    const encoded = mapRepositoryResult('readEmbedded', original, 'encode')
    const decoded = mapRepositoryResult('readEmbedded', encoded, 'decode') as Uint8Array
    expect(decoded.byteLength).toBe(original.byteLength)
    expect(await sha256ContentHash(decoded)).toBe(await sha256ContentHash(original))
    for (const method of ['create', 'commit'] as const) {
      const field = method === 'create' ? 'embeddedContents' : 'embeddedWrites'
      const args = [{ [field]: [{ resourceId: 'large', contentHash: 'test', bytes: original }] }]
      const wire = mapRepositoryArguments(method, args, 'encode')
      const roundTrip = mapRepositoryArguments(method, wire, 'decode') as Array<Record<string, Array<{ bytes: Uint8Array }>>>
      expect(await sha256ContentHash(roundTrip[0]![field]![0]!.bytes)).toBe(await sha256ContentHash(original))
    }
  }, 30_000)

  it('keeps HTTP decode errors as TypeError', () => {
    expect(() => mapRepositoryResult('readEmbedded', '%%%=', 'decode')).toThrow(TypeError)
  })
})

describe.skipIf(process.env.CONFIG_FORM_STORAGE_BOUNDARIES !== '1')('full archive record boundary (opt in)', () => {
  it.each([149_999, 150_000])('validates exactly %i records', async (count) => {
    const records = Array.from({ length: count }, (_, index) => ({
      key: `workspace-record:preferences:boundary-${String(index).padStart(6, '0')}`,
      value: index,
    }))
    const archive: WorkspaceArchive = {
      format: 'config-form-workspace',
      version: 1,
      records,
      checksum: await sha256ContentHash(new TextEncoder().encode(JSON.stringify(records))),
    }
    expect(await validateWorkspaceArchive(archive)).toBe(archive)
  }, 120_000)

  it('allows 150,001 records in a live workspace but rejects a single import of that size', async () => {
    const records = Array.from({ length: 150_001 }, (_, index) => ({
      key: `workspace-record:preferences:boundary-${String(index).padStart(6, '0')}`,
      value: index,
    }))
    const archive: WorkspaceArchive = {
      format: 'config-form-workspace',
      version: 1,
      records,
      checksum: await sha256ContentHash(new TextEncoder().encode(JSON.stringify(records))),
    }
    await expect(validateWorkspaceSnapshot(archive)).resolves.toBe(archive)
    await expect(validateWorkspaceArchive(archive)).rejects.toMatchObject({ code: 'STORAGE_TOO_LARGE' })
  }, 120_000)
})
