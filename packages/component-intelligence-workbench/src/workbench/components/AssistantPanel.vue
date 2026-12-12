<script setup lang="ts">
import type { ChatDraft, ChatModelChoice, ChatModelProfile, ChatQueueEntry, ChatRun, ChatTurn } from '@moluoxixi/ai-chat'
import type { AssetDetails, AssistantContext, AssistantEvent, GeneratedExample } from '../../shared'
import { CornerDownLeft, Download, Save, Sparkles } from '@lucide/vue'
import { applyChatProgress, ChatComposer, ChatHistory, ChatModelPicker, ChatQueue, ChatThread, ChatWorkspace, finishChatProgress, readChatEvents, useChatQueue, useChatSessions } from '@moluoxixi/ai-chat'
import { ElMessage } from 'element-plus'
import { zipSync } from 'fflate'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useWorkbench } from '../composables/workbench'
import { apiResponse, assetStatusNames, download, errorMessage, post, request } from '../services/api'
import { apiSections } from '../services/api-members'
import { downloadFile, fileBytes } from '../services/transfer'
import CodeBlock from './CodeBlock.vue'
import '@moluoxixi/ai-chat/style.css'

interface AssistantRequest extends ChatQueueEntry { input: ChatDraft, model?: ChatModelChoice, context: Omit<AssistantContext, 'label'>, label: string, previousExample?: string }
interface AssistantDraft extends ChatDraft {
  generated?: GeneratedExample & { savedId?: string }
  basedOn?: AssistantContext['asset']
  suggestion?: string
}
const emit = defineEmits<{ minimizeComponent: [] }>()
const { project, prefix, assistant, assistantLayout, assistantPrompt, context, assetSeed, update } = useWorkbench()
const router = useRouter()
const route = useRoute()
const workspace = useTemplateRef<InstanceType<typeof ChatWorkspace>>('workspace')
const composer = useTemplateRef<InstanceType<typeof ChatComposer>>('composer')
let openedFrom: HTMLElement | undefined
const error = ref('')
const profiles = shallowRef<ChatModelProfile[]>([])
const model = ref<ChatModelChoice>()
const loading = ref(true)
const selectedFile = ref('')
const saving = ref(false)
const sessions = useChatSessions<ChatTurn, AssistantDraft, AssistantRequest>({
  key: `ci.chat.${project.value}`,
  newDraft: () => ({ text: '', attachments: [], references: [], annotations: [] }),
  storage: { read: key => localStorage.getItem(key), write: (key, value) => localStorage.setItem(key, value) },
  serialize: items => items.slice(0, 24).map(session => ({
    ...session,
    turns: session.turns.slice(-120),
    draft: { ...session.draft, generated: undefined, attachments: [] },
  })),
  onStorageError: () => { error.value = '浏览器无法保存会话。已保存的示例资产不受影响。' },
})
const draft = computed(() => sessions.current.value.draft)
const saved = computed(() => draft.value.generated?.savedId)
const turns = computed(() => sessions.current.value.turns)
const selectedModel = computed(() => profiles.value.find(profile => profile.id === model.value?.profile)?.models.find(item => item.id === model.value?.model))
const blocked = computed(() => loading.value ? '模型列表加载后即可发送。' : !profiles.value.length ? '在本地服务配置模型并重启后即可发送。' : undefined)
const sendReason = computed(() => blocked.value || (!draft.value.text.trim() ? '输入你的组件问题或生成需求。' : undefined))
const contextLabel = computed(() => {
  const selection = context.value
  const fallback = selection.asset ? '当前示例资产' : selection.example ? '当前真实示例' : selection.type ? '当前类型' : selection.component ? '当前组件' : '当前项目'
  const section = apiSections.find(item => item.id === selection.section)
  return [selection.label ?? fallback, section?.label ?? selection.section, selection.member].filter(Boolean).join(' / ')
})
const {
  pending,
  running,
  paused,
  enqueue,
  remove,
  sendNow,
  stop,
  reset,
  snapshot,
} = useChatQueue<AssistantRequest>({ blockReason: () => blocked.value, execute, onError: message => error.value = message })
const history = computed(() => sessions.sessions.value.map(session => ({ id: session.id, archived: session.archived, title: session.turns[0]?.prompt.slice(0, 72) || '新会话' })))
const sessionBlocked = computed(() => running.value ? '任务完成或停止后可管理会话。' : saving.value ? '示例保存后可管理会话。' : undefined)
const file = computed(() => draft.value.generated?.draft.files.find(file => file.path === selectedFile.value) ?? draft.value.generated?.draft.files[0])
const starterQuestions = ['哪些属性是必填的？请说明类型和用法。', '项目中哪些地方用到了这个组件？', '帮我写一个只包含必要配置的 Vue 示例。']
const turnStatus = (turn: ChatTurn) => turn.state === 'working' ? '查询知识与生成中…' : ''

