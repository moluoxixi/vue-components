<script setup lang="ts">
import type { ChatTurn } from '@moluoxixi/ai-chat'
import type { StudioPresetId } from '@moluoxixi/config-form-studio'
import type { AssistantChatEvent, AssistantStatus, LivePreviewSession, WorkspaceChange } from '@moluoxixi/config-form-studio/client'
import type { RevisionPreviewCapture } from '../../../types/revision-preview'
import { ArrowLeft, Check, Link2, MessageSquare, Monitor, Settings2, Smartphone, Undo2, X } from '@lucide/vue'
import { ChatComposer, ChatThread, readChatEvents } from '@moluoxixi/ai-chat'
import { WORKSPACE_API_PATH, workspaceRequest, workspaceRequestHeaders } from '@moluoxixi/config-form-studio/client'
import { ElMessageBox } from 'element-plus'
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import WorkbenchCommandHint from '../../../../components/WorkbenchCommandHint/index.vue'
import { createWorkbenchPreviewSession } from '../../../../session'
import { useWorkspaceStorage } from '../../../../storage'
import { ModelSetupDialog, PreviewRuntimeHostFrame } from '../../../components'
import { useWorkbenchController, useWorkbenchUiStore } from '../../../composables'
import { pageDesignPath } from '../../../navigation'
import { discoverWorkspaceUrl, isHttpWorkbenchRepository, loadPreviewResourceUrls, prepareRevisionPreview } from '../../../services'
import ManagementShell from '../ManagementShell.vue'
import { WorkspaceConnection } from './components'
import '@moluoxixi/ai-chat/style.css'

const route = useRoute()
const router = useRouter()
const ui = useWorkbenchUiStore()
const locale = useWorkbenchController().workbenchLocale
const storage = useWorkspaceStorage()
const preview = createWorkbenchPreviewSession()
const capture = shallowRef<RevisionPreviewCapture>()
const state = shallowRef<LivePreviewSession>()
const status = ref<AssistantStatus>({ configured: false })
const showModelSetup = ref(false)
const projectId = computed(() => route.params.sessionId === 'new' && typeof route.query.projectId === 'string' ? route.query.projectId : undefined)
const workspace = ref<string>()
const connected = ref(false)
const loading = ref(true)
const pending = ref(false)
const sending = ref(false)
const text = ref('')
const error = ref('')
const mobileTab = ref<'chat' | 'preview'>('chat')
const compactScreen = window.matchMedia('(max-width: 48rem)')
const breakpoint = ref<'desktop' | 'mobile'>(compactScreen.matches ? 'mobile' : 'desktop')
function syncPreviewDevice(event: MediaQueryListEvent): void {
  breakpoint.value = event.matches ? 'mobile' : 'desktop'
}
compactScreen.addEventListener('change', syncPreviewDevice)
onBeforeUnmount(() => compactScreen.removeEventListener('change', syncPreviewDevice))
const preset = ref<StudioPresetId>('studio')
const turns = computed(() => {
  const result: ChatTurn[] = []
  for (const message of state.value?.messages ?? []) {
    if (message.role === 'user') {
      result.push({ id: message.id, prompt: message.text, state: 'done' })
    }
    else {
      const recent = result.at(-1)
      if (recent && !recent.reply) {
        recent.reply = message.text
        recent.state = sending.value && message === state.value?.messages.at(-1) ? 'working' : 'done'
      }
      else {
        result.push({ id: message.id, prompt: '', reply: message.text, state: 'done' })
      }
    }
  }
  return result
})
const turnStatus = (turn: ChatTurn) => turn.state === 'working' ? '正在生成…' : ''
let unsubscribe: (() => void) | undefined
let chatAbort: AbortController | undefined
let disposed = false
let ending = false
let creating = false
let loadRequest = 0
let resourceUrls: Record<string, string> = {}
let resourceSignature = ''
let loadedCapture = ''
const busy = computed(() => pending.value || sending.value || Boolean(state.value?.busy))
const blocked = computed(() => loading.value ? '正在连接工作区，连接成功后即可操作。' : !connected.value ? '工作区连接已断开，恢复连接后即可操作。' : busy.value ? '正在生成或保存，完成后即可操作。' : (projectId.value || route.params.sessionId !== 'new') && !state.value ? '请打开可用的项目或预览会话后再操作。' : undefined)
const sendReason = computed(() => blocked.value || (!status.value.configured ? '本地服务尚未配置 AI。配置服务商、模型和密钥并重启后即可对话。' : !text.value.trim() ? '输入你的表单需求后即可发送。' : undefined))
const saveReason = computed(() => blocked.value || (!state.value?.dirty ? '当前没有待保存的修改。' : undefined))
const undoReason = computed(() => blocked.value || (!state.value?.canUndo ? '生成第一批修改后即可撤销。' : undefined))

