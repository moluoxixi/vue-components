import type { StorageAdapter, StorageConfiguration } from '../types'
import { listAllWorkspaceRecords, WorkspaceStorageError } from '@moluoxixi/config-form-model'
import { shallowReactive, shallowRef } from 'vue'
import { adoptCurrentBrowserData } from './adopt-browser-data'
import { getStorageConfiguration, openStorage, rememberWorkspaceIdentity } from './configuration'

export function createWorkspaceAccess() {
  const adapter = shallowRef<StorageAdapter>()
  const configuration = shallowRef<StorageConfiguration>({ mode: 'local' })
  const settingsOpen = shallowRef(false)
  const preferenceError = shallowRef<unknown>()
  const preferences = shallowReactive(new Map<string, unknown>())
  const flushers = new Set<() => Promise<void>>()
  let preferenceWrites: Promise<void> = Promise.resolve()
  const writeErrors = new Map<string, unknown>()
  let initializing: Promise<StorageAdapter> | undefined

  async function initialize(): Promise<StorageAdapter> {
    const selected = getStorageConfiguration()
    configuration.value = selected
    const storage = await openStorage(selected)
    try {
      // A confirmed database connection must not import another workspace's browser data.
      if (!selected.workspaceId)
        await adoptCurrentBrowserData(storage)
      const rows = await listAllWorkspaceRecords(storage.records, 'preferences')
      if (storage.mode === 'database' && storage.endpoint && storage.workspaceId && !selected.workspaceId) {
        rememberWorkspaceIdentity(storage.endpoint, storage.workspaceId)
        configuration.value = { ...selected, workspaceId: storage.workspaceId }
      }
      preferences.clear()
      rows.forEach(row => preferences.set(row.key, row.value))
      adapter.value = storage
      return storage
    }
    catch (error) {
      storage.close()
      throw error
    }
  }

  function ensureStorage(): Promise<StorageAdapter> {
    if (adapter.value)
      return Promise.resolve(adapter.value)
    return initializing ??= initialize().catch((error) => {
      initializing = undefined
      throw error
    })
  }

  function getItem(key: string): string | null {
    const value = preferences.get(key)
    return value === undefined ? null : typeof value === 'string' ? value : JSON.stringify(value)
  }

  function setPreference(key: string, value: unknown): Promise<void> {
    const storage = adapter.value
    if (!storage)
      return Promise.reject(new WorkspaceStorageError('STORAGE_UNAVAILABLE', 'Workspace preferences are unavailable until storage is connected.'))
    const snapshot = structuredClone(value)
    if (!writeErrors.has(key) && JSON.stringify(preferences.get(key)) === JSON.stringify(snapshot))
      return preferenceWrites
    preferences.set(key, snapshot)
    const written = preferenceWrites.then(async () => {
      await storage.records.write('preferences', [{ key, value: snapshot }])
      writeErrors.delete(key)
    })
    preferenceWrites = written.catch((error) => {
      writeErrors.set(key, error)
    })
    return written
  }

  async function flush(): Promise<void> {
    for (const save of flushers)
      await save()
    await preferenceWrites
    if (writeErrors.size)
      throw writeErrors.values().next().value
  }

  return {
    adapter,
    configuration,
    settingsOpen,
    preferenceError,
    ensureStorage,
    getItem,
    setPreference,
    flush,
    reportPreferenceError(error: unknown) { preferenceError.value = error },
    registerFlusher(save: () => Promise<void>) {
      flushers.add(save)
      return () => flushers.delete(save)
    },
  }
}
