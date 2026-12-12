import type { Diagnostic, SourceRange } from '../schemas/manifest'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { closeSync, constants, lstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import ts from 'typescript'

const requireFromMeta = createRequire(createRequire(import.meta.url).resolve('vue-component-meta'))
const helperDirectory = dirname(realpathSync(requireFromMeta.resolve('vue-component-type-helpers')))
const builtinsDirectory = dirname(realpathSync(ts.getDefaultLibFilePath({})))
export const builtInExcludedDirectories = ['node_modules', 'dist', 'build', 'coverage', 'out', 'vendor', 'test-results', 'playwright-report'] as const
const ignored = new Set<string>(builtInExcludedDirectories)
const locked = /^(?:pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lock|pnpm-workspace\.yaml)$/
export const scripts = /\.(?:[cm]?[jt]s|[jt]sx)$/i
export const documentationFile = /\.md$/i
export const configs = /^(?:tsconfig|jsconfig)(?:\..+)?\.json$/
export const byName = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
export const slash = (path: string) => path.split(sep).join('/')
export const digest = (value: string) => createHash('sha256').update(value).digest('hex')
export function within(root: string, path: string) {
  const local = relative(root, path)
  return local !== '..' && !local.startsWith(`..${sep}`) && !isAbsolute(local)
}
export const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error)

export function directory(path: string): string {
  let actual: string
  try {
    actual = realpathSync(path)
    if (statSync(actual).isDirectory())
      return actual
  }
  catch (error) {
    throw new Error(`Project directory does not exist or is unreadable: ${path}`, { cause: error })
  }
  throw new Error(`Not a project directory: ${path}`)
}

export function distinctSources(sources: SourceRange[]) {
  return Array.from(new Map(sources.map(source => [`${source.path}:${source.start.offset}:${source.end.offset}`, source])).values())
}

export class SourceText {
  readonly hash: string
  private readonly lineStarts = [0]

  constructor(readonly path: string, readonly text: string) {
    this.hash = digest(text)
    for (const ending of text.matchAll(/\r\n|[\n\r\u2028\u2029]/g))
      this.lineStarts.push(ending.index + ending[0].length)
  }

  range(start: number, end: number): SourceRange {
    const position = (offset: number) => {
      let low = 0
      let high = this.lineStarts.length
      while (low + 1 < high) {
        const middle = (low + high) >>> 1
        if (this.lineStarts[middle] <= offset)
          low = middle
        else
          high = middle
      }
      return { offset, line: low + 1, column: offset - this.lineStarts[low] + 1 }
    }
    return { path: this.path, start: position(start), end: position(end) }
  }
}