function request<T>(path: string, input: unknown): Promise<T> {
  return workspaceRequest<T>(`${workspace.value}${WORKSPACE_API_PATH}${path}`, input, fetch, storage.adapter.value?.workspaceId)
}
async function accept(next: LivePreviewSession): Promise<void> {
  if (disposed || ending || next.id !== String(route.params.sessionId))
    return
  if (state.value?.id === next.id && next.revision < state.value.revision)
    return
  state.value = next
  const captureId = `${next.id}:${next.document.id}:${next.savedRevision}:${next.revision}`
  if (loadedCapture === captureId)
    return
  const resources = Object.values(next.document.resources).filter(resource => resource.kind === 'embedded')
  const signature = JSON.stringify([next.document.id, resources])
  let urls = resourceUrls
  if (next.savedRevision !== undefined && resourceSignature !== signature) {
    const { projects } = await storage.ensureStorage()
    urls = await loadPreviewResourceUrls(next.document.id, resources, request => projects.readEmbedded(request))
  }
  if (disposed || next !== state.value)
    return
  resourceUrls = urls
  resourceSignature = signature
  const nextCapture = prepareRevisionPreview({ document: next.document, repositoryRevision: next.revision, surfaceId: next.surfaceId, resourceUrls })
  capture.value = { ...nextCapture, sessionId: `live:${captureId}`, revision: `live:${captureId}` }
  preview.accept(capture.value)
  loadedCapture = captureId
}
async function refresh(): Promise<void> {
  const id = String(route.params.sessionId)
  if (!workspace.value || ending || disposed || creating)
    return
  const requestId = ++loadRequest
  try {
    if (id === 'new') {
      // Browsing a saved project should not consume one of the server's live sessions.
      const key = projectId.value
      if (!key)
        return
      const storageAdapter = await storage.ensureStorage()
      if (storageAdapter.mode !== 'database')
        throw new Error('请在数据库工作区打开要修改的项目。')
      const project = await storageAdapter.projects.get(key)
      if (requestId !== loadRequest)
        return
      if (!project)
        throw new Error('未找到项目，请返回项目中心重新打开。')
      await accept({
        id,
        document: project.document,
        surfaceId: project.document.homeSurfaceId,
        revision: 0,
        savedRevision: project.repositoryRevision,
        busy: false,
        dirty: false,
        canUndo: false,
        messages: [],
      })
      return
    }
    const next = await request<LivePreviewSession>('/preview-session/read', { sessionId: id })
    if (requestId === loadRequest)
      await accept(next)
  }
  catch (reason) {
    if (!disposed && !ending && requestId === loadRequest) {
      if (id === 'new') {
        state.value = undefined
        capture.value = undefined
        loadedCapture = ''
      }
      error.value = (reason as Error).message
    }
  }
}
async function createSession(): Promise<void> {
  const input = projectId.value
    ? { projectId: projectId.value, expectedRepositoryRevision: state.value?.savedRevision }
    : { name: 'AI 表单', preset: preset.value }
  const originalRoute = route.fullPath
  const created = await request<LivePreviewSession>('/preview-session/create', input)
  if (disposed || route.fullPath !== originalRoute) {
    await request('/preview-session/close', { sessionId: created.id })
    return
  }
  creating = true
  try {
    await router.replace(`/assistant/${created.id}`)
    await accept(created)
  }
  finally { creating = false }
}
async function createLink(): Promise<void> {
  if (blocked.value || route.params.sessionId !== 'new')
    return
  pending.value = true
  error.value = ''
  try {
    await createSession()
  }
  catch (reason) {
    error.value = (reason as Error).message
  }
  finally {
    pending.value = false
  }
}
async function checkModel(): Promise<boolean> {
  error.value = ''
  try {
    status.value = await request<AssistantStatus>('/ai/status', {})
    return status.value.configured === true
  }
  catch {
    error.value = '模型配置检查失败，请确认工作区服务已启动。'
    return false
  }
}
async function action(kind: 'undo' | 'save'): Promise<void> {
  if (!state.value || blocked.value)
    return
  pending.value = true
  error.value = ''
  try {
    await accept(await request<LivePreviewSession>(`/preview-session/${kind}`, { sessionId: state.value.id, expectedSessionRevision: state.value.revision }))
  }
  catch (reason) { error.value = (reason as Error).message }
  finally { pending.value = false }
}
async function send(): Promise<void> {
  if (sendReason.value)
    return
  const message = text.value.trim()
  sending.value = true
  error.value = ''
  const abort = new AbortController()
  chatAbort = abort
  try {
    if (route.params.sessionId === 'new')
      await createSession()
    const current = state.value
    if (!current || current.id === 'new' || disposed || abort.signal.aborted)
      throw new Error('无法打开 Agent 会话，请重试。')
    text.value = ''
    const response = await fetch(`${workspace.value}${WORKSPACE_API_PATH}/ai/chat`, {
      method: 'POST',
      headers: workspaceRequestHeaders(storage.adapter.value?.workspaceId),
      body: JSON.stringify({ sessionId: current.id, expectedSessionRevision: current.revision, message }),
      signal: abort.signal,
    })
    if (!response.ok) {
      const failure = await response.json().catch(() => undefined)
      if (response.status === 429 && !['AI_QUOTA', 'AI_RATE_LIMIT'].includes(failure?.error?.code))
        throw new Error('服务商限制了本次请求，未说明具体原因。请检查额度和请求频率。')
      throw new Error(failure?.error?.message || '无法发送消息，请重试。')
    }
    if (!response.body)
      throw new Error('本地服务没有返回对话内容，请重试。')
    let answerId = ''
    let answerText = ''
    for await (const event of readChatEvents<AssistantChatEvent>(response.body)) {
      if (event.type === 'started') {
        answerId = event.messageId
        await refresh()
      }
      if (event.type === 'preview')
        await refresh()
      if (event.type === 'text' && state.value) {
        answerText += event.text
        const messages = state.value.messages.map(item => item.id === answerId && answerText.length > item.text.length ? { ...item, text: answerText } : item)
        state.value = { ...state.value, messages }
      }
      if (event.type === 'error') {
        error.value = event.message
        text.value ||= message
      }
    }
  }
  catch (reason) {
    if (!abort.signal.aborted) {
      error.value = (reason as Error).message
      text.value ||= message
    }
  }
  finally {
    sending.value = false
    chatAbort = undefined
    await refresh()
  }
}
async function stop(): Promise<void> {
  chatAbort?.abort()
  if (state.value && state.value.id !== 'new')
    await request('/preview-session/stop', { sessionId: state.value.id }).catch((reason) => { error.value = reason.message })
}
async function confirmLeave(): Promise<boolean> {
  if (ending || creating || (!text.value.trim() && !state.value?.dirty && !busy.value))
    return true
  try {
    const warning = [
      text.value.trim() && '输入框还有未发送的文字，离开后会丢失。',
      (state.value?.dirty || busy.value) && (state.value && state.value.id !== 'new' ? '暂存的修改可通过当前链接找回，关闭服务会丢失草稿。' : '预览正在准备中，离开会中止本次操作。'),
    ].filter(Boolean).join('')
    await ElMessageBox.confirm(warning, '离开预览草稿？', {
      confirmButtonText: '离开',
      cancelButtonText: '继续编辑',
      appendTo: '#workbench-overlays',
      closeOnClickModal: false,
    })
    return true
  }
  catch { return false }
}
async function endSession(): Promise<void> {
  if (!state.value || blocked.value)
    return
  if (state.value.dirty || text.value.trim()) {
    try {
      await ElMessageBox.confirm('结束后将丢弃未发送的文字和未保存的修改。已保存的项目会保留。', '结束会话？', {
        confirmButtonText: '结束并丢弃草稿',
        cancelButtonText: '继续编辑',
        type: 'warning',
        appendTo: '#workbench-overlays',
        closeOnClickModal: false,
      })
    }
    catch {
      return
    }
  }
  pending.value = true
  try {
    ending = true
    await request('/preview-session/close', { sessionId: state.value.id })
    await router.push('/projects')
  }
  catch (reason) {
    ending = false
    error.value = (reason as Error).message
  }
  finally { pending.value = false }
}
function leave(event: BeforeUnloadEvent): void {
  if (text.value.trim() || state.value?.dirty || busy.value) {
    event.preventDefault()
    event.returnValue = ''
  }
}
onBeforeRouteLeave(confirmLeave)
onBeforeRouteUpdate(confirmLeave)
watch([() => route.params.sessionId, projectId], () => {
  loadRequest++
  if (!creating)
    text.value = ''
  state.value = undefined
  capture.value = undefined
  resourceUrls = {}
  resourceSignature = ''
  loadedCapture = ''
  error.value = ''
  void refresh()
})
function onWorkspaceChange(change: WorkspaceChange): void {
  if (change.kind === 'reset' || change.sessionId === route.params.sessionId || (projectId.value && change.projectId === projectId.value))
    void refresh()
}

