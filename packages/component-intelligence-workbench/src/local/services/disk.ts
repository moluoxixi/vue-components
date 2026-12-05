import { createHash, randomUUID } from 'node:crypto'
import { closeSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import process from 'node:process'

export const sha256 = (content: string | Uint8Array) => createHash('sha256').update(content).digest('hex')
export const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error)
export const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT'
export function inside(root: string, target: string) {
  const path = relative(root, target)
  return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path)
}

export function guardedPath(root: string, path: string, directories = true) {
  const target = resolve(root, path)
  if (!inside(root, target))
    throw new Error('路径超出本地服务配置的目录。')
  let cursor = root
  for (const part of relative(root, target).split(sep).filter(Boolean)) {
    cursor = resolve(cursor, part)
    try {
      const stat = lstatSync(cursor)
      if (stat.isSymbolicLink() || (cursor !== target && !stat.isDirectory()) || (cursor === target && directories && !stat.isDirectory()))
        throw new Error('路径包含符号链接或目录冲突。')
    }
    catch (error) {
      if (!isMissing(error))
        throw error
    }
  }
  return target
}

export function existingDirectory(path: string) {
  const real = realpathSync(path)
  if (!lstatSync(real).isDirectory())
    throw new Error('请选择一个存在的目录。')
  return real
}

export function lockFile(file: string, busyMessage: string) {
  function acquire() {
    writeFileSync(file, String(process.pid), { flag: 'wx', mode: 0o600 })
  }
  try {
    acquire()
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST')
      throw error
    const pid = Number(readFileSync(file, 'utf8'))
    if (!Number.isSafeInteger(pid) || pid <= 0)
      throw new Error(`本地运行锁无法验证。${file}`)
    try {
      process.kill(pid, 0)
      throw new Error(busyMessage)
    }
    catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== 'ESRCH')
        throw cause
    }
    rmSync(file)
    acquire()
  }
  return () => rmSync(file, { force: true })
}

export function atomicFile(path: string, data: string | Uint8Array, createOnly = false) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const tmp = `${path}.${randomUUID()}.tmp`
  const file = openSync(tmp, 'wx', 0o600)
  try {
    try {
      writeFileSync(file, data)
      fsyncSync(file)
    }
    finally {
      closeSync(file)
    }
    if (createOnly)
      linkSync(tmp, path)
    else
      renameSync(tmp, path)
  }
  finally {
    rmSync(tmp, { force: true })
  }
}