// The workbench stores generated examples in objects/<asset>/<version>-<hash>.
// A directory name or a neighboring library.json alone is not enough evidence.
function exampleObjects(path: string) {
  const metadata = join(dirname(path), 'library.json')
  try {
    if (!lstatSync(metadata).isFile())
      return false
    // A library may contain many versions. Only inspect its fixed-format header.
    const file = openSync(metadata, constants.O_RDONLY | constants.O_NOFOLLOW)
    const buffer = Buffer.alloc(4096)
    let header: string
    try {
      header = buffer.toString('utf8', 0, readSync(file, buffer, 0, buffer.length, 0))
    }
    finally {
      closeSync(file)
    }
    const asset = /^\s*\{\s*"formatVersion"\s*:\s*1\s*,\s*"assets"\s*:\s*\[\s*\{\s*"id"\s*:\s*"([a-f0-9-]{36})"\s*,\s*"projectId"\s*:\s*"[a-f0-9-]{36}"/i.exec(header)
    const version = /"versions"\s*:\s*\[\s*\{\s*"id"\s*:\s*"([a-f0-9-]{36})"/i.exec(header)
    if (!asset || !version)
      return false
    const folder = join(path, asset[1])
    if (!lstatSync(folder).isDirectory())
      return false
    return readdirSync(folder, { withFileTypes: true }).some(entry =>
      entry.isDirectory() && entry.name.startsWith(version[1]) && /^-[a-f0-9]{20}$/.test(entry.name.slice(36)),
    )
  }
  catch {
    return false
  }
}

export function inventory(root: string, excluded: string[] = []): Map<string, SourceText> {
  const files = new Map<string, SourceText>()
  const directories = new Set(excluded.map(path => resolve(root, path)))
  function visit(dir: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => byName(a.name, b.name))) {
      const path = join(dir, entry.name)
      if (entry.isDirectory() && !entry.name.startsWith('.') && !ignored.has(entry.name) && !directories.has(path)
        && !(entry.name === 'objects' && exampleObjects(path))) {
        visit(path)
      }
      if (entry.isFile() && !entry.name.startsWith('.') && (
        scripts.test(entry.name) || /\.vue$/i.test(entry.name) || documentationFile.test(entry.name)
        || configs.test(entry.name) || entry.name === 'package.json' || locked.test(entry.name)
      )) {
        files.set(path, new SourceText(slash(relative(root, path)), readFileSync(path, 'utf8')))
      }
    }
  }
  visit(root)
  return files
}

// The Vue language service receives this host, including reads triggered by imports and config extends.
export function scopedSystem(root: string, boundary: string, files: Map<string, SourceText>, excluded: string[] = []) {
  const watched = new Map<string, string | null>()
  const generated = new Map<string, string>()
  const evidence = new Map(files)
  const known = new Map<string, string | undefined>()
  const privatePath = (path: string) => relative(boundary, path).split(sep).some(segment => segment.startsWith('.') && segment !== '.pnpm' && segment !== '.vue-global-types')
  const directories = excluded.map(path => resolve(root, path))
  const stores = new Map<string, boolean>()
  // Imports and tsconfig globs also need the exclusion. Only inspect canonical
  // paths within the authorized workspace, including targets of symlinks.
  function generatedExample(path: string) {
    if (!path.includes('objects') || !within(boundary, path))
      return false
    let current = boundary
    for (const part of relative(boundary, path).split(sep)) {
      current = join(current, part)
      if (part !== 'objects')
        continue
      if (!stores.has(current))
        stores.set(current, exampleObjects(current))
      if (stores.get(current))
        return true
    }
    return false
  }
  const allowed = (path: string) => (within(boundary, path) && !privatePath(path) && !directories.some(directory => within(directory, path)))
    || within(helperDirectory, path) || within(builtinsDirectory, path)

  function real(path: string) {
    const absolute = resolve(root, path)
    if (!allowed(absolute))
      return undefined
    try {
      const actual = realpathSync(absolute)
      return allowed(actual) && !generatedExample(actual) ? actual : undefined
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && /[\\/]node_modules[\\/].*package\.json$/.test(absolute))
        watched.set(absolute, null)
      return undefined
    }
  }

  function read(path: string) {
    const absolute = resolve(root, path)
    const actual = real(absolute)
    if (!actual)
      return undefined
    const knownFile = files.get(actual)
    if (knownFile)
      return knownFile.text
    if (known.has(absolute))
      return known.get(absolute)
    if (!statSync(actual).isFile() || !/\.(?:[cm]?[jt]sx?|vue|json|md)$/i.test(actual))
      return undefined
    const content = readFileSync(actual, 'utf8')
    known.set(absolute, content)
    watched.set(absolute, digest(content))
    return content
  }

  function isDirectory(path: string) {
    const actual = real(path)
    return !!actual && statSync(actual).isDirectory()
  }

  function entries(path: string) {
    const actual = real(path)
    const result: { files: string[], directories: string[] } = { files: [], directories: [] }
    if (!actual || !statSync(actual).isDirectory())
      return result
    for (const entry of readdirSync(actual, { withFileTypes: true })) {
      if (entry.isDirectory() && !entry.name.startsWith('.') && !ignored.has(entry.name) && allowed(join(actual, entry.name)) && !generatedExample(join(actual, entry.name)))
        result.directories.push(entry.name)
      if (entry.isFile() && !entry.name.startsWith('.'))
        result.files.push(entry.name)
    }
    return result
  }

  // TypeScript's own tsconfig glob matcher, with a scope-checked directory listing.
  const { matchFiles } = ts as typeof ts & {
    matchFiles: (
      path: string,
      extensions: readonly string[] | undefined,
      excludes: readonly string[] | undefined,
      includes: readonly string[] | undefined,
      caseSensitive: boolean,
      cwd: string,
      depth: number | undefined,
      getEntries: typeof entries,
      realpath: (path: string) => string,
    ) => string[]
  }

  const sys: ts.System = {
    ...ts.sys,
    write: () => {},
    getCurrentDirectory: () => root,
    realpath: path => real(path) ?? path,
    fileExists(path) {
      if (generated.has(resolve(root, path)))
        return true
      const actual = real(path)
      return !!actual && statSync(actual).isFile()
    },
    directoryExists: isDirectory,
    getDirectories(path) {
      const actual = real(path)
      if (!actual || !statSync(actual).isDirectory())
        return []
      return readdirSync(actual, { withFileTypes: true })
        .filter(entry => isDirectory(join(path, entry.name)))
        .map(entry => entry.name)
    },
    readDirectory: (path, extensions, excludes, includes, depth) => matchFiles(
      path,
      extensions,
      excludes,
      includes,
      ts.sys.useCaseSensitiveFileNames,
      root,
      depth,
      entries,
      p => real(p) ?? p,
    ),
    readFile: path => generated.get(resolve(root, path)) ?? read(path),
    writeFile: (path, content) => generated.set(resolve(root, path), content),
  }

  function sourceFile(path: string) {
    const actual = real(path)
    if (!actual || !within(boundary, actual))
      return undefined
    let source = evidence.get(actual)
    if (!source) {
      const text = read(path)
      if (text === undefined)
        return undefined
      source = new SourceText(slash(relative(root, actual)), text)
      evidence.set(actual, source)
    }
    return source
  }

  return { sys, watched, read, sourceFile, real }
}

export function readObject(source: SourceText, diagnostics: Diagnostic[]): Record<string, unknown> {
  try {
    const data: unknown = JSON.parse(source.text)
    if (data && typeof data === 'object' && !Array.isArray(data))
      return data as Record<string, unknown>
    throw new Error('expected an object')
  }
  catch (error) {
    diagnostics.push({
      code: 'INVALID_PACKAGE_JSON',
      severity: 'warning',
      message: messageOf(error),
      source: source.range(0, source.text.length),
    })
    return {}
  }
}

export type ProjectSystem = ReturnType<typeof scopedSystem>
