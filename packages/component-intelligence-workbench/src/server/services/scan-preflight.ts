import type { ScanPreflight } from '../../shared/index.js'
import { Buffer } from 'node:buffer'
import { closeSync, constants, lstatSync, openSync, readlinkSync, readSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { existingDirectory, inside } from '../../local/index.js'

type Probe = 'outside' | 'missing' | 'unknown' | { path: string, directory: boolean }

// Read the link itself first. Even a broken link can tell us that its target
// would leave the authorized workspace, without probing that target.
function probe(root: string, file: string, links = 0): Probe {
  if (!inside(root, file))
    return 'outside'
  if (file === root)
    return { path: root, directory: true }
  if (links >= 40)
    return 'unknown'
  const parts = relative(root, file).split(sep)
  let path = root
  for (const [index, part] of parts.entries()) {
    if (part.startsWith('.') && part !== '.pnpm' && part !== '.vue-global-types')
      return 'unknown'
    path = join(path, part)
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (!stat)
      return 'missing'
    if (stat.isSymbolicLink()) {
      const target = resolve(dirname(path), readlinkSync(path))
      return probe(root, join(target, ...parts.slice(index + 1)), links + 1)
    }
    if (index === parts.length - 1)
      return stat.isFile() || stat.isDirectory() ? { path, directory: stat.isDirectory() } : 'unknown'
    if (!stat.isDirectory())
      return 'unknown'
  }
  return 'unknown'
}

export function scanDirectory(root: string, input: string) {
  const result = probe(root, resolve(root, input))
  if (result === 'outside')
    throw new Error('项目目录必须位于本地服务配置的工作区内。请使用相对于 --root 的路径。')
  if (result === 'missing')
    throw new Error('扫描目录不存在。请核对工作区根目录和项目相对路径。')
  if (result === 'unknown')
    throw new Error('扫描目录包含受限位置或无效的符号链接。')
  if (!result.directory)
    throw new Error('请选择一个存在的目录。')
  return existingDirectory(result.path)
}

function check(root: string, path: string): Probe {
  try {
    return probe(root, path)
  }
  catch {
    return 'unknown'
  }
}

function packageHasWorkspaces(file: Probe) {
  if (typeof file === 'string' || file.directory)
    return false
  // Read only a small, static manifest. Do not load project scripts or plugins.
  try {
    const size = lstatSync(file.path).size
    if (!size || size > 256 * 1024)
      return false
    const buffer = Buffer.alloc(size)
    const descriptor = openSync(file.path, constants.O_RDONLY | constants.O_NOFOLLOW)
    try {
      if (readSync(descriptor, buffer, 0, size, 0) !== size)
        return false
    }
    finally {
      closeSync(descriptor)
    }
    const workspaces: unknown = JSON.parse(buffer.toString('utf8'))?.workspaces
    const patterns = workspaces && typeof workspaces === 'object' && 'packages' in workspaces ? workspaces.packages : workspaces
    return Array.isArray(patterns) && patterns.some(item => typeof item === 'string' && item.trim())
  }
  catch {
    return false
  }
}

const configurationNames = ['tsconfig.app.json', 'tsconfig.json', 'tsconfig.lib.json', 'tsconfig.base.json', 'jsconfig.json']

// Only check named files on the path to the authorized root. Child packages,
// aliases and inherited compiler options are resolved by the scan itself.
export function scanEnvironment(root: string, project: string): Pick<ScanPreflight, 'vue' | 'typescript' | 'workspace' | 'configurations'> {
  const local = (path: string) => relative(root, path).split(sep).join('/')
  const dependencies: Pick<ScanPreflight, 'vue' | 'typescript'> = { vue: 'missing', typescript: 'missing' }
  let workspace: ScanPreflight['workspace'] = null
  const configurations: string[] = []
  for (let folder = project; inside(root, folder); folder = dirname(folder)) {
    for (const name of ['vue', 'typescript'] as const) {
      if (dependencies[name] === 'found')
        continue
      const state = check(root, join(folder, 'node_modules', name, 'package.json'))
      if (typeof state !== 'string')
        dependencies[name] = state.directory ? 'unknown' : 'found'
      else if (state !== 'missing')
        dependencies[name] = state
    }
    if (!workspace || workspace.kind === 'packages') {
      const pnpm = join(folder, 'pnpm-workspace.yaml')
      const manifest = join(folder, 'package.json')
      const marker = check(root, pnpm)
      if (typeof marker !== 'string' && !marker.directory) {
        workspace = { kind: 'pnpm', path: local(pnpm) }
      }
      else if (packageHasWorkspaces(check(root, manifest))) {
        workspace = { kind: 'workspaces', path: local(manifest) }
      }
      else if (!workspace) {
        const packages = join(folder, 'packages')
        const state = check(root, packages)
        if (typeof state !== 'string' && state.directory)
          workspace = { kind: 'packages', path: local(packages) }
      }
    }
    if (!configurations.length) {
      for (const name of configurationNames) {
        const file = join(folder, name)
        const state = check(root, file)
        if (typeof state !== 'string' && !state.directory)
          configurations.push(local(file))
      }
    }
    if (folder === root)
      break
  }
  return { ...dependencies, workspace, configurations }
}
