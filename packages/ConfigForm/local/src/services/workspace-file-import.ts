import type { ProjectRepository } from '@moluoxixi/config-form-model'
import type { RepositoryMethod } from '@moluoxixi/config-form-studio/client'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { WorkspaceStorageError } from '@moluoxixi/config-form-model'
import { mapRepositoryArguments } from '@moluoxixi/config-form-studio/client'

const mutations = new Set<RepositoryMethod>(['create', 'commit', 'delete', 'setVersionLabel', 'pruneVersions'])

async function readIfPresent(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8')
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      throw error
  }
}

export async function replayWorkspaceFile(
  directory: string,
  repository: ProjectRepository,
  useTimestamp: (value: string) => void,
): Promise<void> {
  const lock = await readIfPresent(join(directory, 'writer.lock'))
  if (lock !== undefined) {
    const owner = JSON.parse(lock) as { pid?: number }
    if (!Number.isSafeInteger(owner.pid) || owner.pid! <= 0)
      throw new WorkspaceStorageError('STORAGE_CORRUPT', 'The existing workspace writer lock is invalid.')
    try {
      process.kill(owner.pid!, 0)
      throw new WorkspaceStorageError('STORAGE_CONFLICT', 'Close the file workspace service before moving its data into SQLite.')
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH')
        throw error
    }
  }
  const source = await readIfPresent(join(directory, 'workspace.json'))
  if (source === undefined)
    return
  function corrupt(): never {
    throw new WorkspaceStorageError('STORAGE_CORRUPT', 'The existing workspace journal could not be imported. The source file was kept.')
  }
  let journal
  try {
    journal = JSON.parse(source) as { version?: number, entries?: { method: RepositoryMethod, args: unknown[], timestamp: string }[] }
  }
  catch {
    corrupt()
  }
  if (journal?.version !== 1 || !Array.isArray(journal.entries))
    corrupt()
  for (const entry of journal.entries) {
    if (!entry || !mutations.has(entry.method) || !Array.isArray(entry.args) || !Number.isFinite(Date.parse(entry.timestamp)))
      corrupt()
    useTimestamp(entry.timestamp)
    const perform = repository[entry.method] as (...args: unknown[]) => Promise<unknown>
    await perform.apply(repository, mapRepositoryArguments(entry.method, entry.args, 'decode'))
  }
}
