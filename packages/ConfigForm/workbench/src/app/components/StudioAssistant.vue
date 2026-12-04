<script setup lang="ts">
import type { DesignerLocaleOptions } from '@moluoxixi/config-form-designer'
import type { ProjectDocument, ProjectOperation, ProjectRepository, ReadonlyProjectDocument } from '@moluoxixi/config-form-model'
import type { AssistantStatus, StudioEditProposal, StudioProposalEvent } from '@moluoxixi/config-form-studio/client'
import type { InputInstance } from 'element-plus'
import type { PreviewViewport } from '../../studio'
import type { RevisionPreviewCapture } from '../types/revision-preview'
import { ArrowUp, Check, ChevronDown, Columns2, File, History, LoaderCircle, Plus, RefreshCw, Scan, Square } from '@lucide/vue'
import { WORKSPACE_API_PATH, WORKSPACE_REQUEST_HEADER, WORKSPACE_STREAM_TYPE, workspaceRequest } from '@moluoxixi/config-form-studio/client'
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, useTemplateRef, watch } from 'vue'
import ControlHint from '../../components/ControlHint.vue'
import WorkbenchCommandHint from '../../components/WorkbenchCommandHint/index.vue'
import { provideRuntimeResourceUrls } from '../../runtime-host'
import { cloneWorkbenchJson } from '../../utils'
import { discoverWorkspaceUrl, readAssistantEvents } from '../services'
import { prepareRevisionPreview } from '../services/revision-preview'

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
  phone?: boolean
  compact?: boolean
  breakpoint: PreviewViewport
  apply: (operations: ProjectOperation[], editVersion: number, surfaceId: string) => string | undefined
  undo: () => boolean
}>()
const emit = defineEmits<{ request: [], review: [], draft: [capture: RevisionPreviewCapture | undefined] }>()
const StudioProposalReview = defineAsyncComponent(() => import('./StudioAssistant/components').then(module => module.StudioProposalReview))
const zh = computed(() => props.locale?.locale === 'zh-CN')
const full = computed(() => props.mode === 'fullscreen')
const workspace = ref<string>()
const status = ref<AssistantStatus>()
const connecting = ref(true)
const message = ref('')
const scope = ref<'selection' | 'page'>('selection')
const input = useTemplateRef<InputInstance>('input')
const thread = useTemplateRef<HTMLElement>('thread')
const headingId = useId()
const historyOpen = ref(false)
const historyHeight = ref(196)
let resizeStart: { pointerId: number, y: number, height: number } | undefined
const turns = ref<Turn[]>([])
const error = ref('')
const frameError = ref('')
const proposal = shallowRef<{ result: StudioEditProposal, turn: Turn, version: number, target: string }>()
const reviewOpen = ref(false)
const reviewViewport = ref<'desktop' | 'mobile'>('desktop')
const removalAccepted = ref(false)
const frames = shallowRef<RevisionPreviewCapture[]>([])
const frameDocuments = shallowRef<ProjectDocument[]>([])
let activeRequest: AbortController | undefined
let projectId = props.document.id

function focus(): void {
  input.value?.focus()
}

function setHistoryHeight(height: number): void {
  historyHeight.value = Math.round(Math.min(480, Math.max(80, height)))
}

function startHistoryResize(event: PointerEvent): void {
  if (event.button !== 0 || !(event.currentTarget instanceof HTMLElement))
    return
  event.currentTarget.setPointerCapture(event.pointerId)
  resizeStart = { pointerId: event.pointerId, y: event.clientY, height: thread.value?.clientHeight ?? historyHeight.value }
}

function resizeHistory(event: PointerEvent): void {
  if (resizeStart?.pointerId === event.pointerId)
    setHistoryHeight(resizeStart.height + resizeStart.y - event.clientY)
}

