import type { StorageAdapter, StorageConfiguration } from '../types'
import { WorkspaceStorageError } from '@moluoxixi/config-form-model'
import { DatabaseStorageAdapter, LocalStorageAdapter } from '../adapters'

const key = 'config-form.workbench.storage'

export function validateWorkspaceEndpoint(input: string): string {
  let url
  try {
    url = new URL(input)
  }
  catch {
    throw new WorkspaceStorageError('STORAGE_INVALID', 'Enter a complete workspace service address.')
  }
  const loopback = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)
  if ((!loopback && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash || url.pathname !== '/')
    throw new WorkspaceStorageError('STORAGE_INVALID', 'Use an HTTPS service origin or an HTTP address on localhost.')
  return url.origin
}

export function configuredServiceOrigin(location: Pick<Location, 'href' | 'origin'> = window.location, metadata = document.querySelector<HTMLMetaElement>('meta[name="config-form-workspace"]')?.content): string | undefined {
  const explicit = new URL(location.href).searchParams.get('workspace')
  if (explicit) {
    const url = new URL(explicit)
    if (url.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname)
      || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
      throw new TypeError('Workspace connection must be a local HTTP service origin.')
    }
    return url.origin
  }
  if (!metadata)
    return undefined
  if (metadata !== location.origin)
    throw new WorkspaceStorageError('STORAGE_INVALID', 'Workspace configuration must match this designer origin.')
  return validateWorkspaceEndpoint(metadata)
}

export function getStorageConfiguration(): StorageConfiguration {
  const endpoint = configuredServiceOrigin()
  const value = window.localStorage.getItem(key)
  if (value) {
    const saved = JSON.parse(value) as StorageConfiguration
    if (saved.mode !== 'local' && saved.mode !== 'database')
      throw new WorkspaceStorageError('STORAGE_INVALID', 'Invalid workspace storage selection.')
    return { mode: saved.mode, endpoint: saved.endpoint ? validateWorkspaceEndpoint(saved.endpoint) : endpoint }
  }
  return { mode: endpoint ? 'database' : 'local', endpoint }
}

export function saveStorageConfiguration(config: StorageConfiguration): void {
  window.localStorage.setItem(key, JSON.stringify(config))
}

export function openStorage(config: StorageConfiguration): Promise<StorageAdapter> {
  if (config.mode === 'local')
    return LocalStorageAdapter.open()
  if (!config.endpoint)
    return Promise.reject(new WorkspaceStorageError('STORAGE_INVALID', 'A database service address is required.'))
  return DatabaseStorageAdapter.open(validateWorkspaceEndpoint(config.endpoint))
}