async function refreshModels(force = false) {
  loading.value = true
  try {
    profiles.value = await request<ChatModelProfile[]>(`/models${force ? '?refresh=1' : ''}`, { signal: AbortSignal.timeout(9000) })
    const first = profiles.value[0]
    if (!selectedModel.value && first?.models[0])
      model.value = { profile: first.id, model: first.models[0].id }
  }
  catch (cause) {
    error.value = errorMessage(cause)
  }
  finally {
    loading.value = false
  }
}

function submit() {
  if (sendReason.value)
    return
  if (!running.value && !pending.value.length)
    paused.value = false
  const text = draft.value.text.trim()
  const { label: _label, ...scope } = context.value
  const { generated, basedOn, suggestion: _suggestion, ...input } = draft.value
  const sameTarget = scope.asset ? basedOn?.id === scope.asset.id && basedOn?.version === scope.asset.version : !basedOn && (!scope.component || generated?.draft.componentIds.includes(scope.component))
  enqueue({ id: crypto.randomUUID(), transcript: text, input: { ...input, text }, model: model.value, context: JSON.parse(JSON.stringify(scope)), label: contextLabel.value, previousExample: sameTarget && !saved.value ? generated?.token : undefined })
  draft.value.text = ''
  draft.value.attachments = []
}

async function execute(run: ChatRun<AssistantRequest>) {
  error.value = ''
  const { input, context, model, previousExample } = run.request
  const history = turns.value.filter(turn => turn.state === 'done' && turn.reply).slice(-6).flatMap(turn => [{ role: 'user', content: turn.prompt.slice(0, 6000) }, { role: 'assistant', content: turn.reply!.slice(0, 6000) }])
  turns.value.push({ id: run.id, prompt: input.text, input, target: run.request.label, state: 'working' })
  const active = turns.value.at(-1)!
  let generated: GeneratedExample | undefined
  let done = false
  try {
    const response = await apiResponse(`${prefix.value}/chat`, {
      method: 'POST',
      body: JSON.stringify({ prompt: input.text, context, model, history, attachments: input.attachments, previousExample }),
      signal: run.controller.signal,
    })
    if (!response.body)
      throw new Error('组件助手没有返回对话流。')
    for await (const event of readChatEvents<AssistantEvent>(response.body)) {
      run.controller.signal.throwIfAborted()
      if (event.type === 'example')
        generated = event.example
      else if (event.type === 'error')
        throw new Error(event.message)
      else if (event.type === 'done')
        done = true
      else
        applyChatProgress(active, event)
    }
    if (!done)
      throw new Error('对话响应中断。可以从队列重试。')
    if (generated) {
      draft.value.generated = generated
      draft.value.basedOn = context.asset
      selectedFile.value = generated.draft.files[0]?.path ?? ''
    }
    active.state = 'done'
    return true
  }
  catch (cause) {
    active.state = run.controller.signal.aborted ? 'stopped' : 'error'
    finishChatProgress(active, active.state)
    if (!run.controller.signal.aborted)
      error.value = errorMessage(cause)
    return false
  }
  finally {
    saveSession()
  }
}