async function connectWorkspace(): Promise<void> {
  try {
    const adapter = await storage.ensureStorage()
    if (disposed)
      return
    workspace.value = adapter.endpoint ?? await discoverWorkspaceUrl()
    if (!workspace.value || disposed)
      return
    status.value = await request<AssistantStatus>('/ai/status', {})
    if (disposed)
      return
    if (isHttpWorkbenchRepository(adapter.projects)) {
      const offChanges = adapter.projects.subscribeChanges(onWorkspaceChange)
      const offConnection = adapter.projects.subscribeConnection((value) => {
        connected.value = value
      })
      unsubscribe = () => {
        offChanges()
        offConnection()
      }
    }
    else {
      // A local IndexedDB project can still use a separate service for Agent previews.
      const events = new EventSource(`${workspace.value}${WORKSPACE_API_PATH}/events`)
      events.onopen = () => {
        connected.value = true
      }
      events.onerror = () => {
        connected.value = false
      }
      events.onmessage = event => onWorkspaceChange(JSON.parse(event.data))
      unsubscribe = () => events.close()
      connected.value = true
    }
    await refresh()
  }
  catch {
    error.value = '无法连接当前工作区，请返回项目中心检查存储连接。'
  }
  finally { loading.value = false }
}

void connectWorkspace()
window.addEventListener('beforeunload', leave)
onBeforeUnmount(() => {
  disposed = true
  unsubscribe?.()
  chatAbort?.abort()
  preview.dispose()
  window.removeEventListener('beforeunload', leave)
})
</script>

