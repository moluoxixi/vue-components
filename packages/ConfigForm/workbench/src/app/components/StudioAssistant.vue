<script setup lang="ts">
import type { DesignerLocaleOptions } from '@moluoxixi/config-form-designer'
import type { ProjectDocument, ProjectOperation, ProjectRepository, ReadonlyProjectDocument } from '@moluoxixi/config-form-model'
import type { AssistantStatus, StudioEditProposal, StudioProposalEvent } from '@moluoxixi/config-form-studio/client'
import type { InputInstance } from 'element-plus'
import type { PreviewViewport } from '../../studio'
import type { RevisionPreviewCapture } from '../types/revision-preview'
import { ArrowLeft, ChevronDown, Columns2, Send, Sparkles, Square, X } from '@lucide/vue'
import { WORKSPACE_API_PATH, WORKSPACE_REQUEST_HEADER, workspaceRequest } from '@moluoxixi/config-form-studio/client'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, useTemplateRef, watch } from 'vue'
import ControlHint from '../../components/ControlHint.vue'
import { provideRuntimeResourceUrls } from '../../runtime-host'
import { cloneWorkbenchJson } from '../../utils'
import { discoverWorkspaceUrl } from '../services'
import { prepareRevisionPreview } from '../services/revision-preview'
import PreviewRuntimeHostFrame from './PreviewRuntimeHostFrame/index.vue'

type TurnState = 'working' | 'draft' | 'applied' | 'discarded' | 'reverted' | 'done' | 'stopped' | 'error'
interface Turn {
  id: string
  prompt: string
  target: string
  reply?: string
  state: TurnState
  changes?: number
  appliedVersion?: number
}

const props = defineProps<{
  busy?: boolean
  document: ReadonlyProjectDocument
  editVersion: number
  locale?: DesignerLocaleOptions
  readEmbedded: ProjectRepository['readEmbedded']
  reviewTarget?: HTMLElement
  selectedIds: readonly string[]
  surfaceId: string
  mode: 'edit' | 'preview' | 'fullscreen'
  dock?: 'phone' | 'preview'
  compact?: boolean
  breakpoint: PreviewViewport
  apply: (operations: ProjectOperation[], editVersion: number, surfaceId: string) => string | undefined
  undo: () => boolean
}>()
const emit = defineEmits<{ close: [], request: [], review: [], draft: [capture: RevisionPreviewCapture | undefined], composerFocus: [], historyOpen: [] }>()
const zh = computed(() => props.locale?.locale === 'zh-CN')
const full = computed(() => props.mode === 'fullscreen')
const docked = computed(() => Boolean(props.dock))
const workspace = ref<string>()
const status = ref<AssistantStatus>()
const connecting = ref(true)
const message = ref('')
const scope = ref<'selection' | 'page'>('selection')
const input = useTemplateRef<InputInstance>('input')
const thread = useTemplateRef<HTMLElement>('thread')
const headingId = useId()
const historyOpen = ref(false)
const turns = ref<Turn[]>([])
const error = ref('')
const frameError = ref('')
const device = ref<'desktop' | 'mobile'>('desktop')
const proposal = shallowRef<{ result: StudioEditProposal, turn: Turn, version: number, target: string }>()
const reviewOpen = ref(false)
const removalAccepted = ref(false)
const frames = shallowRef<RevisionPreviewCapture[]>([])
const frameDocuments = shallowRef<ProjectDocument[]>([])
let activeRequest: AbortController | undefined
let projectId = props.document.id

function focus(): void {
  input.value?.focus()
}
defineExpose({
  focus,
  expandHistoryPane: () => historyOpen.value = true,
  resetHistoryPane: () => historyOpen.value = false,
})
provideRuntimeResourceUrls(() => frameDocuments.value, props.readEmbedded, cause => frameError.value = (cause as Error).message)