function saveSession() {
  sessions.current.value.pending = snapshot()
  sessions.save()
}
function changeSession(change: () => void) {
  if (sessionBlocked.value)
    return
  saveSession()
  const prior = sessions.activeId.value
  change()
  if (sessions.activeId.value !== prior) {
    reset(sessions.current.value.pending)
    error.value = ''

    if (turns.value.length)
      workspace.value?.showHistory()
  }
  saveSession()
}
async function saveGenerated() {
  const result = draft.value.generated
  if (!result || saving.value || saved.value)
    return
  saving.value = true
  error.value = ''
  try {
    const basedOn = draft.value.basedOn
    const endpoint = `${prefix.value}/assets`
    const prior = basedOn ? await request<AssetDetails>(`${endpoint}/${basedOn.id}`) : undefined
    const latest = prior?.asset.versions.at(-1)
    const next = latest ? { ...result.draft, favorite: latest.draft.favorite, category: latest.draft.category, tags: [...new Set([...latest.draft.tags, ...result.draft.tags])].slice(0, 40) } : result.draft
    const stored = await post<AssetDetails>(endpoint, { draft: next, token: result.token, id: basedOn?.id, base: basedOn?.version, expected: latest?.id })
    result.savedId = stored.asset.id
    update()
    ElMessage.success(`示例已保存为 v${stored.asset.versions.at(-1)!.number}`)
  }
  catch (cause) {
    error.value = errorMessage(cause)
  }
  finally {
    saving.value = false
  }
}
async function openInEditor() {
  if (saved.value) {
    assistant.value = false
    await router.push({ name: 'assets', params: { project: project.value, asset: saved.value } })
  }
  else if (draft.value.generated) {
    const target = draft.value.basedOn
    assetSeed.value = { project: project.value, generated: draft.value.generated, target }
    assistant.value = false
    await router.push({ name: 'assets', params: { project: project.value, asset: target?.id ?? 'new' }, query: target ? { mode: 'edit', version: target.version } : {} })
  }
}
function exportDraft() {
  const generated = draft.value.generated
  if (!generated)
    return
  if (generated.draft.files.length === 1) {
    downloadFile(generated.draft.files[0])
    return
  }
  const files = Object.fromEntries(generated.draft.files.map(file => [file.path, fileBytes(file)]))
  download(new Blob([new Uint8Array(zipSync(files))], { type: 'application/zip' }), 'ai-example-source.zip')
}
function setCollapsed(collapsed: boolean) {
  assistant.value = !collapsed
  if (collapsed) {
    assistantLayout.value = 'bottom'
    if (route.name === 'components')
      emit('minimizeComponent')
  }
}
async function dismissAssistant() {
  setCollapsed(true)
  await nextTick()
  const target = openedFrom?.getClientRects().length ? openedFrom : document.getElementById('content')
  target?.focus({ preventScroll: true })
}
watch(() => route.name === 'components' ? route.params.component : undefined, (component) => {
  if (component && draft.value.text === draft.value.suggestion) {
    draft.value.text = ''
    draft.value.suggestion = undefined
  }
}, { immediate: true })
watch(assistantPrompt, (intent) => {
  if (!intent)
    return
  assistantPrompt.value = undefined
  openedFrom = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
  if (intent.prompt && (!draft.value.text.trim() || draft.value.text === draft.value.suggestion)) {
    draft.value.suggestion = intent.prompt
    draft.value.text = intent.prompt
  }
  void nextTick(() => {
    if (assistant.value)
      composer.value?.focus()
  })
}, { immediate: true, flush: 'post' })
watch([pending, running], saveSession)
watch(draft, saveSession, { deep: true })
onMounted(() => {
  reset(sessions.current.value.pending)
  void refreshModels()
})
onBeforeUnmount(() => {
  saveSession()
  reset()
})
</script>

