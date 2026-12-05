import type { ChatWorkspaceLayout } from '@moluoxixi/ai-chat'
import type { InjectionKey } from 'vue'
import type { AssistantContext, DeliveryChoice, DeliveryPreferences, GeneratedExample, ProjectList, ProjectOverview, ScanJob } from '../../shared'
import { computed, inject, onScopeDispose, ref, shallowRef, watch } from 'vue'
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
  const activeScan = computed(() => overview.value.value?.registration.id === project.value ? overview.value.value?.history[0] : undefined)
  const indexed = computed(() => overview.value.value?.registration.id === project.value && Boolean(overview.value.value?.info))
  let timer: ReturnType<typeof setTimeout> | undefined
  watch([activeScan, () => overview.loading.value], ([job, loading], prior) => {
    clearTimeout(timer)
    if (job?.status === 'running' && !loading)
      timer = setTimeout(overview.refresh, 700)
    if (job && job.id === prior?.[0]?.id && job.status === 'done' && prior[0].status === 'running') {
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
  onScopeDispose(() => clearTimeout(timer))
  async function scan(force: boolean) {
    const current = project.value
    if (scanPending.value || activeScan.value?.status === 'running')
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
    const current = overview.value.value
    if (current?.registration.id === currentProject && project.value === currentProject) {
      overview.value.value = { ...current, delivery: { ...saved, connected: current.delivery.connected } }
      if (overview.loading.value)
        overview.refresh()
    }
  }
  return { project, prefix, projects, overview, activeScan, indexed, revision, scanPending, scanError, scan, update, query, assistant, assistantLayout, assistantPrompt, context, assetSeed, openAssistant, generateExample, setDelivery }
}
export const WorkbenchKey: InjectionKey<ReturnType<typeof createWorkbench>> = Symbol('component-intelligence')
export function useWorkbench() {
  const state = inject(WorkbenchKey)
  if (!state)
    throw new Error('Workbench context is missing.')
  return state
}