const targetNames = computed(() => {
  const nodes = props.document.surfacesById[props.surfaceId]?.graph.nodesById
  return props.selectedIds.flatMap((id) => {
    const node = nodes?.[id]
    return node ? [node.kind === 'field' ? node.label || node.field : typeof node.props.text === 'string' && node.props.text.trim() ? node.props.text : node.component] : []
  })
})
const currentPageName = computed(() => props.document.surfacesById[props.surfaceId]?.name ?? props.document.name)
const generating = computed(() => turns.value.at(-1)?.state === 'working')
const afterFrame = computed(() => frames.value.at(-1))
const contextLabel = computed(() => scope.value === 'selection' && targetNames.value.length
  ? targetNames.value.join(', ')
  : currentPageName.value)
const draft = computed(() => proposal.value?.result)
const lastApplied = computed(() => turns.value.findLast(turn => turn.state === 'applied' && turn.appliedVersion !== undefined))

const connectionText = computed(() => {
  if (connecting.value)
    return zh.value ? '连接本地服务中' : 'Connecting'
  if (!workspace.value)
    return props.dock === 'phone' ? (zh.value ? '未连接' : 'Offline') : (zh.value ? '未连接工作区' : 'Workspace disconnected')
  return status.value?.configured
    ? (status.value.model || (zh.value ? '模型已就绪' : 'Model ready'))
    : (zh.value ? '模型未配置' : 'Model not configured')
})
const sendReason = computed(() => {
  if (connecting.value)
    return zh.value ? '本地服务连接后可发送。' : 'Wait for the local connection.'
  if (!status.value?.configured)
    return zh.value ? '连接已配置模型的本地工作区后可发送。' : 'Open a local workspace with a configured model to send messages.'
  if (props.busy || generating.value)
    return zh.value ? '当前任务完成后可继续。' : 'Wait for the current task to finish.'
  if (proposal.value)
    return zh.value ? '先应用或放弃当前提案。' : 'Apply or discard the current proposal first.'
  if (!message.value.trim())
    return zh.value ? '输入修改要求后可发送。' : 'Describe a change to send a message.'
  return undefined
})
const applyReason = computed(() => {
  if (!proposal.value || !afterFrame.value)
    return zh.value ? '生成可预览的提案后可应用。' : 'Generate a previewable proposal first.'
  if (proposal.value.version !== props.editVersion)
    return zh.value ? '页面已变化，请放弃并重新生成。' : 'The page changed. Discard this proposal and regenerate.'
  if (frameError.value || props.busy)
    return frameError.value || (zh.value ? '当前操作完成后可应用。' : 'Wait for the current operation to finish.')
  if (draft.value?.removed.length && !removalAccepted.value)
    return zh.value ? '确认移除清单后可应用。' : 'Confirm the listed removals first.'
  return undefined
})
const undoReason = computed(() => lastApplied.value?.appliedVersion === props.editVersion && !props.busy
  ? undefined
  : (zh.value ? '页面已有其他修改，请通过设计历史撤销。' : 'The page has other edits. Use the design history to undo.'))

function historyKey(id: string): string {
  return `config-form.agent.history.v1:${id}`
}
function restoreHistory(): void {
  try {
    const stored = JSON.parse(sessionStorage.getItem(historyKey(projectId)) ?? '[]')
    turns.value = Array.isArray(stored) ? stored.filter(turn => typeof turn?.prompt === 'string' && typeof turn.reply === 'string').slice(-32) : []
  }
  catch { turns.value = [] }
}
function saveHistory(): void {
  try {
    const completed = turns.value.filter(turn => turn.reply && !['working', 'draft'].includes(turn.state))
    sessionStorage.setItem(historyKey(projectId), JSON.stringify(completed.slice(-32).map(({ id, prompt, target, reply, state, changes }) => ({
      id,
      prompt,
      target,
      reply,
      state,
      changes,
    }))))
  }
  catch {
    // The open conversation also works without session storage.
  }
}

function revealLatest(): void {
  void nextTick(() => {
    if (thread.value)
      thread.value.scrollTop = thread.value.scrollHeight
  })
}

