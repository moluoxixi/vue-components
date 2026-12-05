import type { WorkspaceBucket, WorkspaceRecord } from '@moluoxixi/config-form-model'
import type { StorageAdapter } from '../types'
import { assertWorkspaceRecordValue } from '@moluoxixi/config-form-model'
import { IndexDBStorage } from '@moluoxixi/indexed-db'
import { createIndexedDBProjectRecoveryDraftStore } from '../../project/persistence'
import { DatabaseStorageAdapter } from '../adapters'

const chatPrefix = 'config-form.ai-chat:'
const modelPrefix = 'config-form.ai-chat.model:'
const preferenceKeys = new Set([
  'moluoxixi.config-form.workbench.locale',
  'moluoxixi.config-form.workbench.appearance',
  'config-form.studio.material-preferences.v1',
  'configform.workbench.recent-projects.v1',
])
const preferencePrefixes = ['config-form.workbench.browse.', 'config-form.workbench.columns.', modelPrefix]

/** Adopt data written by the workbench before storage selection was available. */
export async function adoptCurrentBrowserData(adapter: StorageAdapter): Promise<void> {
  const remote = adapter instanceof DatabaseStorageAdapter ? adapter.projects : undefined
  const marker = `config-form.workbench.adopted:${remote?.workspaceId ?? 'indexeddb'}`
  const browser = window.localStorage
  if (browser.getItem(marker) === '1')
    return

  async function addMissing(bucket: WorkspaceBucket, entries: WorkspaceRecord[]): Promise<void> {
    const pending: WorkspaceRecord[] = []
    for (const entry of entries) {
      assertWorkspaceRecordValue(bucket, entry.key, entry.value)
      if (await adapter.records.get(bucket, entry.key) === null)
        pending.push(entry)
    }
    if (pending.length)
      await adapter.records.write(bucket, pending)
  }

  const candidates = Object.keys(browser)
  const preferences = candidates
    .filter(key => preferenceKeys.has(key) || preferencePrefixes.some(prefix => key.startsWith(prefix)))
    .flatMap<WorkspaceRecord>((key) => {
      const source = browser.getItem(key)
      if (source === null)
        return []
      if (key.startsWith(modelPrefix)) {
        const model = JSON.parse(source) as { profile?: string, model?: string, reasoning?: string } | null
        if (!model || typeof model.profile !== 'string' || typeof model.model !== 'string')
          return []
        return [{ key, value: { profile: model.profile, model: model.model, ...(typeof model.reasoning === 'string' ? { reasoning: model.reasoning } : {}) } }]
      }
      return [{ key, value: source }]
    })
  await addMissing('preferences', preferences)

  const history = candidates.filter(key => key.startsWith(chatPrefix))
  if (history.length) {
    const projectIds = new Set((await adapter.projects.list()).map(project => project.id))
    await addMissing('conversations', history.flatMap((key) => {
      const projectId = key.slice(chatPrefix.length)
      const value = projectIds.has(projectId) ? browser.getItem(key) : null
      return value === null ? [] : [{ key: projectId, value: JSON.parse(value) }]
    }))
  }

  const databases = typeof indexedDB.databases === 'function' ? await indexedDB.databases() : []
  const templateDb = 'moluoxixi-config-form-template-library'
  if (databases.some(database => database.name === templateDb)) {
    const templates = new IndexDBStorage({ dbName: templateDb, storeName: 'templates' })
    try {
      const keys = await templates.keys()
      const entries = await templates.getItems(keys)
      await addMissing('templates', keys.flatMap(key => entries[key] == null ? [] : [{ key, value: entries[key] }]))
    }
    finally {
      templates.close()
    }
  }

  const draftsDb = remote ? `config-form-drafts:${encodeURIComponent(remote.workspaceId)}` : undefined
  if (draftsDb && databases.some(database => database.name === draftsDb)) {
    const source = createIndexedDBProjectRecoveryDraftStore({ dbName: draftsDb })
    const target = adapter.drafts()
    try {
      for (const { draftId } of await source.list()) {
        const draft = await source.get(draftId)
        if (draft && !await target.get(draftId))
          await target.put(draft)
      }
    }
    finally {
      source.close()
      target.close()
    }
  }
  browser.setItem(marker, '1')
}