<template>
  <ManagementShell :palette="ui.paletteFamily.value" :theme="ui.resolvedTheme.value">
    <main class="assistant-workspace" aria-label="AI 表单工作区">
      <header class="assistant-heading">
        <RouterLink to="/projects" class="assistant-back" :aria-label="locale.t('pageManager.backToProjects', 'Back to projects')">
          <ArrowLeft :size="18" />
        </RouterLink>
        <div class="min-w-0">
          <h1 class="truncate">
            {{ state?.document.name || locale.t('assistant.form', 'AI form') }}
          </h1>
          <p>{{ state?.dirty ? '有未保存的修改，保存后会更新项目' : state?.savedRevision !== undefined ? '已保存到工作区项目' : locale.t('assistant.subtitle', 'Describe a form and preview it as you chat') }}</p>
        </div>
        <div v-if="workspace" class="assistant-actions flex flex-wrap items-center gap-2 ml-auto">
          <WorkbenchCommandHint detached label="撤销上一批修改" :disabled-reason="undoReason">
            <ElButton :disabled="Boolean(undoReason)" aria-label="撤销上一批修改" @click="action('undo')">
              <Undo2 :size="16" />
            </ElButton>
          </WorkbenchCommandHint>
          <WorkbenchCommandHint detached label="保存到项目" :disabled-reason="saveReason">
            <ElButton type="primary" :disabled="Boolean(saveReason)" @click="action('save')">
              <Check :size="16" />保存
            </ElButton>
          </WorkbenchCommandHint>
          <RouterLink v-if="state?.savedRevision !== undefined && !state.dirty && !busy" :to="pageDesignPath(state.document.id, state.surfaceId)" class="assistant-edit">
            继续设计
          </RouterLink>
          <WorkbenchCommandHint v-if="route.params.sessionId === 'new'" detached label="创建预览链接，可从地址栏复制。工作区服务重启后失效" :disabled-reason="blocked">
            <ElButton :disabled="Boolean(blocked)" aria-label="创建预览链接" @click="createLink">
              <Link2 :size="16" aria-hidden="true" /><span class="assistant-link-label">创建预览链接</span>
            </ElButton>
          </WorkbenchCommandHint>
          <WorkbenchCommandHint v-else-if="state" detached label="结束会话；已保存的项目会保留" :disabled-reason="blocked">
            <ElButton :disabled="Boolean(blocked)" aria-label="结束会话" @click="endSession">
              <X :size="16" />
            </ElButton>
          </WorkbenchCommandHint>
        </div>
      </header>
      <ModelSetupDialog v-if="showModelSetup" chinese :check="checkModel" @close="showModelSetup = false" />
      <p v-if="error" role="alert" class="assistant-error">
        {{ error }}
      </p>
      <div v-if="loading" class="assistant-empty" role="status">
        {{ locale.t('assistant.connecting', 'Connecting to workspace…') }}
      </div>
      <WorkspaceConnection v-else-if="!workspace" />
      <template v-else>
        <div class="assistant-mobile-tabs" role="tablist" aria-label="对话与预览">
          <button v-for="tab in (['chat', 'preview'] as const)" :key="tab" role="tab" :aria-selected="mobileTab === tab" @click="mobileTab = tab">
            {{ tab === 'chat' ? '对话' : '实时预览' }}<span v-if="tab === 'preview' && state?.revision" class="ml-1">{{ state.revision }}</span>
          </button>
        </div>
        <div class="assistant-body" :data-mobile-tab="mobileTab">
          <section class="assistant-chat" aria-label="AI 对话">
            <div class="assistant-chat-heading">
              <MessageSquare :size="16" /><strong>对话</strong>
              <span v-if="status.configured" class="ml-auto truncate">{{ status.model }}</span>
              <ElButton v-else text size="small" class="assistant-setup ml-auto" @click="showModelSetup = true">
                <Settings2 :size="14" aria-hidden="true" />配置模型
              </ElButton>
            </div>
            <ChatThread class="assistant-messages" :turns="turns" chinese actions :status-label="turnStatus">
              <template #empty>
                <div class="assistant-welcome">
                  <h2>{{ projectId || state?.savedRevision !== undefined ? '想调整哪些地方？' : '想做一张什么表单？' }}</h2>
                  <p>{{ status.configured ? '描述你需要的字段、校验或布局。可以先试用预览，满意后再保存。' : '配置模型后就能对话。你也可以先在设计中心添加字段、调整布局。' }}</p>
                </div>
              </template>
            </ChatThread>
            <div class="assistant-composer">
              <label v-if="!state && !projectId" class="flex items-center justify-between gap-2 text-xs">组件库<ElSelect v-model="preset" aria-label="组件库" class="max-w-48"><ElOption value="studio" label="内置组件" /><ElOption value="element-plus" label="Element Plus" /><ElOption value="antd-vue" label="Ant Design Vue" /></ElSelect></label>
              <ChatComposer v-model="text" label="描述表单需求" placeholder="描述表单，或继续提出修改…" chinese :busy="sending || state?.busy" :disabled-reason="sendReason" @submit="send" @stop="stop">
                <template #start>
                  <span class="text-xs text-[var(--wb-muted)]">{{ !connected ? '连接中断，正在重连…' : state?.canUndo ? '可撤销上次修改' : '保存前仅影响预览' }}</span>
                </template>
              </ChatComposer>
            </div>
          </section>
          <section class="assistant-preview" aria-label="实时表单预览">
            <div class="assistant-preview-heading">
              <strong>实时预览</strong><span class="text-xs text-[var(--wb-muted)]">{{ state?.revision ? `第 ${state.revision} 次更新` : state ? '当前版本' : '等待生成' }}</span><div class="flex gap-1 ml-auto">
                <WorkbenchCommandHint v-for="device in (['desktop', 'mobile'] as const)" :key="device" :label="device === 'desktop' ? '桌面预览' : '手机预览'">
                  <button :aria-label="device === 'desktop' ? '桌面预览' : '手机预览'" :aria-pressed="breakpoint === device" class="assistant-device" @click="breakpoint = device">
                    <component :is="device === 'desktop' ? Monitor : Smartphone" :size="16" />
                  </button>
                </WorkbenchCommandHint>
              </div>
            </div>
            <p v-if="preview.error.value" role="alert" class="assistant-error">
              {{ preview.error.value.message }}
            </p>
            <div v-else-if="capture && preview.compilation.value && preview.session.value" class="assistant-preview-viewport" :data-breakpoint="breakpoint">
              <PreviewRuntimeHostFrame :adapter="capture.preset" :breakpoint="breakpoint" :compilation="preview.compilation.value" :locale="ui.localeId.value" :revision="preview.revision.value" :session="preview.session.value" :session-id="preview.sessionId.value" :title="capture.name" @error="preview.handleRuntimeError" @mounted="preview.handleRuntimeMounted" @ready="preview.handleRuntimeReady" @session="preview.handleSession" @instance-state="preview.handleInstanceState" />
            </div>
            <div v-else class="assistant-empty">
              <Monitor :size="32" aria-hidden="true" /><strong>表单会在这里实时出现</strong><p>对话生成和 MCP 修改使用同一个预览，无需刷新页面。</p>
            </div>
          </section>
        </div>
      </template>
    </main>
  </ManagementShell>
</template>

<style src="./style.css" scoped />