async function connect(): Promise<void> {
  connecting.value = true
  error.value = ''
  try {
    workspace.value = await discoverWorkspaceUrl()
    status.value = workspace.value
      ? await workspaceRequest<AssistantStatus>(`${workspace.value}${WORKSPACE_API_PATH}/ai/status`, {}, (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(5000) }))
      : undefined
  }
  catch {
    status.value = undefined
    error.value = zh.value ? '本地服务未连接。启动后可重试。' : 'The local service is unreachable. Start it and retry.'
  }
  finally { connecting.value = false }
}

function clearDraft(): void {
  proposal.value = undefined
  reviewOpen.value = false
  frames.value = []
  frameDocuments.value = []
  frameError.value = ''
  removalAccepted.value = false
  emit('draft', undefined)
}

function discard(): void {
  if (proposal.value)
    proposal.value.turn.state = 'discarded'
  clearDraft()
  saveHistory()
  focus()
}

function showReview(): void {
  reviewOpen.value = true
  emit('review')
}

function closeReview(): void {
  reviewOpen.value = false
  emit('request')
}

async function readProposal(response: Response, turn: Turn): Promise<StudioEditProposal> {
  if (!response.ok || !response.headers.get('content-type')?.includes('application/x-ndjson')) {
    const body = await response.json() as { data?: StudioEditProposal, error?: { message: string } }
    if (body.data && response.ok)
      return body.data
    throw new Error(body.error?.message || (zh.value ? '本地服务返回了无效结果。' : 'The local service returned an invalid result.'))
  }
  if (!response.body)
    throw new Error(zh.value ? '服务没有返回对话内容。' : 'The service did not return a conversation response.')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let pending = ''
  let result: StudioEditProposal | undefined
  try {
    while (true) {
      const chunk = await reader.read()
      pending += chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true })
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      if (chunk.done && pending.trim())
        lines.push(pending)
      for (const line of lines) {
        if (!line.trim())
          continue
        const event = JSON.parse(line) as StudioProposalEvent
        if (event.type === 'error')
          throw new Error(event.message)
        if (event.type === 'progress' && event.stage === 'changes')
          turn.changes = event.count
        if (event.type === 'proposal')
          result = event.data
      }
      if (chunk.done)
        break
    }
  }
  finally { reader.releaseLock() }
  if (!result)
    throw new Error(zh.value ? '对话中断，可以重新发送。' : 'The conversation was interrupted. Send the request again.')
  return result
}

async function generate(): Promise<void> {
  if (sendReason.value)
    return
  const request = new AbortController()
  activeRequest = request
  const prompt = message.value.trim()
  const history = turns.value.filter(turn => turn.reply && ['applied', 'discarded', 'done', 'reverted'].includes(turn.state))
    .slice(-6)
    .flatMap(turn => [
      { role: 'user', content: turn.prompt.slice(0, 2500) },
      { role: 'assistant', content: `[${turn.state}] ${turn.reply?.slice(0, 2500)}` },
    ])
  const snapshot = { document: cloneWorkbenchJson(props.document) as ProjectDocument, version: props.editVersion }
  const target = { surfaceId: props.surfaceId, selectedIds: scope.value === 'selection' ? [...props.selectedIds] : [] }
  turns.value.push({ id: crypto.randomUUID(), prompt, target: contextLabel.value, state: 'working' })
  const turn = turns.value.at(-1)!
  message.value = ''
  error.value = ''
  revealLatest()
  try {
    const response = await fetch(`${workspace.value}${WORKSPACE_API_PATH}/ai/propose`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/x-ndjson', [WORKSPACE_REQUEST_HEADER]: '1' },
      body: JSON.stringify({ ...target, document: snapshot.document, message: prompt, history, context: { mode: props.mode, breakpoint: props.breakpoint } }),
      signal: request.signal,
    })
    const next = await readProposal(response, turn)
    request.signal.throwIfAborted()
    turn.reply = next.explanation
    if (!next.operations.length) {
      turn.state = 'done'
      return
    }
    const nextSurface = next.surfaceId || target.surfaceId
    frames.value = [
      prepareRevisionPreview({ document: snapshot.document, surfaceId: target.surfaceId, repositoryRevision: snapshot.version }),
      prepareRevisionPreview({ document: next.document, surfaceId: nextSurface, repositoryRevision: snapshot.version + 1 }),
    ]
    frameDocuments.value = [snapshot.document, next.document]
    proposal.value = { result: next, turn, version: snapshot.version, target: nextSurface }
    turn.state = 'draft'
    if (props.mode === 'edit')
      reviewOpen.value = true
    emit('draft', afterFrame.value)
  }
  catch (cause) {
    if (activeRequest !== request)
      return
    turn.state = request.signal.aborted ? 'stopped' : 'error'
    turn.reply = request.signal.aborted
      ? (zh.value ? '已停止。没有应用修改。' : 'Stopped. Changes were not applied.')
      : (cause as Error).message
    message.value ||= prompt
    clearDraft()
  }
  finally {
    if (activeRequest === request) {
      activeRequest = undefined
      saveHistory()
      revealLatest()
    }
  }
}

