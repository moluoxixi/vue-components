import type { WorkspaceRecords } from '@moluoxixi/config-form-model'
import type { ProjectTemplateCatalogEntry, ProjectTemplateSeed, TemplateCatalogProvider } from '../types'
import { listAllWorkspaceRecords } from '@moluoxixi/config-form-model'
import { parseProjectTemplateSeed, pickProjectTemplateSeed } from '../services/catalog'
import { copyTemplate } from '../services/library'
import { parseTemplateArchive } from '../services/transfer'

export function createUserTemplateStore(records: () => Promise<WorkspaceRecords>) {
  async function list(): Promise<unknown[]> {
    return (await listAllWorkspaceRecords(await records(), 'templates')).map(entry => entry.value)
  }

  async function put(template: ProjectTemplateSeed): Promise<ProjectTemplateCatalogEntry> {
    if (!template.manifest.id.startsWith('custom-'))
      throw new TypeError('Built-in templates are read-only. Create a copy to customize them.')
    const parsed = parseProjectTemplateSeed(pickProjectTemplateSeed(template), 'personal')
    if ('code' in parsed)
      throw new TypeError(parsed.message)
    await (await records()).write('templates', [{ key: parsed.manifest.id, value: parsed }])
    return { ...parsed, providerId: 'personal' }
  }

  async function remove(id: string): Promise<void> {
    if (!id.startsWith('custom-'))
      throw new TypeError('Built-in templates are read-only.')
    await (await records()).write('templates', [{ key: id, value: null }])
  }

  async function importArchive(input: unknown): Promise<ProjectTemplateCatalogEntry[]> {
    // A single batch prevents a partial template import on a failed write.
    const entries = parseTemplateArchive(input).map(entry => copyTemplate(entry, entry.manifest.displayName))
    await (await records()).write('templates', entries.map(entry => ({ key: entry.manifest.id, value: pickProjectTemplateSeed(entry) })))
    return entries
  }

  const provider: TemplateCatalogProvider = { id: 'personal', list }
  return { importArchive, list, provider, put, remove }
}