<template>
  <ChatWorkspace
    ref="workspace"
    v-model:layout="assistantLayout"
    class="assistant-workspace"
    label="组件 AI 助手"
    chinese
    lazy-history
    :collapsed="!assistant"
    :busy="Boolean(running)"
    :has-history="Boolean(turns.length)"
    @update:collapsed="setCollapsed"
    @keydown.esc.stop="dismissAssistant"
  >
    <template #title>
      <ChatHistory
        class="assistant-sessions"
        :sessions="history"
        :active-id="sessions.activeId.value"
        :disabled-reason="sessionBlocked"
        trigger-label="组件 AI 助手"
        chinese
        @select="id => changeSession(() => sessions.select(id))"
        @create="changeSession(sessions.create)"
        @archive="(id, archived) => changeSession(() => sessions.setArchived(id, archived))"
        @remove="id => changeSession(() => sessions.remove(id))"
      />
    </template>
    <template #context>
      <span class="assistant-context" :title="contextLabel">{{ contextLabel }}</span>
    </template>
    <ChatThread :turns="turns" :status-label="turnStatus" chinese actions @edit="draft.text = $event.prompt">
      <template #empty>
        <div v-if="assistantLayout === 'page'" class="assistant-intro">
          <Sparkles :size="24" aria-hidden="true" />
          <h2>{{ contextLabel }}</h2>
          <template v-if="route.name === 'components' && (!draft.text || draft.text === draft.suggestion)">
            <p>选一个问题带入输入框，编辑后发送。</p>
            <button v-for="prompt in starterQuestions" :key="prompt" type="button" @click="assistantPrompt = { prompt }">
              {{ prompt }} <CornerDownLeft :size="15" aria-hidden="true" />
            </button>
          </template>
          <p v-else>
            可以查询组件的 API、查找项目中的真实用法，或描述想生成的示例。
          </p>
        </div>
      </template>
    </ChatThread>
    <template #footer>
      <details v-if="draft.generated" class="assistant-draft" open>
        <summary><Sparkles :size="14" aria-hidden="true" /> {{ draft.generated.draft.name }} <span class="pill info">AI 生成</span><span class="pill" :class="draft.generated.validation.state === 'passed' ? 'success' : 'partial'">{{ assetStatusNames[draft.generated.validation.state] }}</span></summary>
        <div class="draft-preview">
          <p v-for="issue in draft.generated.validation.issues" :key="issue.code + issue.path + issue.message" class="muted">
            {{ issue.message }}
          </p>
          <div v-if="draft.generated.draft.files.length > 1" class="file-tabs">
            <button v-for="item in draft.generated.draft.files" :key="item.path" class="chip" type="button" :class="{ 'type-chip': file?.path === item.path }" :aria-pressed="file?.path === item.path" @click="selectedFile = item.path">
              <code>{{ item.path }}</code>
            </button>
          </div>
          <CodeBlock v-if="file?.encoding === 'utf8'" :code="file.content" :label="file.path" />
        </div>
        <div class="actions draft-actions">
          <span v-if="!saved" class="control-wrap" :title="saving ? '示例正在保存，完成后即可打开。' : undefined">
            <button type="button" class="button primary" :disabled="saving" @click="saveGenerated">
              <Save :size="15" />{{ saving ? '正在保存…' : draft.basedOn ? '保存新版本' : '保存到示例库' }}
            </button>
          </span>
          <button type="button" class="button" :class="{ primary: saved }" @click="openInEditor">
            {{ saved ? '打开资产' : '在编辑器中调整' }}
          </button>
          <button type="button" class="button" @click="exportDraft">
            <Download :size="15" /> 导出源码
          </button>
          <span v-if="saved" class="pill success">已保存</span>
        </div>
      </details>
      <p v-if="error" class="assistant-notice inline-error" role="alert">
        {{ error }}
      </p>
      <ChatQueue :items="pending" :paused="paused" :resume-reason="blocked" :send-now-reason="blocked" steer-reason="可以顺序排队或立即发送。" chinese @send-now="sendNow" @remove="remove" @resume="paused = false" />
      <ChatComposer ref="composer" v-model="draft.text" v-model:attachments="draft.attachments" placeholder="询问组件，或描述你想生成的示例…" label="组件问题" :busy="Boolean(running)" :queued="Boolean(running || pending.length)" :disabled-reason="sendReason" chinese allow-attachments :allow-images="selectedModel?.images" @submit="submit" @stop="stop">
        <template #start>
          <div v-if="blocked && !loading && !error" class="assistant-connection muted">
            <span>{{ blocked }}</span>
            <RouterLink :to="{ name: 'settings', params: { project }, hash: '#ai-model' }" @click="setCollapsed(true)">
              模型接入
            </RouterLink>
          </div>
        </template>
        <template #end>
          <ChatModelPicker :profiles="profiles" :choice="model" :loading="loading" chinese @change="model = $event" @refresh="refreshModels(true)" />
        </template>
      </ChatComposer>
    </template>
  </ChatWorkspace>
