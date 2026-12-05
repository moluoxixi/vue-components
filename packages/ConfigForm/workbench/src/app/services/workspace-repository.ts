import type { ProjectRepository } from '@moluoxixi/config-form-model'
import type { HttpProjectRepository } from '@moluoxixi/config-form-studio/client'
import { configuredServiceOrigin, getStorageConfiguration } from '../../storage'

export function isHttpWorkbenchRepository(repository: ProjectRepository): repository is HttpProjectRepository {
  return 'subscribeChanges' in repository && 'workspaceId' in repository
}

export async function discoverWorkspaceUrl(location: Pick<Location, 'href' | 'origin'> = window.location, metadata = document.querySelector<HTMLMetaElement>('meta[name="config-form-workspace"]')?.content): Promise<string | undefined> {
  return location === window.location ? getStorageConfiguration().endpoint : configuredServiceOrigin(location, metadata)
}
