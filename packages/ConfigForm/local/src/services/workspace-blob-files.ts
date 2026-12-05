import { Buffer } from 'node:buffer'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, linkSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WorkspaceStorageError } from '@moluoxixi/config-form-model'

interface BlobReference {
  digest: string
  path: string[]
  dataUrl?: string
  text?: true
}

const dataUrlPattern = /^(data:[^,]{1,256};base64,)([a-z0-9+/=]*)$/iu

export function createWorkspaceBlobFiles(directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  if (lstatSync(directory).isSymbolicLink())
    throw new WorkspaceStorageError('STORAGE_INVALID', 'Workspace resource directory cannot be a symbolic link.')

  function blobPath(digest: string): string {
    if (!/^[a-f0-9]{64}$/u.test(digest))
      throw new WorkspaceStorageError('STORAGE_CORRUPT', 'An invalid resource reference was found.')
    return join(directory, digest)
  }

  function put(bytes: Uint8Array): string {
    const digest = createHash('sha256').update(bytes).digest('hex')
    const path = blobPath(digest)
    if (!existsSync(path)) {
      const temporary = join(directory, randomUUID())
      try {
        writeFileSync(temporary, bytes, { flag: 'wx', mode: 0o600, flush: true })
        try {
          linkSync(temporary, path)
        }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST')
            throw error
        }
      }
      finally {
        rmSync(temporary, { force: true })
      }
    }
    return digest
  }

  function encode(input: unknown): { value: string, blobs: string } {
    const references: BlobReference[] = []
    function visit(value: unknown, path: string[]): unknown {
      if (value instanceof Uint8Array) {
        references.push({ path, digest: put(value) })
        return null
      }
      if (typeof value === 'string' && value.startsWith('data:')) {
        const match = dataUrlPattern.exec(value)
        if (match) {
          const bytes = Buffer.from(match[2]!, 'base64')
          if (bytes.toString('base64') === match[2]) {
            references.push({ path, digest: put(bytes), dataUrl: match[1] })
            return null
          }
        }
      }
      if (Array.isArray(value))
        return value.map((item, index) => visit(item, [...path, String(index)]))
      if (value && typeof value === 'object') {
        const item = value as Record<string, unknown>
        const attachment = typeof item.mediaType === 'string' && typeof item.name === 'string'
          && typeof item.id === 'string' && typeof item.data === 'string'
        return Object.fromEntries(Object.entries(item).map(([key, child]) => {
          const field = [...path, key]
          if (attachment && key === 'data' && typeof child === 'string' && !child.startsWith('data:')) {
            references.push({ path: field, digest: put(Buffer.from(child)), text: true })
            return [key, null]
          }
          return [key, visit(child, field)]
        }))
      }
      return value
    }
    return { value: JSON.stringify(visit(input, [])), blobs: JSON.stringify(references) }
  }

  function decode(valueText: string, referencesText: string): unknown {
    let value: unknown = JSON.parse(valueText)
    const references = JSON.parse(referencesText) as BlobReference[]
    for (const reference of references) {
      const path = blobPath(reference.digest)
      if (!existsSync(path) || !lstatSync(path).isFile())
        throw new WorkspaceStorageError('STORAGE_CORRUPT', 'A stored resource file is missing.')
      const bytes = readFileSync(path)
      if (createHash('sha256').update(bytes).digest('hex') !== reference.digest)
        throw new WorkspaceStorageError('STORAGE_CORRUPT', 'A stored resource file does not match its checksum.')
      const binary = reference.text
        ? bytes.toString('utf8')
        : reference.dataUrl === undefined ? new Uint8Array(bytes) : reference.dataUrl + bytes.toString('base64')
      if (!reference.path.length) {
        value = binary
        continue
      }
      let parent = value as Record<string, unknown>
      for (const segment of reference.path.slice(0, -1)) {
        if (!Object.hasOwn(parent, segment))
          throw new WorkspaceStorageError('STORAGE_CORRUPT', 'A resource reference does not match its record.')
        parent = parent[segment] as Record<string, unknown>
      }
      const key = reference.path.at(-1)!
      if (!Object.hasOwn(parent, key) || parent[key] !== null)
        throw new WorkspaceStorageError('STORAGE_CORRUPT', 'A resource reference does not match its record.')
      Object.defineProperty(parent, key, { enumerable: true, configurable: true, writable: true, value: binary })
    }
    return value
  }
  return { encode, decode }
}