async function applyProposal(): Promise<void> {
  const pending = proposal.value
  if (!pending || applyReason.value)
    return
  const reason = props.apply(pending.result.operations, pending.version, pending.target)
  if (reason) {
    error.value = reason
    return
  }
  pending.turn.state = 'applied'
  clearDraft()
  await nextTick()
  pending.turn.appliedVersion = props.editVersion
  saveHistory()
  focus()
}

function undoApplied(turn: Turn): void {
  if (undoReason.value || !props.undo())
    return
  turn.state = 'reverted'
  saveHistory()
}

function onComposerKeydown(event: Event): void {
  if (!(event instanceof KeyboardEvent) || event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229)
    return
  event.preventDefault()
  void generate()
}

function turnLabel(turn: Turn): string {
  switch (turn.state) {
    case 'working': return turn.changes
      ? (zh.value ? `已验证 ${turn.changes} 项修改` : `${turn.changes} changes validated`)
      : (zh.value ? '正在读取页面并处理要求…' : 'Reading the page and working on your request…')
    case 'draft': return zh.value ? '待确认' : 'Awaiting review'
    case 'applied': return zh.value ? '已应用' : 'Applied'
    case 'discarded': return zh.value ? '已放弃' : 'Discarded'
    case 'reverted': return zh.value ? '已撤销' : 'Undone'
    case 'stopped': return zh.value ? '已停止' : 'Stopped'
    case 'error': return zh.value ? '执行失败' : 'Unable to finish'
    default: return ''
  }
}

watch(() => props.document.id, (id) => {
  activeRequest?.abort()
  activeRequest = undefined
  saveHistory()
  clearDraft()
  projectId = id
  restoreHistory()
  message.value = ''
  error.value = ''
})
watch(() => props.surfaceId, () => {
  activeRequest?.abort()
  if (proposal.value)
    discard()
})
watch(() => props.mode, (mode) => {
  if (mode !== 'edit')
    reviewOpen.value = false
})
watch(historyOpen, (open) => {
  if (open) {
    emit('historyOpen')
    revealLatest()
  }
})
onMounted(() => {
  restoreHistory()
  void connect()
  revealLatest()
})
onBeforeUnmount(() => activeRequest?.abort())
</script>

