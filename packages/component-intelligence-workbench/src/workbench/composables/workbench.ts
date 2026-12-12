import type { ChatWorkspaceLayout } from '@moluoxixi/ai-chat'
import type { InjectionKey } from 'vue'
import type { AssistantContext, DeliveryChoice, DeliveryPreferences, GeneratedExample, ProjectList, ProjectOverview, ScanJob } from '../../shared'
import { computed, inject, ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { errorMessage, post, request } from '../services/api'
import { useResource } from './resource'

export function createWorkbench() {
  const route = useRoute()
  const project = computed(() => String(route.params.project ?? ''))
  const prefix = computed(() => `/projects/${encodeURIComponent(project.value)}`)
  const projects = useResource(signal => request<ProjectList>('/projects', { signal }))
  const overview = useResource(signal => project.value ? request<ProjectOverview>(`${prefix.value}/overview`, { signal }) : undefined)
  const revision = ref(0)
  const scanPending = ref(false)
  const scanError = ref('')
  const assistant = ref(false)
  const assistantLayout = ref<ChatWorkspaceLayout>('bottom')
  const assistantPrompt = shallowRef<{ prompt: string }>()
  const context = shallowRef<AssistantContext>({})
  const assetSeed = shallowRef<{ project: string, generated: GeneratedExample, target?: AssistantContext['asset'] }>()
  const currentOverview = computed(() => overview.value.value?.registration.id === project.value ? overview.value.value : undefined)
  const activeScan = computed(() => currentOverview.value?.history[0])
  const scanBusy = computed(() => activeScan.value?.status === 'queued' || activeScan.value?.status === 'running')
  const indexed = computed(() => Boolean(currentOverview.value?.info))
  watch([scanBusy, overview.loading], ([busy, loading], _, cleanup) => {
    if (busy && !loading) {
      const timer = setTimeout(overview.refresh, 700)
      cleanup(() => clearTimeout(timer))
    }
  })
  // A fast scan can finish before the first poll observes a running job.
  watch(currentOverview, (next, previous) => {
    if (next?.info && previous?.registration.id === next.registration.id && next.info.extraction.fingerprint !== previous.info?.extraction.fingerprint) {
      revision.value++
      projects.refresh()
    }
  })
  watch(project, () => {
    scanError.value = ''
    assistant.value = false
    assistantLayout.value = 'bottom'
    assistantPrompt.value = undefined
    context.value = {}
    assetSeed.value = undefined
  })
  async function scan(force: boolean) {
    const current = project.value
    if (scanPending.value || scanBusy.value)
      return
    scanError.value = ''
    scanPending.value = true
    try {
      await post<ScanJob>(`${prefix.value}/scan`, { force })
      if (current === project.value)
        overview.refresh()
    }
    catch (error) {
      scanError.value = errorMessage(error)
    }
    finally {
      scanPending.value = false
    }
  }
  function update() {
    revision.value++
    projects.refresh()
    overview.refresh()
  }
  async function query<T>(path: string, signal?: AbortSignal) {
    return request<T>(`${prefix.value}/${path}`, { signal })
  }
  function openAssistant(next = context.value, prompt = '') {
    context.value = next
    assistantPrompt.value = { prompt }
    assistantLayout.value = 'bottom'
    assistant.value = true
  }
  function generateExample(next: AssistantContext = {}) {
    const target = next.component ? next.label ?? '当前组件' : '当前项目的组件'
    openAssistant(next, `请用 ${target} 生成一个最小的 Vue 使用示例，使用真实组件 API 并做静态检查。`)
  }
  async function setDelivery(choice: DeliveryChoice) {
    const currentProject = project.value
    const saved = await post<DeliveryPreferences>(`${prefix.value}/delivery`, choice)
    const current = currentOverview.value
    if (current && project.value === currentProject) {
      overview.value.value = { ...current, delivery: { ...saved, connected: current.delivery.connected } }
      if (overview.loading.value)
        overview.refresh()
    }
  }
  return {
    project,
    prefix,
    projects,
    overview: { ...overview, value: currentOverview },
    activeScan,
    scanBusy,
    indexed,
    revision,
    scanPending,
    scanError,
    scan,
    update,
    query,
    assistant,
    assistantLayout,
    assistantPrompt,
    context,
    assetSeed,
    openAssistant,
    generateExample,
    setDelivery,
  }
}
export const WorkbenchKey: InjectionKey<ReturnType<typeof createWorkbench>> = Symbol('component-intelligence')
export function useWorkbench() {
  const state = inject(WorkbenchKey)
  if (!state)
    throw new Error('Workbench context is missing.')
  return state
}
