import type { ProjectRepository, ReadonlyProjectDocument } from '@moluoxixi/config-form-model'
import type { InjectionKey, ShallowRef } from 'vue'
import { computed, onScopeDispose, provide, shallowRef, watch } from 'vue'

export const runtimeResourceUrlsKey: InjectionKey<ShallowRef<Readonly<Record<string, string>>>> = Symbol('runtime-resource-urls')

export function provideRuntimeResourceUrls(
  documents: () => readonly ReadonlyProjectDocument[],
  readEmbedded: ProjectRepository['readEmbedded'],
  reportError: (error: unknown) => void,
): void {
  const urls = shallowRef<Readonly<Record<string, string>>>({})
  provide(runtimeResourceUrlsKey, urls)
  const dependencies = computed<{ projectId: string, resources: ReadonlyProjectDocument['resources'][string][] } | undefined>((previous) => {
    const [project, ...comparisons] = documents()
    if (!project)
      return undefined
    const surfaces = [project, ...comparisons].flatMap(item => Object.values(item.surfacesById))
    const ids = new Set(surfaces.flatMap(surface => Object.values(surface.graph.nodesById)
      .flatMap(node => Object.values(node.resourceBindings ?? {}).map(binding => binding.resourceId))))
    const resources = [...ids].sort().flatMap(id => project.resources[id] ? [project.resources[id]!] : [])
    if (previous?.projectId === project.id && previous.resources.length === resources.length
      && resources.every((resource, index) => resource === previous.resources[index])) {
      return previous
    }
    return { projectId: project.id, resources }
  })
  let objectUrls: string[] = []
  function releaseUrls(): void {
    objectUrls.forEach(url => URL.revokeObjectURL(url))
    objectUrls = []
  }
  onScopeDispose(releaseUrls)
  watch(dependencies, async (current, previous, onCleanup) => {
    let active = true
    onCleanup(() => {
      active = false
    })
    if (current?.projectId !== previous?.projectId) {
      urls.value = {}
      releaseUrls()
    }
    if (!current)
      return
    const entries = await Promise.all(current.resources.map(async (resource) => {
      try {
        const value = resource.kind === 'url'
          ? resource.url
          : await readEmbedded({ projectId: current.projectId, resourceId: resource.id, contentHash: resource.contentHash })
        return { resource, value }
      }
      catch (error) {
        if (active)
          reportError(error)
        return { resource, value: undefined }
      }
    }))
    if (!active)
      return
    releaseUrls()
    urls.value = Object.fromEntries(entries.flatMap(({ resource, value }) => {
      if (value === undefined)
        return []
      if (typeof value === 'string')
        return [[resource.id, value]]
      const url = URL.createObjectURL(new Blob([Uint8Array.from(value)], { type: resource.mediaType }))
      objectUrls.push(url)
      return [[resource.id, url]]
    }))
  }, { immediate: true })
}