<template>
  <aside class="studio-assistant" :class="{ 'is-docked': docked }" :data-dock="props.dock" :aria-labelledby="headingId">
    <header class="studio-assistant__heading">
      <span class="studio-assistant__mark"><Sparkles :size="15" aria-hidden="true" /></span>
      <h2 :id="headingId">
        Agent
      </h2>
      <button v-if="docked" type="button" class="studio-agent-history" :aria-expanded="historyOpen" @click="historyOpen = !historyOpen">
        {{ props.dock === 'phone' ? (zh ? '对话' : 'Conversation') : (zh ? '会话与进度' : 'Conversation and progress') }}
        <ChevronDown :size="14" aria-hidden="true" />
      </button>
      <span class="studio-agent-status" :data-connected="Boolean(status?.configured)" role="status" :title="connectionText">
        {{ generating ? (zh ? '执行中' : 'Working') : connectionText }}
      </span>
      <button v-if="!docked" type="button" class="studio-chrome-icon" :aria-label="zh ? '收起 Agent' : 'Collapse Agent'" @click="emit('close')">
        <X :size="16" aria-hidden="true" />
      </button>
    </header>

    <div v-show="!docked || historyOpen" ref="thread" class="studio-agent-thread" role="log" :aria-label="zh ? 'Agent 对话记录' : 'Agent conversation'" aria-live="polite">
      <div v-if="!turns.length" class="studio-agent-empty">
        <h3>{{ zh ? '想设计什么？' : 'What are we designing?' }}</h3>
        <p>{{ zh ? '描述页面、布局或交互。选中组件后，可继续调整细节。' : 'Describe a page, a layout or an interaction. Select a component to work on the details.' }}</p>
        <button type="button" @click="message = zh ? '帮我生成一个现代化的 CRM 客户管理页面。' : 'Design a modern CRM page for managing customers.'; focus()">
          {{ zh ? '生成客户管理页' : 'Design a customer management page' }}
        </button>
      </div>
      <article v-for="turn in turns" :key="turn.id" class="studio-agent-turn">
        <div class="studio-agent-user">
          <small>{{ turn.target }}</small>
          <p>{{ turn.prompt }}</p>
        </div>
        <div class="studio-agent-reply">
          <span v-if="turnLabel(turn)" class="studio-agent-step" :data-state="turn.state">{{ turnLabel(turn) }}</span>
          <p v-if="turn.reply">
            {{ turn.reply }}
          </p>
          <small v-if="turn.changes && turn.state !== 'working'" class="studio-agent-step">
            {{ zh ? `已验证 ${turn.changes} 项修改` : `${turn.changes} changes validated` }}
          </small>
          <ControlHint v-if="turn === lastApplied" :reason="undoReason">
            <button type="button" class="studio-agent-text-action" :disabled="Boolean(undoReason)" @click="undoApplied(turn)">
              {{ zh ? '撤销这次修改' : 'Undo this change' }}
            </button>
          </ControlHint>
        </div>
      </article>
    </div>

    <footer v-show="!props.compact" class="studio-agent-footer">
      <p v-if="error || frameError" class="studio-agent-error" role="alert">
        {{ error || frameError }}
      </p>
      <p v-if="!connecting && !status?.configured" class="studio-agent-helper">
        {{ props.dock === 'phone'
          ? (zh ? '连接本地模型后可发送。' : 'Connect a local model to send.')
          : (zh ? '从配置了模型的本地工作区打开此页面，即可发送。' : 'Open this page from a local workspace with a configured model to send messages.') }}
        <button type="button" class="studio-agent-text-action" @click="connect">
          {{ zh ? '重新连接' : 'Reconnect' }}
        </button>
      </p>
      <section v-if="proposal" class="studio-agent-proposal" :aria-label="zh ? '待确认修改' : 'Pending proposal'">
        <div v-if="draft?.removed.length" class="studio-assistant__removals">
          <strong>{{ zh ? '拟移除的内容' : 'Proposed removals' }}</strong>
          <ul>
            <li v-for="(item, index) in draft.removed" :key="index">
              {{ item }}
            </li>
          </ul>
          <ElCheckbox v-model="removalAccepted">
            {{ zh ? '确认移除上述内容' : 'Confirm these removals' }}
          </ElCheckbox>
        </div>
        <div class="studio-agent-proposal__actions">
          <button v-if="!full" type="button" class="studio-agent-text-action" @click="showReview">
            <Columns2 :size="14" aria-hidden="true" />{{ zh ? '前后对照' : 'Review changes' }}
          </button>
          <ElButton native-type="button" size="small" @click="discard">
            {{ zh ? '放弃' : 'Discard' }}
          </ElButton>
          <ControlHint :reason="applyReason">
            <ElButton type="primary" size="small" native-type="button" :disabled="Boolean(applyReason)" @click="applyProposal">
              {{ zh ? '应用修改' : 'Apply changes' }}
            </ElButton>
          </ControlHint>
        </div>
      </section>
      <form class="studio-agent-composer" @submit.prevent="generate">
        <ElInput
          ref="input"
          v-model="message"
          type="textarea"
          :aria-label="zh ? '告诉 Agent 要修改什么' : 'Message Agent'"
          :placeholder="zh ? '继续告诉 Agent 你想怎么改…' : 'Tell Agent what to change…'"
          :rows="props.dock === 'phone' && !historyOpen ? 1 : 2"
          maxlength="8000"
          resize="vertical"
          @focus="emit('composerFocus')"
          @keydown="onComposerKeydown"
        />
        <div class="studio-agent-composer__controls">
          <ElSelect v-if="targetNames.length" v-model="scope" class="studio-agent-scope" size="small" :aria-label="zh ? '附加上下文' : 'Attached context'">
            <ElOption value="selection" :label="(zh ? '选中 · ' : 'Selection · ') + targetNames.join(', ')" />
            <ElOption value="page" :label="(zh ? '页面 · ' : 'Page · ') + currentPageName" />
          </ElSelect>
          <span v-else class="studio-agent-context" :title="currentPageName">{{ currentPageName }}</span>
          <button v-if="generating" type="button" class="studio-agent-send" :aria-label="zh ? '停止' : 'Stop'" :title="zh ? '停止' : 'Stop'" @click="activeRequest?.abort()">
            <Square :size="15" aria-hidden="true" />
          </button>
          <ControlHint v-else :reason="sendReason">
            <button type="submit" class="studio-agent-send" :disabled="Boolean(sendReason)" :aria-label="zh ? '发送' : 'Send'" :title="zh ? '发送' : 'Send'">
              <Send :size="15" aria-hidden="true" />
            </button>
          </ControlHint>
        </div>
      </form>
    </footer>
  </aside>

  <Teleport v-if="props.reviewTarget && frames.length" :to="props.reviewTarget">
    <section v-show="reviewOpen" class="studio-assistant-review" :data-open="reviewOpen" :aria-label="zh ? 'AI 修改预览' : 'Proposal comparison'" @keydown.esc.stop="closeReview">
      <header class="studio-assistant-review__heading">
        <h2>{{ zh ? '前后对照' : 'Before and after' }}</h2>
        <label class="studio-assistant__device">
          <span>{{ zh ? '对照尺寸' : 'Comparison viewport' }}</span>
          <ElSelect v-model="device" :aria-label="zh ? '对照尺寸' : 'Comparison viewport'">
            <ElOption value="desktop" :label="zh ? '桌面' : 'Desktop'" />
            <ElOption value="mobile" :label="zh ? '手机 · 390 px' : 'Phone · 390 px'" />
          </ElSelect>
        </label>
        <ElButton native-type="button" @click="closeReview">
          <ArrowLeft :size="15" aria-hidden="true" /> {{ zh ? '返回 Agent' : 'Back to Agent' }}
        </ElButton>
      </header>
      <div class="studio-assistant__compare" :class="{ 'is-phone': device === 'mobile' }">
        <section v-for="(frame, index) in frames" :key="frame.revision">
          <h3>{{ index === 0 ? (zh ? '当前设计' : 'Current design') : (zh ? '提议结果' : 'Proposed design') }}</h3>
          <PreviewRuntimeHostFrame
            :adapter="frame.preset"
            :breakpoint="device"
            :compilation="frame.compilation"
            :locale="zh ? 'zh-CN' : 'en-US'"
            :revision="frame.revision"
            :session="frame.session"
            :session-id="frame.sessionId"
            :title="index === 0 ? (zh ? '修改前预览' : 'Before preview') : (zh ? '修改后预览' : 'After preview')"
            @error="frameError = $event.message"
          />
        </section>
      </div>
    </section>
  </Teleport>
