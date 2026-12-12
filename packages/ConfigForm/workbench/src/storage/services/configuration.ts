import type { StorageAdapter, StorageConfiguration } from '../types'
import { WorkspaceStorageError } from '@moluoxixi/config-form-model'
import { DatabaseStorageAdapter, LocalStorageAdapter } from '../adapters'

const key = 'config-form.workbench.storage'
const identityKey = (endpoint: string) => `config-form.workbench.identity:${endpoint}`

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
  const value = window.localStorage.getItem(key)
  const saved = value ? JSON.parse(value) as StorageConfiguration : undefined
  if (saved && saved.mode !== 'local' && saved.mode !== 'database')
    throw new WorkspaceStorageError('STORAGE_INVALID', 'Invalid workspace storage selection.')
  const endpoint = saved?.endpoint ? validateWorkspaceEndpoint(saved.endpoint) : configuredServiceOrigin()
  const mode = saved?.mode ?? (endpoint ? 'database' : 'local')
  if (mode === 'local' || !endpoint)
    return { mode, endpoint }
  const workspaceId = saved?.workspaceId ?? window.localStorage.getItem(identityKey(endpoint)) ?? undefined
  return { mode, endpoint, workspaceId }
}

// Remember automatic connections without making a URL parameter the user's permanent storage selection.
export function rememberWorkspaceIdentity(endpoint: string, workspaceId: string): void {
  window.localStorage.setItem(identityKey(endpoint), workspaceId)
}

export function saveStorageConfiguration(config: StorageConfiguration): void {
  window.localStorage.setItem(key, JSON.stringify(config))
  const url = new URL(window.location.href)
  if (url.searchParams.has('workspace')) {
    if (config.endpoint?.startsWith('http://'))
      url.searchParams.set('workspace', config.endpoint)
    else
      url.searchParams.delete('workspace')
    // A browser can restrict History API writes. The saved selection already takes precedence.
    try {
      window.history.replaceState(window.history.state, '', url)
    }
    catch { /* Keep the persisted selection even if the address bar cannot be updated. */ }
  }
}

export function openStorage(config: StorageConfiguration): Promise<StorageAdapter> {
  if (config.mode === 'local')
    return LocalStorageAdapter.open()
  if (!config.endpoint)
    return Promise.reject(new WorkspaceStorageError('STORAGE_INVALID', 'A database service address is required.'))
  return DatabaseStorageAdapter.open(validateWorkspaceEndpoint(config.endpoint)).then((adapter) => {
    if (config.workspaceId && adapter.workspaceId !== config.workspaceId) {
      adapter.close()
      throw new WorkspaceStorageError('STORAGE_CONFLICT', 'The workspace at this address has changed. Confirm its identity before reconnecting.')
    }
    return adapter
  })
}