</template>

<style scoped>
.ai-chat-workspace.assistant-workspace { position: fixed; z-index: 9; --chat-bottom-width: 680px; --chat-dock-gap: max(12px, env(safe-area-inset-bottom)); }
.assistant-workspace[data-layout='page'] { inset: calc(var(--doc-header-height) + 1px) 0 0; }
.assistant-sessions { flex: none; }
.assistant-intro { width: min(440px, 100%); margin-inline: auto; text-align: center; overflow-wrap: anywhere; color: var(--muted); }
.assistant-intro h2 { margin: 10px 0 6px; color: var(--text); font-size: 22px; }
.assistant-intro p { margin-bottom: 18px; }
.assistant-intro svg { color: var(--accent); }
.assistant-intro button { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; margin-top: 8px; padding: 11px 14px; border: 1px solid var(--line); border-radius: var(--control-radius); background: var(--surface); text-align: start; }
.assistant-intro button:hover { border-color: var(--accent); color: var(--accent-strong); background: var(--accent-bg); }
.assistant-context { min-width: 0; padding-inline-start: 8px; border-inline-start: 1px solid var(--line); color: var(--muted); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.assistant-notice { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; margin-top: 8px; font-size: 12px; }
.assistant-connection { display: flex; align-items: center; gap: 6px; font-size: 12px; line-height: 1.4; }
.assistant-connection a { flex: none; text-decoration: underline; text-underline-offset: 3px; }
.assistant-draft { min-width: 0; margin-block: 8px; padding: 9px 11px; border: 1px solid var(--line); border-radius: 7px; background: var(--editor); }
.assistant-draft[open] > * + *, .draft-preview > * + * { margin-top: 7px; }
.assistant-draft summary { font-weight: 650; overflow-wrap: anywhere; }
.assistant-draft summary svg { color: var(--accent); vertical-align: -2px; }
.draft-preview { --code-max-height: none; max-height: min(16dvh, 150px); overflow: auto; overscroll-behavior: contain; }
.draft-actions .button { min-height: 32px; font-size: 12px; }
@media (max-width: 480px) {
  .assistant-sessions :deep(summary) { gap: 4px; padding-inline: 0; }
  .assistant-context { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; white-space: normal; line-height: 1.35; overflow-wrap: anywhere; }
  .assistant-connection { max-width: calc(100vw - 154px); text-wrap: balance; }
  .draft-actions { gap: 5px; }
  .draft-actions .button { padding-inline: 7px; gap: 4px; }
}
@media (max-width: 380px) {
  .assistant-sessions :deep(summary > svg:first-child) { display: none; }
  .assistant-context { padding-inline-start: 4px; }
}
</style>