</template>

<style scoped>
@reference "../../styles/tailwind.css";

.studio-assistant {
  display: grid;
  height: 100%;
  min-height: 0;
  grid-template-rows: auto minmax(0, 1fr) auto;
  background: var(--wb-surface);
}

.studio-assistant.is-docked {
  grid-template-rows: auto minmax(0, auto) auto;
}

.studio-assistant :is(h2, h3, p),
.studio-assistant-review :is(h2, h3) {
  @apply m-0;
}

.studio-assistant__heading,
.studio-assistant-review__heading {
  display: flex;
  min-width: 0;
  min-height: 43px;
  @apply gap-2 py-0 px-3;
  align-items: center;
  border-bottom: 1px solid var(--wb-separator);
  background: var(--wb-surface);
}

.studio-assistant__mark {
  display: grid;
  width: 24px;
  height: 24px;
  flex: none;
  place-items: center;
  border-radius: 5px;
  color: var(--wb-accent-text);
  background: var(--wb-accent-soft);
}

.studio-assistant__heading h2,
.studio-assistant-review__heading h2,
.studio-agent-empty h3 {
  color: var(--wb-text-strong);
  font-size: 13px;
  font-weight: 650;
}

.studio-agent-status {
  @apply ms-auto;
  overflow: hidden;
  color: var(--wb-muted);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.studio-agent-status[data-connected='true'] { color: var(--wb-positive); }

.studio-agent-thread {
  min-height: 0;
  @apply py-4 px-3;
  overflow: auto;
  overscroll-behavior: contain;
}

.studio-assistant.is-docked .studio-agent-thread {
  width: min(100%, 820px);
  max-height: 28dvh;
  @apply mx-auto;
}

.studio-assistant[data-dock='phone'] .studio-agent-thread {
  max-height: min(46dvh, calc(var(--wb-visible-height, 100dvh) * .44));
}

.studio-assistant[data-dock='phone'] .studio-agent-history,
.studio-assistant[data-dock='phone'] .studio-agent-send {
  min-height: 44px;
}

.studio-assistant[data-dock='phone'] .studio-agent-send {
  width: 44px;
}

.studio-agent-empty {
  display: grid;
  @apply gap-3 p-2;
  color: var(--wb-muted);
  font-size: 13px;
  line-height: 1.55;
}

.studio-agent-empty h3 { font-size: 16px; }

.studio-agent-empty button {
  width: fit-content;
  @apply py-1 px-2;
  border: 1px solid var(--wb-separator);
  border-radius: 5px;
  color: var(--wb-accent-text);
  background: var(--wb-elevated);
  cursor: pointer;
}

.studio-agent-turn {
  display: grid;
  min-width: 0;
  @apply gap-2 mb-4;
  font-size: 13px;
  line-height: 1.55;
}

.studio-agent-turn p {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.studio-agent-user {
  @apply py-2 px-3;
  border: 1px solid var(--wb-separator);
  border-radius: 6px;
  background: var(--wb-control-bg);
}

.studio-agent-user small,
.studio-agent-step {
  color: var(--wb-muted);
  font-size: 11px;
}

.studio-agent-reply {
  display: grid;
  @apply gap-1 ps-3;
  border-inline-start: 2px solid var(--wb-accent-line);
}

.studio-agent-step[data-state='applied'] { color: var(--wb-positive); }
.studio-agent-step[data-state='error'] { color: var(--wb-danger); }

.studio-agent-footer {
  display: grid;
  min-width: 0;
  @apply gap-2 p-3;
  border-top: 1px solid var(--wb-separator);
}

.studio-assistant.is-docked .studio-agent-footer {
  width: min(100%, 820px);
  @apply mx-auto;
  border: 0;
}

@media (max-width: 480px) {
  .studio-assistant.is-docked .studio-agent-footer { @apply p-2; }
}

.studio-agent-helper,
.studio-agent-error {
  color: var(--wb-muted);
  font-size: 12px;
  line-height: 1.5;
}

.studio-agent-error { color: var(--wb-danger); }

.studio-agent-history,
.studio-agent-text-action {
  display: inline-flex;
  width: fit-content;
  min-height: 28px;
  @apply gap-1 py-0 px-1;
  align-items: center;
  border: 0;
  color: var(--wb-accent-text);
  background: transparent;
  font-size: 12px;
  cursor: pointer;
}

.studio-agent-history[aria-expanded='true'] svg { transform: rotate(180deg); }
.studio-agent-text-action:disabled { color: var(--wb-disabled); cursor: default; }

.studio-agent-composer {
  display: grid;
  @apply gap-1 p-2;
  border: 1px solid var(--wb-control-border);
  border-radius: 8px;
  background: var(--wb-surface-raised);
}

.studio-agent-composer:focus-within { border-color: var(--wb-accent); }

.studio-agent-composer :deep(.el-textarea__inner) {
  min-width: 0;
  max-height: 18dvh;
  width: 100%;
  @apply p-1;
  border: 0;
  color: var(--wb-text);
  outline: none;
  background: transparent;
  box-shadow: none;
  font: inherit;
  font-size: 13px;
  line-height: 1.5;
}

.studio-agent-composer :deep(.el-textarea__inner:is(:focus, :hover)) { box-shadow: none; }
.studio-agent-composer :deep(.el-textarea__inner::placeholder) { color: var(--wb-muted); }

.studio-agent-composer__controls,
.studio-agent-proposal__actions,
.studio-assistant__device {
  display: flex;
  min-width: 0;
  @apply gap-2;
  align-items: center;
  justify-content: space-between;
}

.studio-agent-scope { width: min(100%, 230px); min-width: 0; }

.studio-agent-context {
  overflow: hidden;
  @apply py-1 px-2;
  color: var(--wb-muted);
  background: var(--wb-control-bg);
  border-radius: 4px;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.studio-agent-send {
  display: grid;
  width: 32px;
  height: 32px;
  flex: none;
  place-items: center;
  border: 0;
  border-radius: 5px;
  color: var(--wb-action-text);
  background: var(--wb-action-bg);
  cursor: pointer;
}

.studio-agent-send:disabled {
  color: var(--wb-disabled);
  background: var(--wb-control-bg);
  cursor: default;
}

.studio-agent-proposal { display: grid; @apply gap-2; }

.studio-agent-proposal__actions {
  flex-wrap: wrap;
  justify-content: flex-end;
}

.studio-agent-proposal__actions .el-button { @apply m-0; }

.studio-assistant__removals {
  @apply p-2;
  border-inline-start: 2px solid var(--wb-warning);
  font-size: 12px;
  overflow-wrap: anywhere;
}

.studio-assistant__removals ul { @apply my-2 ps-4; }

.studio-assistant-review {

  display: grid;
  height: 100%;
  min-height: 0;
  grid-template-rows: auto minmax(0, 1fr);
  color: var(--wb-text);
  background: var(--wb-workspace-bg);
}

.studio-assistant-review__heading {
  flex-wrap: wrap;
  @apply py-2;
}

.studio-assistant__device {
  @apply ms-auto;
  color: var(--wb-muted);
  font-size: 12px;
}

.studio-assistant__device .el-select {
  width: 112px;
}

.studio-assistant__compare {
  display: grid;
  grid-template-columns: repeat(2, minmax(248px, 1fr));
  @apply gap-3;
  @apply p-4;
  overflow: auto;
  overscroll-behavior: contain;
}

.studio-assistant__compare.is-phone {
  grid-template-columns: repeat(2, 390px);
  justify-content: safe center;
}

.studio-assistant__compare section {
  display: grid;
  min-width: 0;
  grid-template-rows: auto minmax(350px, 1fr);
  @apply gap-2;
}

.studio-assistant__compare h3 {
  font-size: 12px;
  font-weight: 600;
}

.studio-assistant__compare iframe {
  display: block;
  width: 100%;
  height: 100%;
  min-height: 350px;
  border: 1px solid var(--wb-control-border);
  background: #fff;
}

@media (max-width: 480px) {
  .studio-assistant__compare:not(.is-phone) {
    grid-template-columns: minmax(0, 1fr);
    grid-auto-rows: minmax(400px, 1fr);
  }
}
</style>