function resizeHistoryWithKeyboard(event: KeyboardEvent): void {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')
    return
  event.preventDefault()
  setHistoryHeight((thread.value?.clientHeight ?? historyHeight.value) + (event.key === 'ArrowUp' ? 24 : -24))
}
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
    return props.phone ? (zh.value ? '未连接' : 'Offline') : (zh.value ? '未连接工作区' : 'Workspace disconnected')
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
  if (!response.ok) {
    const body = await response.json() as { error?: { message: string } }
    throw new Error(body.error?.message || (zh.value ? '本地服务请求失败。' : 'The local service request failed.'))
  }
  if (!response.body || !response.headers.get('content-type')?.includes(WORKSPACE_STREAM_TYPE))
    throw new Error(zh.value ? '本地服务没有返回有效的对话内容。' : 'The service did not return a valid conversation stream.')
  let result: StudioEditProposal | undefined
  for await (const event of readAssistantEvents<StudioProposalEvent>(response.body)) {
    if (event.type === 'error')
      throw new Error(event.message)
    if (event.type === 'progress' && event.stage === 'changes')
      turn.changes = event.count
    if (event.type === 'proposal')
      result = event.data
  }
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
  historyOpen.value = true
  emit('request')
  const turn = turns.value.at(-1)!
  message.value = ''
  error.value = ''
  revealLatest()
  try {
    const response = await fetch(`${workspace.value}${WORKSPACE_API_PATH}/ai/propose`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': WORKSPACE_STREAM_TYPE, [WORKSPACE_REQUEST_HEADER]: '1' },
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
watch(() => props.compact, () => input.value?.resizeTextarea(), { flush: 'post' })
watch(historyOpen, (open) => {
  if (open)
    revealLatest()
})
onMounted(() => {
  restoreHistory()
  void connect()
  revealLatest()
})
onBeforeUnmount(() => activeRequest?.abort())
</script>

<template>
  <aside class="studio-assistant" :data-phone="props.phone" :aria-labelledby="headingId">
    <div
      v-if="historyOpen"
      class="studio-agent-resizer"
      role="separator"
      tabindex="0"
      aria-orientation="horizontal"
      :aria-label="zh ? '调整对话区域高度' : 'Resize Agent conversation'"
      :title="zh ? '拖动调整对话区域高度' : 'Drag to resize the conversation'"
      :aria-controls="`${headingId}-history`"
      :aria-valuenow="historyHeight"
      :aria-valuemin="80"
      :aria-valuemax="480"
      @pointerdown="startHistoryResize"
      @pointermove="resizeHistory"
      @lostpointercapture="resizeStart = undefined"
      @keydown="resizeHistoryWithKeyboard"
    />
    <h2 :id="headingId" class="sr-only">
      Agent
    </h2>

    <div v-show="historyOpen" :id="`${headingId}-history`" ref="thread" class="studio-agent-thread" role="log" :aria-label="zh ? 'Agent 对话记录' : 'Agent conversation'" aria-live="polite" :style="{ height: `${historyHeight}px` }">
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

    <footer class="studio-agent-footer">
      <p v-if="error || frameError" class="studio-agent-error" role="alert">
        {{ error || frameError }}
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
          :autosize="{ minRows: props.compact ? 1 : 2, maxRows: props.compact ? 3 : 5 }"
          maxlength="8000"
          resize="none"
          @keydown="onComposerKeydown"
        />
        <div class="studio-agent-composer__controls">
          <div class="studio-agent-composer__context">
            <WorkbenchCommandHint detached :label="zh ? '附加上下文' : 'Attached context'">
              <ElDropdown trigger="click" placement="top-start" append-to="#workbench-overlays" @command="scope = $event">
                <button type="button" class="studio-agent-tool studio-agent-context-trigger" :aria-label="zh ? '附加上下文' : 'Attached context'">
                  <Plus :size="17" aria-hidden="true" />
                  <span>{{ contextLabel }}</span>
                </button>
                <template #dropdown>
                  <ElDropdownMenu>
                    <ElDropdownItem command="page">
                      <File :size="15" aria-hidden="true" />
                      {{ zh ? '当前页面' : 'Current page' }}
                      <Check v-if="scope === 'page' || !targetNames.length" :size="14" aria-hidden="true" />
                    </ElDropdownItem>
                    <ElDropdownItem v-if="targetNames.length" command="selection">
                      <Scan :size="15" aria-hidden="true" />
                      {{ zh ? '选中组件' : 'Selected components' }}
                      <Check v-if="scope === 'selection'" :size="14" aria-hidden="true" />
                    </ElDropdownItem>
                  </ElDropdownMenu>
                </template>
              </ElDropdown>
            </WorkbenchCommandHint>
            <WorkbenchCommandHint :label="zh ? '会话与进度' : 'Conversation and progress'">
              <button type="button" class="studio-agent-tool studio-agent-history" :aria-expanded="historyOpen" :aria-controls="`${headingId}-history`" :aria-label="zh ? '会话与进度' : 'Conversation and progress'" @click="historyOpen = !historyOpen">
                <ChevronDown v-if="historyOpen" :size="17" aria-hidden="true" />
                <History v-else :size="17" aria-hidden="true" />
              </button>
            </WorkbenchCommandHint>
          </div>
          <div class="studio-agent-composer__submit">
            <WorkbenchCommandHint v-if="!connecting && !status?.configured" :label="zh ? '重新连接本地工作区' : 'Reconnect to the local workspace'">
              <button type="button" class="studio-agent-tool studio-agent-status" :aria-label="zh ? '重新连接' : 'Reconnect'" @click="connect">
                <RefreshCw :size="14" aria-hidden="true" />
                <span role="status">{{ connectionText }}</span>
              </button>
            </WorkbenchCommandHint>
            <span v-else class="studio-agent-status" role="status" :title="connectionText">
              <LoaderCircle v-if="generating || connecting" :size="15" aria-hidden="true" class="studio-agent-spinner" />
              <span>{{ generating ? (zh ? '执行中' : 'Working') : connectionText }}</span>
            </span>
            <WorkbenchCommandHint v-if="generating" :label="zh ? '停止' : 'Stop'">
              <button type="button" class="studio-agent-send" :aria-label="zh ? '停止' : 'Stop'" @click="activeRequest?.abort()">
                <Square :size="14" aria-hidden="true" />
              </button>
            </WorkbenchCommandHint>
            <ControlHint v-else :reason="sendReason">
              <button type="submit" class="studio-agent-send" :disabled="Boolean(sendReason)" :aria-label="zh ? '发送' : 'Send'" :title="zh ? '发送' : 'Send'">
                <ArrowUp :size="20" aria-hidden="true" />
              </button>
            </ControlHint>
          </div>
        </div>
      </form>
    </footer>
  </aside>

  <Teleport v-if="props.reviewTarget && frames.length" :to="props.reviewTarget">
    <StudioProposalReview v-model:viewport="reviewViewport" :frames="frames" :open="reviewOpen" :locale="zh ? 'zh-CN' : 'en-US'" @close="closeReview" @error="frameError = $event" />
  </Teleport>
</template>

<style scoped>
@reference "../../styles/tailwind.css";

.studio-assistant {
  position: relative;
  display: grid;
  min-height: 0;
  grid-template-rows: minmax(0, auto) auto;
  background: var(--wb-surface);
}

.studio-agent-resizer {
  position: absolute;
  z-index: 1;
  inset: -7px 0 auto;
  height: 14px;
  display: grid;
  place-items: center;
  cursor: ns-resize;
  touch-action: none;
}

.studio-agent-resizer::after {
  width: 32px;
  height: 3px;
  border-radius: 3px;
  background: var(--wb-control-border);
  content: '';
}

.studio-agent-resizer:is(:hover, :focus-visible)::after {
  background: var(--wb-accent);
}

.studio-assistant :is(h2, h3, p) {
  @apply m-0;
}

.studio-agent-empty h3 {
  color: var(--wb-text-strong);
  font-size: 13px;
  font-weight: 650;
}

.studio-agent-status {
  display: flex;
  min-width: 0;
  @apply gap-1;
  align-items: center;
  color: var(--wb-muted);
  font-size: 12px;
  white-space: nowrap;
}

.studio-agent-status span {
  overflow: hidden;
  text-overflow: ellipsis;
}

.studio-agent-status svg { flex: none; }

@media (prefers-reduced-motion: no-preference) {
  .studio-agent-spinner { animation: studio-agent-spinner 1s linear infinite; }
}

@keyframes studio-agent-spinner { to { transform: rotate(360deg); } }

.studio-agent-thread {
  min-height: 0;
  @apply py-4 px-3;
  overflow: auto;
  overscroll-behavior: contain;
}

.studio-assistant .studio-agent-thread {
  width: min(100%, 980px);
  max-height: min(480px, 47dvh, calc(var(--wb-visible-height, 100dvh) * .44));
  @apply mx-auto;
}

.studio-assistant[data-phone='true'] .studio-agent-tool,
.studio-assistant[data-phone='true'] .studio-agent-send {
  min-height: 40px;
}

.studio-assistant[data-phone='true'] .studio-agent-send {
  width: 40px;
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

.studio-assistant .studio-agent-footer {
  width: min(100%, 980px);
  @apply mx-auto;
  border: 0;
}

@media (max-width: 480px) {
  .studio-assistant .studio-agent-footer { @apply p-2; }
}

.studio-agent-error {
  color: var(--wb-muted);
  font-size: 12px;
  line-height: 1.5;
}

.studio-agent-error { color: var(--wb-danger); }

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

.studio-agent-text-action:disabled { color: var(--wb-disabled); cursor: default; }

.studio-agent-composer {
  display: grid;
  @apply gap-2 py-2 px-3;
  border: 1px solid var(--wb-separator);
  border-radius: 16px;
  background: var(--wb-surface-raised);
}

.studio-agent-composer:focus-within { border-color: var(--wb-accent); }

@media (height <= 480px) {
  .studio-assistant .studio-agent-footer { @apply py-1; }
  .studio-agent-composer { @apply gap-1 py-1; }
}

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
  font-size: 14px;
  line-height: 1.5;
}

.studio-agent-composer :deep(.el-textarea__inner:is(:focus, :hover)) { box-shadow: none; }
.studio-agent-composer :deep(.el-textarea__inner::placeholder) { color: var(--wb-muted); }

.studio-agent-composer__controls,
.studio-agent-proposal__actions {
  display: flex;
  min-width: 0;
  @apply gap-2;
  align-items: center;
  justify-content: space-between;
}

.studio-agent-composer__context,
.studio-agent-composer__submit {
  display: flex;
  min-width: 0;
  @apply gap-1;
  align-items: center;
}

.studio-agent-composer__submit { flex-shrink: 0; }
.studio-agent-composer__context :deep(.el-dropdown) { min-width: 0; }

.studio-agent-tool {
  display: flex;
  min-width: 32px;
  height: 32px;
  @apply gap-1 px-2;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 6px;
  color: var(--wb-muted);
  background: transparent;
  font-size: 12px;
  cursor: pointer;
}

.studio-agent-tool:hover,
.studio-agent-tool[aria-expanded='true'] {
  color: var(--wb-text-strong);
  background: var(--wb-hover);
}

.studio-agent-context-trigger { max-width: min(28vw, 235px); }
.studio-agent-context-trigger svg { flex: none; }
.studio-agent-context-trigger span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.studio-agent-send {
  display: grid;
  width: 36px;
  height: 36px;
  flex: none;
  place-items: center;
  border: 0;
  border-radius: 50%;
  color: var(--wb-surface);
  background: var(--wb-text-strong);
  cursor: pointer;
}

@media (max-width: 480px) {
  .studio-agent-status { max-width: 21vw; }
  .studio-agent-composer :deep(.el-textarea__inner) { font-size: 16px; }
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
</style>
