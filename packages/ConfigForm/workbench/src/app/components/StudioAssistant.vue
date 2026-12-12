<script setup lang="ts">
import type { ChatAnnotation, ChatDraft, ChatHistorySummary, ChatModelChoice, ChatModelProfile, ChatReference, ChatWorkspaceLayout } from '@moluoxixi/ai-chat'
import type { DesignerLocaleOptions } from '@moluoxixi/config-form-designer'
import type { ProjectDocument, ProjectOperation, ProjectRepository, ReadonlyProjectDocument } from '@moluoxixi/config-form-model'
import type { AssistantStatus, StudioEditProposal, StudioLayerChatTarget, StudioProposalEvent, StudioProposalGuidance } from '@moluoxixi/config-form-studio/client'
import type { PreviewViewport } from '../../studio'
import type { AgentApprovalMode } from '../types'
import type { RevisionPreviewCapture } from '../types/revision-preview'
import type { AgentRequest, AgentRun, AgentTurn } from './StudioAssistant/types'
import { Check, File, GitCompareArrows, LoaderCircle, LocateFixed, MessageSquarePlus, MessageSquareText, Plus, RefreshCw, Scan, Settings2, Sparkles } from '@lucide/vue'
import { applyChatProgress, buildChatHistory, ChatAnnotations, ChatApprovalPicker, ChatComposer, ChatHistory, ChatModelPicker, ChatQueue, ChatThread, ChatWorkspace, finishChatProgress, readChatEvents, useChatQueue, useChatSessions } from '@moluoxixi/ai-chat'
import { WORKSPACE_API_PATH, WORKSPACE_STREAM_TYPE, workspaceRequest, workspaceRequestHeaders } from '@moluoxixi/config-form-studio/client'
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import ControlHint from '../../components/ControlHint.vue'
import WorkbenchCommandHint from '../../components/WorkbenchCommandHint/index.vue'
import { provideRuntimeResourceUrls } from '../../runtime-host'
import { createConversationStorage, useWorkspaceStorage } from '../../storage'
import { cloneWorkbenchJson } from '../../utils'
import { discoverWorkspaceUrl } from '../services'
import { agentApprovalChoices, canAutoApplyAgentProposal } from '../services/agent-approval'
import { prepareRevisionPreview } from '../services/revision-preview'
import ModelSetupDialog from './ModelSetupDialog.vue'
import '@moluoxixi/ai-chat/style.css'

type ElementAnnotation = ChatAnnotation<StudioLayerChatTarget>
type LayerReference = ChatReference<StudioLayerChatTarget>

type AnnotationAnchor = Pick<HTMLElement, 'getBoundingClientRect'> & { focus?: HTMLElement['focus'] }
interface PendingProposal {
  result: StudioEditProposal
  turn: AgentTurn
  version: number
  target: string
}

const props = defineProps<{
  busy?: boolean
  approvalMode: AgentApprovalMode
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
  comparisonCover?: boolean
  layout: ChatWorkspaceLayout
  collapsed: boolean
  annotating?: boolean
  annotationReason?: string
  breakpoint: PreviewViewport
  apply: (operations: ProjectOperation[], editVersion: number, surfaceId: string) => string | undefined
  undo: () => boolean
}>()
const emit = defineEmits<{
  'request': []
  'review': []
  'review-open': [open: boolean]
  'annotate': []
  'draft': [capture: RevisionPreviewCapture | undefined]
  'locate': [target: StudioLayerChatTarget, annotationId?: string]
  'update:layout': [layout: ChatWorkspaceLayout]
  'update:collapsed': [collapsed: boolean]
  'update:approvalMode': [mode: AgentApprovalMode]
}>()
const StudioAnnotationEditor = defineAsyncComponent(() => import('./StudioAssistant/components').then(module => module.StudioAnnotationEditor))
const StudioAgentApproval = defineAsyncComponent(() => import('./StudioAssistant/components').then(module => module.StudioAgentApproval))
const StudioProposalReview = defineAsyncComponent(() => import('./StudioAssistant/components').then(module => module.StudioProposalReview))
const zh = computed(() => props.locale?.locale === 'zh-CN')
const approvalChoices = computed(() => agentApprovalChoices(zh.value))
const pendingReviewLabel = computed(() => zh.value ? '查看待批准提案' : 'Open pending proposal')
const annotationLabel = computed(() => {
  if (props.annotating)
    return zh.value ? '退出批注模式' : 'Exit annotation mode'
  if (props.mode !== 'edit')
    return zh.value ? '批注预览' : 'Annotate preview'
  return zh.value ? '批注画布' : 'Annotate canvas'
})
const workspace = ref<string>()
const status = ref<AssistantStatus>()
const connecting = ref(true)
const showModelSetup = ref(false)
const modelProfiles = shallowRef<ChatModelProfile[]>([])
const modelChoice = ref<ChatModelChoice>()
const loadingModels = ref(false)
const scope = ref<'selection' | 'page'>('selection')
const chat = useTemplateRef<InstanceType<typeof ChatWorkspace>>('chat')
const input = useTemplateRef<InstanceType<typeof ChatComposer>>('input')
const thread = useTemplateRef<{ scrollToLatest: () => void }>('thread')
let reviewTrigger: HTMLElement | undefined
const annotationEditor = shallowRef<{ note: ElementAnnotation, anchor: AnnotationAnchor, editing: boolean, above?: boolean }>()
const annotationSurfaceId = ref<string>()
const error = ref('')
const frameError = ref('')
const proposal = shallowRef<PendingProposal>()
const reviewOpen = ref(false)
const reviewed = ref(false)
const reviewViewport = ref<'desktop' | 'mobile'>('desktop')
const reviewSurfaceId = ref<string>()
const removalAccepted = ref(false)
const frames = shallowRef<RevisionPreviewCapture[]>([])
const frameDocuments = shallowRef<ProjectDocument[]>([])
const readyToSteer = ref<string>()
const storageError = ref(false)
const concurrentHistory = ref(false)
const storage = useWorkspaceStorage()
const conversations = useChatSessions<AgentTurn, ChatDraft<StudioLayerChatTarget>, AgentRequest>({
  key: props.document.id,
  newDraft: () => ({ text: '', attachments: [], references: [], annotations: [] }),
  storage: createConversationStorage(storage.ensureStorage, (key) => {
    if (key === props.document.id)
      concurrentHistory.value = true
  }),
  onStorageError: () => storageError.value = true,
})
const turns = computed(() => conversations.current.value.turns)
const composer = computed(() => conversations.current.value.draft)
const message = computed({ get: () => composer.value.text, set: value => composer.value.text = value })
const annotations = computed({ get: () => composer.value.annotations, set: value => composer.value.annotations = value })
const sessionItems = computed(() => conversations.sessions.value.map((item) => {
  const isCopy = 'conflictCopy' in item && item.conflictCopy
  // Copies often share the opening prompt. Show the edit that distinguishes each one.
  const draftText = item.draft.text?.trim()
  const title = (isCopy ? draftText || item.turns.at(-1)?.prompt.trim() : '')
    || item.turns[0]?.prompt.trim() || item.turns[0]?.target || draftText || (zh.value ? '新会话' : 'New conversation')
  const prefix = isCopy ? (zh.value ? '会话副本 · ' : 'Concurrent copy · ') : ''
  return { id: item.id, title: prefix + title.slice(0, 90), archived: item.archived }
}))
let saveTimer: ReturnType<typeof setTimeout> | undefined

function focus(): void {
  input.value?.focus()
}

function componentLabel(surfaceId: string, nodeId: string): string | undefined {
  const nodes = props.document.surfacesById[surfaceId]?.graph.nodesById
  if (!nodes || !Object.hasOwn(nodes, nodeId))
    return undefined
  const node = nodes[nodeId]!
  if (node.kind === 'field')
    return node.label || node.field
  return typeof node.props.text === 'string' && node.props.text.trim() ? node.props.text : node.component
}

function annotationNodeIds(target: StudioLayerChatTarget): string[] {
  return [target.nodeId, ...(target.relatedNodeIds ?? [])]
}

function openAnnotation(target: StudioLayerChatTarget, anchor: AnnotationAnchor): void {
  const ids = annotationNodeIds(target)
  if (ids.length > 100) {
    error.value = zh.value ? '一次最多可以批注 100 个组件，请缩小选区。' : 'Select up to 100 elements for one annotation.'
    emit('update:collapsed', false)
    return
  }
  const first = componentLabel(target.surfaceId, target.nodeId)
  if (!first)
    return
  const label = ids.length === 1 ? first : (zh.value ? `${ids.length} 个组件` : `${ids.length} elements`)
  const unsaved = composer.value.annotationEdits?.find(({ target: prior, id }) => prior.surfaceId === target.surfaceId
    && !annotations.value.some(note => note.id === id)
    && annotationNodeIds(prior).length === ids.length
    && annotationNodeIds(prior).every(nodeId => ids.includes(nodeId)))
  const note = unsaved ?? { id: crypto.randomUUID(), target, label, text: '' }
  annotationEditor.value = { note, anchor, editing: false }
}

function editCanvasAnnotation(id: string, anchor: AnnotationAnchor, above?: boolean): void {
  const note = annotations.value.find(item => item.id === id)
  if (note)
    annotationEditor.value = { note: composer.value.annotationEdits?.find(item => item.id === id) ?? note, anchor, editing: true, above }
}

function clearAnnotationDraft(id: string): void {
  if (composer.value.annotationEdits?.some(note => note.id === id))
    composer.value.annotationEdits = composer.value.annotationEdits.filter(note => note.id !== id)
}

function saveAnnotationDraft(text: string): void {
  const note = annotationEditor.value?.note
  if (!note)
    return
  const other = composer.value.annotationEdits?.filter(item => item.id !== note.id) ?? []
  composer.value.annotationEdits = [...other, { ...note, text }]
}

function closeAnnotation(restoreFocus = true): void {
  const anchor = annotationEditor.value?.anchor
  annotationEditor.value = undefined
  if (restoreFocus)
    anchor?.focus?.({ preventScroll: true })
}

function closeAnnotationEditor(reason: 'cancel' | 'dismiss'): void {
  if (reason === 'cancel' && annotationEditor.value)
    clearAnnotationDraft(annotationEditor.value.note.id)
  closeAnnotation()
}

function saveAnnotation(text: string): void {
  const editor = annotationEditor.value
  if (!editor)
    return
  const { note, editing } = editor
  const next = { ...note, text }
  annotations.value = editing
    ? annotations.value.map(annotation => annotation.id === note.id ? next : annotation)
    : [...annotations.value, next]
  clearAnnotationDraft(note.id)
  annotationSurfaceId.value = note.target.surfaceId
  closeAnnotation()
  emit('update:collapsed', false)
}

function advanceAnnotationPage(): void {
  if (!annotations.value.some(note => note.target.surfaceId === annotationSurfaceId.value))
    annotationSurfaceId.value = annotations.value[0]?.target.surfaceId
}

function removeAnnotation(note: ElementAnnotation): void {
  annotations.value = annotations.value.filter(annotation => annotation.id !== note.id)
  clearAnnotationDraft(note.id)
  if (annotationEditor.value?.note.id === note.id)
    closeAnnotation(false)
  advanceAnnotationPage()
  void nextTick(focus)
}

defineExpose({
  openAnnotation,
  editCanvasAnnotation,
  dismissAnnotation: () => closeAnnotation(false),
  annotationMarkers: () => annotations.value.map((note, index) => ({ ...note, number: index + 1 })),
})

provideRuntimeResourceUrls(() => frameDocuments.value, props.readEmbedded, cause => frameError.value = (cause as Error).message)

const targetSurfaceId = computed(() => annotationSurfaceId.value ?? props.surfaceId)
const currentSurface = computed(() => props.document.surfacesById[targetSurfaceId.value])
const currentPageName = computed(() => currentSurface.value?.name ?? props.document.name)
const starter = computed(() => {
  if (currentSurface.value?.graph.root.length) {
    return zh.value
      ? { label: '优化手机布局', prompt: '帮我检查这个页面在手机上的显示，优化布局和间距，保留现有内容与交互。' }
      : { label: 'Improve mobile layout', prompt: 'Improve the mobile layout and spacing of this page while keeping its content and interactions.' }
  }
  return zh.value
    ? { label: '生成客户管理页', prompt: '帮我生成一个现代化的 CRM 客户管理页面。' }
    : { label: 'Design a customer management page', prompt: 'Design a modern CRM page for managing customers.' }
})

function useStarter(): void {
  if (!message.value.trim())
    message.value = starter.value.prompt
  focus()
}

const sessionTitle = computed(() => turns.value[0] ? sessionItems.value.find(item => item.id === conversations.activeId.value)?.title : currentPageName.value)
const targetAnnotations = computed(() => annotations.value.filter(note => note.target.surfaceId === targetSurfaceId.value))
const annotationPages = computed(() => [...new Set(annotations.value.map(note => note.target.surfaceId))])
const annotationPageLabel = (note: ElementAnnotation) => note.target.surfaceId === targetSurfaceId.value ? undefined : props.document.surfacesById[note.target.surfaceId]?.name
const targetReferences = computed(() => composer.value.references.filter(item => item.target.surfaceId === targetSurfaceId.value))
const references = computed<LayerReference[]>(() => Object.keys(currentSurface.value?.graph.nodesById ?? {}).map(nodeId => ({
  id: `${targetSurfaceId.value}:${nodeId}`,
  label: componentLabel(targetSurfaceId.value, nodeId) ?? nodeId,
  target: { surfaceId: targetSurfaceId.value, nodeId },
})))
const targetIds = computed(() => targetAnnotations.value.length
  ? [...new Set(targetAnnotations.value.flatMap(note => annotationNodeIds(note.target)))]
  : props.selectedIds.filter(nodeId => Boolean(componentLabel(targetSurfaceId.value, nodeId))))
const targetNames = computed(() => targetIds.value.map(nodeId => componentLabel(targetSurfaceId.value, nodeId)).filter(Boolean))
const annotationCount = computed(() => zh.value
  ? `${targetAnnotations.value.length} 条批注`
  : `${targetAnnotations.value.length} ${targetAnnotations.value.length === 1 ? 'annotation' : 'annotations'}`)
const requestText = computed(() => message.value.trim())
const currentModel = computed(() => {
  const profile = modelProfiles.value.find(item => item.id === modelChoice.value?.profile) ?? modelProfiles.value[0]
  return profile?.models.find(item => item.id === modelChoice.value?.model) ?? profile?.models[0]
})
const connectionReason = computed(() => {
  if (!conversations.ready.value)
    return zh.value ? '会话记录加载成功后可发送。' : 'Wait for the conversation history to load.'
  if (connecting.value)
    return zh.value ? '本地服务连接后可发送。' : 'Wait for the local connection.'
  if (!status.value?.configured)
    return zh.value ? '连接已配置模型的本地工作区后可发送。' : 'Open a local workspace with a configured model to send messages.'
  return undefined
})
const runBlockReason = computed(() => connectionReason.value
  || (proposal.value ? (zh.value ? '先批准或拒绝当前提案。' : 'Approve or reject the current proposal first.') : undefined)
  || (props.busy ? (zh.value ? '等当前页面操作完成后再发送。' : 'Wait for the current page operation to finish.') : undefined))
const queueEditingId = ref<string>()
const queueEditReason = computed(() => queueEditingId.value
  ? (zh.value ? '保存或取消编辑后，队列将继续。' : 'Save or cancel your edit to continue the queue.')
  : undefined)

function queuedTargetReason(request: AgentRequest): string | undefined {
  if (!props.document.surfacesById[request.surfaceId])
    return zh.value ? '待办指向的页面已删除。' : 'The page for this message was deleted.'
  if ([...request.selectedIds, ...[...request.input.annotations, ...request.input.references].flatMap(note => annotationNodeIds(note.target))].some(nodeId => !componentLabel(request.surfaceId, nodeId)))
    return zh.value ? '待办指向的组件已删除。' : 'An element for this message was deleted.'
  return undefined
}

const {
  pending,
  running,
  paused,
  steeringId,
  enqueue,
  remove: removeQueued,
  replace: replaceQueued,
  move: moveQueued,
  sendNow,
  stop,
  reset: resetQueue,
  snapshot: queueSnapshot,
} = useChatQueue<AgentRequest>({
  blockReason: () => runBlockReason.value || queueEditReason.value,
  targetReason: queuedTargetReason,
  execute: executeRequest,
  onError: value => error.value = value,
})
const generating = computed(() => Boolean(running.value))
const queuesOnSubmit = computed(() => generating.value || pending.value.length > 0 || Boolean(proposal.value || props.busy))
const queueStatus = computed(() => zh.value ? `${pending.value.length} 条待办` : `${pending.value.length} queued`)
const steerReason = computed(() => {
  if (queueEditReason.value)
    return queueEditReason.value
  if (steeringId.value)
    return zh.value ? '正在提交引导，请稍候。' : 'Wait for the guidance to be sent.'
  if (!running.value || running.value.controller.signal.aborted)
    return zh.value ? 'Agent 执行任务时可引导。' : 'You can steer Agent while it is working.'
  if (readyToSteer.value !== running.value.id)
    return zh.value ? '等任务连接模型后可引导。' : 'Wait for the task to connect to the model.'
  return undefined
})
function steerTargetReason(surfaceId: string): string | undefined {
  if (running.value && running.value.request.surfaceId !== surfaceId)
    return zh.value ? '这条消息属于其他页面，可以排队或单独发送。' : 'This message belongs to another page. Queue it or send it separately.'
  return undefined
}
const composerSteering = computed(() => ({ reason: steerReason.value || steerTargetReason(targetSurfaceId.value) }))
const sendNowReason = computed(() => queueEditReason.value || (steeringId.value
  ? (zh.value ? '引导发送后可立即发送。' : 'Wait for the guidance to be sent.')
  : runBlockReason.value))
const queuePauseReason = computed(() => queueEditReason.value || runBlockReason.value || (pending.value[0] && queuedTargetReason(pending.value[0])))
const afterFrame = computed(() => frames.value.at(-1))
const contextLabel = computed(() => {
  if (targetAnnotations.value.length)
    return `${currentPageName.value} · ${annotationCount.value}`
  return scope.value === 'selection' && targetNames.value.length ? targetNames.value.join(', ') : currentPageName.value
})
const draft = computed(() => proposal.value?.result)

function proposalSurfaceId(operation: ProjectOperation): string | undefined {
  if ('surfaceId' in operation)
    return operation.surfaceId
  if (operation.type === 'surface.add' || operation.type === 'surface.copy')
    return operation.surface.id
}

const reviewSurfaces = computed(() => {
  const result = draft.value
  if (!result)
    return []
  const ids = new Set(result.operations.map(proposalSurfaceId))
  return result.document.surfaceOrder.filter(id => ids.has(id)).map(id => ({ id, name: result.document.surfacesById[id]!.name }))
})
const proposalChanges = computed(() => {
  const labels: Record<string, readonly [string, string]> = {
    'node.insert': ['新增组件', 'Add element'],
    'node.move': ['移动组件', 'Move element'],
    'node.props': ['修改组件属性', 'Edit element properties'],
    'node.placement': ['调整布局', 'Adjust layout'],
    'node.settings': ['修改组件设置', 'Edit element settings'],
    'node.remove': ['移除组件', 'Remove element'],
    'surface.form': ['调整表单', 'Edit form'],
    'surface.add': ['新增页面或浮层', 'Add a page or overlay'],
    'surface.props': ['修改页面属性', 'Edit page properties'],
    'surface.interactions': ['调整交互', 'Edit interactions'],
    'surface.presentation': ['调整呈现方式', 'Edit presentation'],
    'surface.rename': ['重命名页面', 'Rename page'],
  }
  return [...new Set(draft.value?.operations.map((operation) => {
    const action = labels[operation.type]?.[zh.value ? 0 : 1] ?? (zh.value ? '修改项目' : 'Update project')
    const id = proposalSurfaceId(operation)
    const surfaceName = id ? draft.value?.document.surfacesById[id]?.name : undefined
    const target = 'nodeId' in operation
      ? componentLabel(operation.surfaceId, operation.nodeId)
      : 'subgraph' in operation
        ? Object.values(operation.subgraph.nodesById)[0]?.component
        : undefined
    return [action, ...(reviewSurfaces.value.length > 1 || !target ? [surfaceName] : []), target].filter(Boolean).join(' · ')
  }))]
})
const lastApplied = computed(() => turns.value.findLast(turn => turn.state === 'applied' && turn.appliedVersion !== undefined))
const collapsedStatus = computed(() => {
  if (generating.value)
    return [zh.value ? '执行中' : 'Working', pending.value.length ? queueStatus.value : ''].filter(Boolean).join(' · ')
  if (proposal.value)
    return [zh.value ? '待批准修改' : 'Review pending', pending.value.length ? queueStatus.value : ''].filter(Boolean).join(' · ')
  if (pending.value.length)
    return queueStatus.value
  if (targetAnnotations.value.length)
    return annotationCount.value
  return message.value.trim() ? (zh.value ? '有未发送草稿' : 'Unsent draft') : ''
})

function chooseContext(command: 'page' | 'selection' | { surfaceId: string }): void {
  if (typeof command === 'string')
    scope.value = command
  else
    annotationSurfaceId.value = command.surfaceId
}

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
  if (connectionReason.value)
    return connectionReason.value
  if ([...targetAnnotations.value, ...targetReferences.value].some(note => annotationNodeIds(note.target).some(id => !componentLabel(note.target.surfaceId, id))))
    return zh.value ? '移除对应组件已删除的批注后可发送。' : 'Remove annotations for deleted elements before sending.'
  if (requestText.value.length + targetAnnotations.value.reduce((size, item) => size + item.text.length, 0) > 8000 || targetAnnotations.value.length > 20)
    return zh.value ? '消息和批注合计超过 8000 字，请缩短或分批发送。' : 'The message and annotations exceed 8,000 characters. Shorten them or send them separately.'
  if (scope.value === 'selection' && targetIds.value.length > 100)
    return zh.value ? '减少目标组件，或切换到页面范围。' : 'Reduce the number of target elements or switch to page scope.'
  if (composer.value.attachments.some(item => item.mediaType.startsWith('image/')) && !currentModel.value?.images)
    return zh.value ? '切换到支持图片的模型，或移除图片后发送。' : 'Choose a model with image input or remove the images.'
  if (!requestText.value && !targetAnnotations.value.length && !targetReferences.value.length && !composer.value.attachments.length)
    return zh.value ? '输入修改要求后可发送。' : 'Describe a change to send a message.'
  return undefined
})
const reviewUnavailable = computed(() => !props.reviewTarget || !frames.value.length
  ? (zh.value ? '对照预览准备好后可以查看改动。' : 'Wait for the comparison to load before reviewing.')
  : undefined)
const applyReason = computed(() => {
  if (!proposal.value || !afterFrame.value)
    return zh.value ? '生成可预览的提案后可应用。' : 'Generate a previewable proposal first.'
  if (proposal.value.version !== props.editVersion)
    return zh.value ? '页面已变化，请拒绝并重新生成。' : 'The page changed. Reject this proposal and regenerate.'
  if (frameError.value || props.busy)
    return frameError.value || (zh.value ? '当前操作完成后可批准。' : 'Wait for the current operation to finish.')
  if (!reviewed.value)
    return zh.value ? '先查看改动再批准。' : 'Review the changes before approving them.'
  if (draft.value?.removed.length && !removalAccepted.value)
    return zh.value ? '确认移除清单后可批准。' : 'Confirm the listed removals first.'
  return undefined
})
const undoReason = computed(() => lastApplied.value?.appliedVersion === props.editVersion && !props.busy
  ? undefined
  : (zh.value ? '页面已有其他修改，请通过设计历史撤销。' : 'The page has other edits. Use the design history to undo.'))

async function saveHistory(): Promise<void> {
  clearTimeout(saveTimer)
  if (!conversations.ready.value)
    return
  const latest = turns.value.at(-1)
  const completedRun = latest && latest.id === running.value?.id
    && (latest.state === 'applied' || latest.state === 'done' || latest.state === 'draft')
  conversations.current.value.pending = completedRun ? pending.value : queueSnapshot()
  storageError.value = false
  await conversations.save()
}

function revealLatest(): void {
  void nextTick(() => thread.value?.scrollToLatest())
}

function scheduleHistorySave(): void {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(saveHistory, 250)
}

const switchSessionReason = computed(() => {
  if (!conversations.ready.value)
    return zh.value ? '会话记录加载后可操作。' : 'Wait for the conversation history to load.'
  if (generating.value || proposal.value)
    return zh.value ? '结束当前任务并处理提案后可管理会话。' : 'Finish the task and resolve its proposal to manage conversations.'
  return undefined
})

async function reloadHistory(): Promise<void> {
  const id = props.document.id
  await saveHistory()
  if (storageError.value || switchSessionReason.value || props.document.id !== id)
    return
  concurrentHistory.value = false
  await conversations.restore(id)
}

function updateConversations(update: () => void): boolean {
  if (switchSessionReason.value)
    return false
  const previous = conversations.current.value
  previous.pending = queueSnapshot()
  update()
  if (conversations.activeId.value !== previous.id) {
    closeAnnotation(false)
    error.value = ''
    restoreConversationState()
  }
  void saveHistory()
  return true
}

function changeConversation(id?: string): void {
  if (!updateConversations(() => id ? conversations.select(id) : conversations.create()))
    return
  if (id)
    chat.value?.showHistory()
  focus()
}

const modelPreferenceKey = () => `config-form.ai-chat.model:${workspace.value ?? 'browser'}`

function chooseModel(choice: ChatModelChoice): void {
  modelChoice.value = choice
  void storage.setPreference(modelPreferenceKey(), { ...choice }).catch(storage.reportPreferenceError)
}

async function refreshModels(force = false): Promise<void> {
  if (!workspace.value || !status.value?.profiles?.length || loadingModels.value)
    return
  loadingModels.value = true
  try {
    const profiles = await workspaceRequest<ChatModelProfile[]>(`${workspace.value}${WORKSPACE_API_PATH}/ai/models`, { refresh: force }, (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(8000) }), storage.adapter.value?.workspaceId)
    if (profiles.length)
      modelProfiles.value = profiles
    const saved = modelChoice.value ?? JSON.parse(storage.getItem(modelPreferenceKey()) ?? 'null') as ChatModelChoice | undefined
    const found = modelProfiles.value.find(item => item.id === saved?.profile)?.models.find(item => item.id === saved?.model)
    const first = modelProfiles.value[0]
    modelChoice.value = found && saved
      ? { profile: saved.profile, model: saved.model, ...(saved.reasoning && found.reasoning.includes(saved.reasoning) ? { reasoning: saved.reasoning } : {}) }
      : first?.models[0] ? { profile: first.id, model: first.models[0].id } : undefined
  }
  catch {
    if (force)
      error.value = zh.value ? '暂时无法刷新模型。可以继续使用已配置的模型。' : 'Could not refresh models. You can keep using the configured model.'
  }
  finally { loadingModels.value = false }
}

async function connect(): Promise<boolean> {
  connecting.value = true
  error.value = ''
  try {
    workspace.value = storage.adapter.value?.endpoint ?? await discoverWorkspaceUrl()
    status.value = workspace.value
      ? await workspaceRequest<AssistantStatus>(`${workspace.value}${WORKSPACE_API_PATH}/ai/status`, {}, (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(5000) }), storage.adapter.value?.workspaceId)
      : undefined
    modelProfiles.value = status.value?.profiles ?? []
    void refreshModels()
  }
  catch {
    status.value = undefined
    modelProfiles.value = []
    error.value = zh.value ? '本地服务未连接。启动后可重试。' : 'The local service is unreachable. Start it and retry.'
  }
  finally { connecting.value = false }
  return status.value?.configured === true
}

function clearDraft(): void {
  proposal.value = undefined
  reviewOpen.value = false
  reviewed.value = false
  reviewSurfaceId.value = undefined
  reviewTrigger = undefined
  frames.value = []
  frameDocuments.value = []
  frameError.value = ''
  removalAccepted.value = false
  emit('draft', undefined)
}

function discard(): void {
  if (proposal.value) {
    proposal.value.turn.state = 'discarded'
    proposal.value.turn.pendingProposal = undefined
  }
  clearDraft()
  saveHistory()
  void nextTick(focus)
}

function showReview(event: MouseEvent): void {
  if (reviewUnavailable.value)
    return
  if (event.currentTarget instanceof HTMLElement)
    reviewTrigger = event.currentTarget
  frameError.value = ''
  reviewOpen.value = true
  emit('review')
}

function closeReview(): void {
  reviewOpen.value = false
  emit('request')
  void nextTick(() => reviewTrigger?.focus())
}

function toGuidance(request: AgentRequest): StudioProposalGuidance {
  return {
    id: request.id,
    message: [request.message, ...request.guidance.map(note => note.message)].join('\n'),
    annotations: [...request.input.annotations, ...request.guidance.flatMap(note => note.annotations ?? [])],
    references: [...request.input.references, ...request.guidance.flatMap(note => note.references ?? [])],
    attachments: [...request.input.attachments, ...request.guidance.flatMap(note => note.attachments ?? [])],
  }
}

function recordGuidance(run: AgentRun, request: AgentRequest): void {
  const turn = turns.value.find(item => item.id === run.id)
  if (!turn || !pending.value.includes(request))
    return
  run.request.guidance.push(toGuidance(request))
  turn.guidance = [...(turn.guidance ?? []), { id: request.id, transcript: request.transcript }]
  removeQueued(request)
  scheduleHistorySave()
}

async function steer(request: AgentRequest): Promise<void> {
  const run = running.value
  if (steerReason.value || !run || steerTargetReason(request.surfaceId) || queuedTargetReason(request))
    return
  steeringId.value = request.id
  error.value = ''
  try {
    await workspaceRequest(`${workspace.value}${WORKSPACE_API_PATH}/ai/propose/steer`, {
      runId: run.id,
      ...toGuidance(request),
    }, (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(8000) }), storage.adapter.value?.workspaceId)
    recordGuidance(run, request)
  }
  catch (cause) {
    if (steeringId.value === request.id && pending.value.includes(request)) {
      error.value = zh.value ? '引导未发送，消息仍在待办中。' : 'Guidance could not be sent. The message is still queued.'
      if ((cause as { code?: string })?.code === 'AI_GUIDANCE_LIMIT')
        error.value = zh.value ? '当前任务的引导已达上限，消息仍在待办中。' : 'This task has reached its guidance limit. The message is still queued.'
    }
  }
  finally {
    if (steeringId.value === request.id)
      steeringId.value = undefined
  }
}

function proposalFailure(failure?: { code?: string, message?: string }, status?: number): string {
  if (failure?.code === 'AI_QUOTA')
    return zh.value ? '模型额度不足。请检查服务商账户的余额和用量上限，或切换可用模型。' : 'Model quota exhausted. Check your provider balance and spending limit, or switch models.'
  if (failure?.code === 'AI_RATE_LIMIT')
    return zh.value ? '模型请求过于频繁。请稍后重试。' : 'Too many requests. Try again shortly.'
  if (status === 429 || failure?.code === 'AI_LIMIT_UNKNOWN')
    return zh.value ? '服务商限制了本次请求，未说明具体原因。请检查额度和请求频率。' : 'The provider did not specify which limit was reached. Check your quota and request rate.'
  return failure?.message || (zh.value ? '本地服务请求失败。' : 'The local service request failed.')
}

async function readProposal(response: Response, run: AgentRun, turn: AgentTurn, saveSummary: (summary: ChatHistorySummary) => Promise<void>): Promise<StudioEditProposal> {
  if (!response.ok) {
    const body = await response.json().catch(() => undefined)
    throw new Error(proposalFailure(body?.error, response.status))
  }
  if (!response.body || !response.headers.get('content-type')?.includes(WORKSPACE_STREAM_TYPE))
    throw new Error(zh.value ? '本地服务没有返回有效的对话内容。' : 'The service did not return a valid conversation stream.')
  readyToSteer.value = run.id
  let result: StudioEditProposal | undefined
  for await (const event of readChatEvents<StudioProposalEvent>(response.body)) {
    run.controller.signal.throwIfAborted()
    if (event.type === 'error')
      throw new Error(proposalFailure(event))
    if (event.type === 'progress' && event.stage === 'changes')
      turn.changes = event.count
    if (event.type === 'guidance') {
      for (const item of pending.value.filter(request => event.ids.includes(request.id)))
        recordGuidance(run, item)
    }
    if (event.type === 'proposal')
      result = event.data
    if (event.type === 'history-summary')
      await saveSummary(event.summary)
    if (event.type === 'task' && zh.value) {
      const labels: Record<string, string> = { context: '读取页面与选中组件', history: '整理较早对话', draft: '准备并校验改动' }
      event.task.label = labels[event.task.id] ?? event.task.label
    }
    if (event.type === 'delta' || event.type === 'reset-text' || event.type === 'tool' || event.type === 'task' || event.type === 'usage')
      applyChatProgress(turn, event)
  }
  if (!result)
    throw new Error(zh.value ? '对话中断，可以重新发送。' : 'The conversation was interrupted. Send the request again.')
  return result
}

function describeRequest(input: AgentRequest['input']): Pick<AgentRequest, 'message' | 'transcript'> {
  return {
    message: input.text || (zh.value ? '处理附带的批注、引用或附件。' : 'Use the attached notes, references or files.'),
    transcript: [input.text, ...input.annotations.map(note => `${note.label} · ${note.text}`), ...input.references.map(note => `@${note.label}`), ...input.attachments.map(file => file.name)].filter(Boolean).join('\n'),
  }
}

function editQueuedReason(request: AgentRequest, text: string): string | undefined {
  const input = request.input
  if (!text && !input.attachments.length && !input.references.length && !input.annotations.length)
    return zh.value ? '输入消息后可保存。' : 'Enter a message before saving.'
  if (text.length + input.annotations.reduce((size, note) => size + note.text.length, 0) > 8000)
    return zh.value ? '消息和批注合计超过 8000 字，请缩短后保存。' : 'Shorten the message to keep it and its annotations within 8,000 characters.'
  return undefined
}

function editQueuedRequest(request: AgentRequest, text: string): void {
  if (editQueuedReason(request, text))
    return
  const input = { ...request.input, text }
  replaceQueued(request, { ...request, ...describeRequest(input), input })
}

function submitRequest(mode: 'queue' | 'steer' = 'queue'): void {
  if (sendReason.value || (mode === 'steer' && composerSteering.value.reason))
    return
  if (!pending.value.length && !generating.value)
    paused.value = false
  const pendingAnnotations = targetAnnotations.value
  const pendingReferences = targetReferences.value
  const input = { text: requestText.value, attachments: composer.value.attachments.slice(), references: pendingReferences, annotations: pendingAnnotations }
  const request: AgentRequest = {
    id: crypto.randomUUID(),
    surfaceId: targetSurfaceId.value,
    selectedIds: scope.value === 'selection' ? targetIds.value : [],
    ...describeRequest(input),
    target: contextLabel.value,
    input,
    model: modelChoice.value,
    approvalMode: props.approvalMode,
    context: { mode: props.mode, breakpoint: props.breakpoint },
    guidance: [],
  }
  enqueue(request)
  if (pendingAnnotations.length) {
    annotations.value = annotations.value.filter(note => !pendingAnnotations.includes(note))
    for (const note of pendingAnnotations)
      clearAnnotationDraft(note.id)
    advanceAnnotationPage()
  }
  composer.value.references = composer.value.references.filter(note => !pendingReferences.includes(note))
  composer.value.attachments = []
  message.value = ''
  error.value = ''
  if (mode === 'steer')
    void steer(request)
}

function addReference(reference: ChatReference): void {
  const current = references.value.find(item => item.id === reference.id)
  if (current && composer.value.references.length < 50 && !composer.value.references.some(item => item.id === current.id))
    composer.value.references.push(current)
}

function locateReference(reference: ChatReference): void {
  const item = composer.value.references.find(candidate => candidate.id === reference.id)
  if (item)
    emit('locate', item.target)
}

function removeReference(reference: ChatReference): void {
  composer.value.references = composer.value.references.filter(item => item.id !== reference.id)
  focus()
}

function locateSentAnnotation(annotation: ChatAnnotation): void {
  const target = annotation.target
  if (target && typeof target === 'object' && 'surfaceId' in target && 'nodeId' in target
    && typeof target.surfaceId === 'string' && typeof target.nodeId === 'string') {
    const relatedNodeIds = 'relatedNodeIds' in target && Array.isArray(target.relatedNodeIds)
      ? target.relatedNodeIds.filter(value => typeof value === 'string')
      : undefined
    emit('locate', { surfaceId: target.surfaceId, nodeId: target.nodeId, relatedNodeIds })
  }
}

function canEditTurn(turn: AgentTurn): boolean {
  return Boolean(turn.prompt || turn.input) && !message.value && !composer.value.attachments.length && !composer.value.references.length && !annotations.value.length
}

function canRetryTurn(turn: AgentTurn): boolean {
  return Boolean(turn.request && turn.input && !generating.value && !runBlockReason.value
    && !queuedTargetReason({ ...turn.request, input: turn.input }))
}

function editTurn(turn: AgentTurn): void {
  if (turn.input) {
    conversations.current.value.draft = cloneWorkbenchJson(turn.input) as ChatDraft<StudioLayerChatTarget>
    annotationSurfaceId.value = turn.request?.surfaceId
  }
  else {
    message.value = turn.prompt
  }
  focus()
}

function retryTurn(turn: AgentTurn): void {
  if (!turn.request || !turn.input || runBlockReason.value)
    return
  const queued = pending.value.find(item => item.id === turn.request?.id)
  if (queued) {
    queued.model = modelChoice.value
    queued.approvalMode = props.approvalMode
    sendNow(queued)
    return
  }
  const request = cloneWorkbenchJson({ ...turn.request, input: turn.input, id: crypto.randomUUID(), model: modelChoice.value, approvalMode: props.approvalMode }) as AgentRequest
  if (!queuedTargetReason(request)) {
    enqueue(request)
    sendNow(request)
  }
}

function buildProposalFrames(pending: PendingProposal, document: ProjectDocument, target: string): void {
  const source = document.surfacesById[target] ? target : pending.turn.request?.surfaceId ?? props.surfaceId
  frames.value = [
    prepareRevisionPreview({ document, surfaceId: source, repositoryRevision: pending.version }),
    prepareRevisionPreview({ document: pending.result.document, surfaceId: target, repositoryRevision: pending.version + 1 }),
  ]
  reviewSurfaceId.value = target
  reviewed.value = false
  frameError.value = ''
}

function selectReviewSurface(id: string): void {
  const pending = proposal.value
  const before = frameDocuments.value[0]
  if (!pending || !before || id === reviewSurfaceId.value || !reviewSurfaces.value.some(surface => surface.id === id))
    return
  try {
    buildProposalFrames(pending, before, id)
  }
  catch (cause) {
    frameError.value = cause instanceof Error ? cause.message : String(cause)
  }
}

function installProposal(turn: AgentTurn, result: StudioEditProposal, document: ProjectDocument, version: number): void {
  const target = result.surfaceId || turn.request?.surfaceId || props.surfaceId
  const pending = { result, turn, version, target }
  buildProposalFrames(pending, document, target)
  frameDocuments.value = [document, result.document]
  proposal.value = pending
  turn.state = 'draft'
  emit('draft', afterFrame.value)
}

function restoreProposal(): void {
  const turn = turns.value.findLast(item => item.state === 'draft' && item.pendingProposal)
  const saved = turn?.pendingProposal
  if (!turn || !saved)
    return
  const document = cloneWorkbenchJson(props.document) as ProjectDocument
  if (JSON.stringify(document) !== saved.base) {
    turn.state = 'stopped'
    turn.pendingProposal = undefined
    turn.reply = zh.value ? '页面已变化。请重试以重新生成提案。' : 'The page changed. Retry to regenerate this proposal.'
    return
  }
  installProposal(turn, cloneWorkbenchJson(saved.result) as StudioEditProposal, document, props.editVersion)
}

function prioritizeRequest(request: AgentRequest): void {
  sendNow(request)
  focus()
}

function deleteRequest(request: AgentRequest): void {
  removeQueued(request)
  focus()
}

async function executeRequest(run: AgentRun): Promise<boolean> {
  const request = run.request
  const conversation = conversations.current.value
  const { history, historySummary } = buildChatHistory(conversation.turns, conversation.historySummary)
  const { input: requestInput, ...originalRequest } = request
  turns.value.push({
    id: run.id,
    prompt: requestInput.text || (requestInput.annotations.length || requestInput.references.length || requestInput.attachments.length ? '' : request.transcript),
    target: request.target,
    state: 'working',
    input: requestInput,
    request: originalRequest,
    ...(request.guidance.length ? { guidance: request.guidance.map(note => ({ id: note.id, transcript: note.message })) } : {}),
  })
  emit('request')
  const turn = turns.value.at(-1)!
  error.value = ''
  revealLatest()
  try {
    const snapshot = { document: cloneWorkbenchJson(props.document) as ProjectDocument, version: props.editVersion }
    const response = await fetch(`${workspace.value}${WORKSPACE_API_PATH}/ai/propose`, {
      method: 'POST',
      headers: { ...workspaceRequestHeaders(storage.adapter.value?.workspaceId), Accept: WORKSPACE_STREAM_TYPE },
      body: JSON.stringify({
        runId: run.id,
        document: snapshot.document,
        surfaceId: request.surfaceId,
        selectedIds: request.selectedIds,
        message: request.message,
        attachments: requestInput.attachments,
        annotations: requestInput.annotations,
        references: requestInput.references,
        model: request.model,
        guidance: request.guidance,
        history,
        historySummary,
        context: request.context,
      }),
      signal: AbortSignal.any([run.controller.signal, AbortSignal.timeout(135_000)]),
    })
    const next = await readProposal(response, run, turn, async (summary) => {
      if (conversations.current.value === conversation && props.editVersion === snapshot.version
        && history.some(entry => entry.id === summary.throughTurnId)) {
        conversation.historySummary = summary
        await saveHistory()
      }
    })
    run.controller.signal.throwIfAborted()
    turn.reply = next.explanation
    if (next.operations.length) {
      const mayApply = !props.busy && props.editVersion === snapshot.version && props.document.id === snapshot.document.id
        && canAutoApplyAgentProposal(request.approvalMode, props.approvalMode, next)
      if (mayApply && await commitProposal({ result: next, turn, version: snapshot.version, target: next.surfaceId || request.surfaceId }, true))
        return true
      installProposal(turn, next, snapshot.document, snapshot.version)
      turn.pendingProposal = { result: next, base: JSON.stringify(snapshot.document) }
    }
    else {
      turn.state = 'done'
    }
    return true
  }
  catch (cause) {
    if (running.value !== run)
      return false
    turn.state = run.interruption === 'prioritized' ? 'interrupted' : (run.controller.signal.aborted ? 'stopped' : 'error')
    if (turn.state === 'interrupted') {
      turn.reply = zh.value ? '已让位给立即发送的消息，原任务已回到待办。' : 'The selected message ran first. This task went back to the queue.'
    }
    else if (turn.state === 'stopped') {
      turn.reply = zh.value ? '任务已停止，消息仍在待办。' : 'Stopped. The message is still queued.'
    }
    else {
      turn.reply = cause instanceof Error && cause.name === 'TimeoutError'
        ? (zh.value ? '等待服务响应超时，可以重试。' : 'The service timed out. Retry this message.')
        : cause instanceof TypeError && /fetch|network/i.test(cause.message)
          ? (zh.value ? '连接中断，消息已保留。恢复连接后重试。' : 'The connection was interrupted. Your message is available to retry.')
          : cause instanceof Error ? cause.message : String(cause)
    }
    clearDraft()
    finishChatProgress(turn, turn.state === 'error' ? 'error' : 'stopped')
    return false
  }
  finally {
    if (readyToSteer.value === run.id)
      readyToSteer.value = undefined
    if (running.value === run)
      await saveHistory()
  }
}

async function commitProposal(pending: PendingProposal, automatic: boolean): Promise<boolean> {
  let reason: string | undefined
  try {
    reason = props.apply(pending.result.operations, pending.version, pending.target)
  }
  catch (cause) {
    reason = cause instanceof Error ? cause.message : (zh.value ? '应用提案失败。' : 'Could not apply the proposal.')
  }
  if (reason) {
    error.value = reason
    return false
  }
  pending.turn.state = 'applied'
  pending.turn.appliedAutomatically = automatic
  pending.turn.pendingProposal = undefined
  clearDraft()
  await nextTick()
  pending.turn.appliedVersion = props.editVersion
  if (!automatic)
    void saveHistory()
  return true
}

async function applyProposal(): Promise<void> {
  if (proposal.value && !applyReason.value && await commitProposal(proposal.value, false))
    focus()
}

function undoApplied(turn: AgentTurn): void {
  if (undoReason.value || !props.undo())
    return
  turn.state = 'reverted'
  const conversation = conversations.current.value
  const through = conversation.turns.findIndex(item => item.id === conversation.historySummary?.throughTurnId)
  if (through >= 0 && conversation.turns.indexOf(turn) <= through)
    delete conversation.historySummary
  saveHistory()
}

function turnLabel(turn: AgentTurn): string {
  switch (turn.state) {
    case 'working': return turn.changes
      ? (zh.value ? `已验证 ${turn.changes} 项修改` : `${turn.changes} changes validated`)
      : (zh.value ? '正在读取页面并处理要求…' : 'Reading the page and working on your request…')
    case 'draft': return zh.value ? '待批准' : 'Awaiting approval'
    case 'applied': return turn.appliedAutomatically
      ? (zh.value ? '已自动应用' : 'Applied automatically')
      : (zh.value ? '已应用' : 'Applied')
    case 'discarded': return zh.value ? '已拒绝' : 'Rejected'
    case 'reverted': return zh.value ? '已撤销' : 'Undone'
    case 'stopped': return zh.value ? '已停止' : 'Stopped'
    case 'interrupted': return zh.value ? '已回到待办' : 'Queued again'
    case 'error': return zh.value ? '执行失败' : 'Unable to finish'
    default: return ''
  }
}

function restoreConversationState(): void {
  queueEditingId.value = undefined
  resetQueue(conversations.current.value.pending)
  annotationSurfaceId.value = annotations.value[0]?.target.surfaceId
  restoreProposal()
  revealLatest()
}

watch(() => props.document.id, (id) => {
  void saveHistory()
  resetQueue()
  clearDraft()
  queueEditingId.value = undefined
  closeAnnotation(false)
  error.value = ''
  storageError.value = false
  concurrentHistory.value = false
  void conversations.restore(id)
})
watch(conversations.ready, (ready) => {
  if (ready)
    restoreConversationState()
})
watch(() => props.surfaceId, () => {
  annotationSurfaceId.value = undefined
  closeAnnotation(false)
})
watch(() => props.mode, (mode) => {
  closeAnnotation(false)
  if (mode !== 'edit')
    reviewOpen.value = false
})
watch([() => props.layout, () => props.collapsed], () => closeAnnotation(false))
watch([() => props.compact, () => props.layout, () => props.collapsed], () => input.value?.resize(), { flush: 'post' })
watch(composer, scheduleHistorySave, { deep: true })
watch([pending, running], scheduleHistorySave)
watch(reviewOpen, open => emit('review-open', open))
const unregisterStorageFlusher = storage.registerFlusher(async () => {
  if (generating.value)
    throw new Error(zh.value ? '请先停止当前 Agent 任务，再迁移或备份工作区。' : 'Stop the current Agent task before transferring the workspace.')
  await saveHistory()
  await conversations.flush()
})
onMounted(() => {
  if (conversations.ready.value)
    restoreConversationState()
  window.addEventListener('pagehide', saveHistory)
  void connect()
  revealLatest()
})
onBeforeUnmount(() => {
  if (reviewOpen.value)
    emit('review-open', false)
  unregisterStorageFlusher()
  window.removeEventListener('pagehide', saveHistory)
  saveHistory()
  resetQueue()
})
</script>

<template>
  <ChatWorkspace
    ref="chat"
    class="studio-assistant-dock"
    :layout="props.layout"
    :collapsed="props.collapsed"
    :chinese="zh"
    :busy="generating"
    :status="collapsedStatus"
    :has-history="turns.length > 0"
    :data-phone="props.phone"
    :inert="props.comparisonCover"
    @update:layout="emit('update:layout', $event)"
    @update:collapsed="emit('update:collapsed', $event)"
  >
    <template #title>
      <ChatHistory
        :sessions="sessionItems"
        :active-id="conversations.activeId.value"
        :trigger-label="sessionTitle ?? currentPageName"
        :chinese="zh"
        :disabled-reason="switchSessionReason"
        @create="changeConversation()"
        @select="changeConversation"
        @archive="(id, archived) => updateConversations(() => conversations.setArchived(id, archived))"
        @remove="id => updateConversations(() => conversations.remove(id))"
      />
    </template>
    <template #actions>
      <ControlHint v-if="proposal" :label="pendingReviewLabel" :reason="reviewUnavailable">
        <button type="button" class="ai-chat-icon studio-agent-review-action" :aria-label="pendingReviewLabel" :disabled="Boolean(reviewUnavailable)" @click="showReview">
          <GitCompareArrows :size="17" aria-hidden="true" />
        </button>
      </ControlHint>
      <ControlHint :reason="props.annotationReason" :label="annotationLabel">
        <button type="button" class="ai-chat-icon" :aria-label="annotationLabel" :aria-pressed="Boolean(props.annotating)" :disabled="Boolean(props.annotationReason)" @click="emit('annotate')">
          <MessageSquarePlus :size="17" aria-hidden="true" />
        </button>
      </ControlHint>
    </template>
    <!-- @vue-generic {AgentTurn} -->
    <ChatThread
      ref="thread"
      :turns="turns"
      :label="zh ? 'Agent 对话记录' : 'Agent conversation'"
      :chinese="zh"
      :status-label="turnLabel"
      :can-edit="canEditTurn"
      :can-retry="canRetryTurn"
      actions
      @edit="editTurn"
      @retry="retryTurn"
    >
      <template #empty>
        <div class="studio-agent-empty">
          <Sparkles v-if="props.layout === 'page'" :size="34" :stroke-width="1.4" aria-hidden="true" />
          <h3>{{ zh ? `想在「${currentPageName}」里做什么？` : `What would you like to build in ${currentPageName}?` }}</h3>
          <p>{{ zh ? '描述页面、布局或交互。选中组件后，可继续调整细节。' : 'Describe a page, a layout or an interaction. Select a component to work on the details.' }}</p>
          <button type="button" @click="useStarter">
            {{ message.trim() ? (zh ? '继续编辑草稿' : 'Continue your draft') : starter.label }}
          </button>
        </div>
      </template>
      <template #annotation="{ annotation }">
        <button type="button" class="studio-agent-text-action studio-agent-sent-note" :title="zh ? '定位批注' : 'Locate annotation'" @click="locateSentAnnotation(annotation)">
          <LocateFixed :size="13" aria-hidden="true" /> {{ annotation.label }} · {{ annotation.text }}
        </button>
      </template>
      <template #turn="{ turn }">
        <small v-if="turn.changes && turn.state !== 'working'" class="studio-agent-step">
          {{ zh ? `已验证 ${turn.changes} 项修改` : `${turn.changes} changes validated` }}
        </small>
        <StudioAgentApproval
          v-if="proposal?.turn === turn && draft"
          v-model:removal-accepted="removalAccepted"
          :chinese="zh"
          :count="draft.operations.length"
          :changes="proposalChanges"
          :removed="draft.removed"
          :reviewed="reviewed"
          :review-reason="reviewUnavailable"
          :approve-reason="applyReason"
          @review="showReview"
          @approve="applyProposal"
          @reject="discard"
        />
        <ControlHint v-if="turn === lastApplied" :reason="undoReason">
          <button type="button" class="studio-agent-text-action" :disabled="Boolean(undoReason)" @click="undoApplied(turn)">
            {{ zh ? '撤销这次修改' : 'Undo this change' }}
          </button>
        </ControlHint>
      </template>
    </ChatThread>

    <template #footer>
      <p v-if="error || frameError || storageError" class="studio-agent-error" role="alert">
        {{ error || frameError || (zh ? '会话存储操作失败。请检查当前存储连接和可用空间。' : 'Conversation storage failed. Check the active connection and available space.') }}
        <button v-if="storageError && !conversations.ready.value" type="button" @click="storageError = false; conversations.restore(props.document.id)">
          {{ zh ? '重试加载' : 'Retry loading' }}
        </button>
      </p>
      <p v-if="concurrentHistory" class="studio-agent-notice" role="status">
        {{ zh ? '其他窗口也修改了会话，已保留不同版本。' : 'Another window edited these conversations. Both versions are preserved.' }}
        <button v-if="!switchSessionReason" type="button" @click="reloadHistory">
          {{ zh ? '刷新会话' : 'Reload conversations' }}
        </button>
      </p>
      <!-- @vue-generic {AgentRequest} -->
      <ChatQueue
        v-if="pending.length"
        v-model:editing-id="queueEditingId"
        :chinese="zh"
        :items="pending"
        :paused="paused"
        :waiting-reason="queuePauseReason || (paused ? (zh ? '队列已暂停' : 'Queue paused') : undefined)"
        :resume-reason="queuePauseReason"
        :steer-reason="steerReason"
        :steer-target-reason="(request: AgentRequest) => steerTargetReason(request.surfaceId)"
        :send-now-reason="sendNowReason"
        :steering-id="steeringId"
        :target-reason="queuedTargetReason"
        :draft-text="(request: AgentRequest) => request.input.text"
        :edit-reason="editQueuedReason"
        @steer="steer"
        @send-now="prioritizeRequest"
        @remove="deleteRequest"
        @save="editQueuedRequest"
        @move="moveQueued"
        @resume="paused = false"
      />
      <ChatComposer
        ref="input"
        v-model="message"
        v-model:attachments="composer.attachments"
        :references="targetReferences"
        :suggestions="references"
        :chinese="zh"
        :label="zh ? '告诉 Agent 要修改什么' : 'Message Agent'"
        :placeholder="turns.length
          ? (zh ? '继续告诉 Agent 你想怎么改…' : 'Tell Agent what to change…')
          : (zh ? '描述你想做的页面或改动…' : 'Describe a page or a change…')"
        :allow-attachments="status?.configured"
        :allow-images="currentModel?.images"
        :busy="generating"
        :queued="queuesOnSubmit"
        :steering="composerSteering"
        :disabled-reason="sendReason"
        :stop-reason="steeringId ? steerReason : undefined"
        @submit="submitRequest()"
        @steer="submitRequest('steer')"
        @stop="stop"
        @reference="addReference"
        @remove-reference="removeReference"
        @locate-reference="locateReference"
      >
        <template #before>
          <ChatAnnotations :notes="annotations" :scope-label="annotationPageLabel" :chinese="zh" locatable @edit="(note: ElementAnnotation, anchor: HTMLElement) => editCanvasAnnotation(note.id, anchor, true)" @remove="removeAnnotation" @locate="(note: ElementAnnotation) => emit('locate', note.target, note.id)" />
        </template>
        <template #start>
          <ChatApprovalPicker
            :label="approvalChoices.label" :options="approvalChoices.options" :model-value="props.approvalMode"
            @update:model-value="emit('update:approvalMode', $event)"
          />
          <WorkbenchCommandHint detached :label="zh ? '附加上下文' : 'Attached context'">
            <ElDropdown trigger="click" placement="top-start" append-to="#workbench-overlays" @command="chooseContext">
              <button type="button" class="studio-agent-tool studio-agent-context-trigger" :aria-label="zh ? '附加上下文' : 'Attached context'">
                <Plus :size="17" aria-hidden="true" />
                <span>{{ targetAnnotations.length ? currentPageName : contextLabel }}</span>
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
                    {{ targetAnnotations.length ? (zh ? '批注组件' : 'Annotated elements') : (zh ? '选中组件' : 'Selected components') }}
                    <Check v-if="scope === 'selection'" :size="14" aria-hidden="true" />
                  </ElDropdownItem>
                  <ElDropdownItem v-if="targetSurfaceId !== props.surfaceId && !annotationPages.includes(props.surfaceId)" :command="{ surfaceId: props.surfaceId }" divided>
                    {{ zh ? '切回当前设计页面' : 'Use current design page' }}
                  </ElDropdownItem>
                  <ElDropdownItem v-for="id in annotationPages.filter(id => id !== targetSurfaceId)" :key="id" :command="{ surfaceId: id }">
                    <MessageSquareText :size="15" aria-hidden="true" />
                    {{ props.document.surfacesById[id]?.name ?? id }}
                  </ElDropdownItem>
                </ElDropdownMenu>
              </template>
            </ElDropdown>
          </WorkbenchCommandHint>
        </template>
        <template #end>
          <WorkbenchCommandHint v-if="!connecting && status && !status.configured" :label="zh ? '查看模型配置说明' : 'View model setup instructions'">
            <button type="button" class="studio-agent-tool studio-agent-status" @click="showModelSetup = true">
              <Settings2 :size="14" aria-hidden="true" />
              <span>{{ zh ? '配置模型' : 'Set up model' }}</span>
            </button>
          </WorkbenchCommandHint>
          <WorkbenchCommandHint v-else-if="!connecting && !status" :label="zh ? '重新连接本地工作区' : 'Reconnect to the local workspace'">
            <button type="button" class="studio-agent-tool studio-agent-status" :aria-label="zh ? '重新连接' : 'Reconnect'" @click="connect">
              <RefreshCw :size="14" aria-hidden="true" />
              <span role="status">{{ connectionText }}</span>
            </button>
          </WorkbenchCommandHint>
          <span v-else-if="generating || connecting || !modelProfiles.length" class="studio-agent-status" role="status" :title="connectionText">
            <LoaderCircle v-if="connecting" :size="15" aria-hidden="true" class="studio-agent-spinner" />
            <span :class="generating ? 'ai-chat-sr-only' : undefined">{{ generating ? (zh ? '执行中' : 'Working') : connectionText }}</span>
          </span>
          <ChatModelPicker v-if="modelProfiles.length" :profiles="modelProfiles" :choice="modelChoice" :chinese="zh" :loading="loadingModels" @change="chooseModel" @refresh="refreshModels(true)" />
        </template>
      </ChatComposer>
    </template>
  </ChatWorkspace>

  <ModelSetupDialog v-if="showModelSetup" :chinese="zh" :check="connect" @close="showModelSetup = false" />
  <StudioAnnotationEditor
    v-if="annotationEditor"
    :key="annotationEditor.note.id"
    :anchor="annotationEditor.anchor"
    :chinese="zh"
    :editing="annotationEditor.editing"
    :above="annotationEditor.above"
    :initial-text="annotationEditor.note.text"
    :label="annotationEditor.note.label"
    @save="saveAnnotation"
    @draft="saveAnnotationDraft"
    @close="closeAnnotationEditor"
  />

  <Teleport v-if="props.reviewTarget && frames.length && reviewOpen" :to="props.reviewTarget">
    <StudioProposalReview
      v-model:viewport="reviewViewport" :frames="frames" :open="reviewOpen" :locale="zh ? 'zh-CN' : 'en-US'"
      :surfaces="reviewSurfaces" :surface-id="reviewSurfaceId"
      @select-surface="selectReviewSurface" @close="closeReview" @reviewed="reviewed = true" @error="frameError = $event"
    >
      <template #decisions>
        <details v-if="draft?.removed.length" class="studio-review-removals">
          <summary>{{ zh ? '查看并确认拟移除内容' : 'Review and confirm removals' }}</summary>
          <ul>
            <li v-for="(name, index) in draft.removed" :key="index">
              {{ name }}
            </li>
          </ul>
          <ElCheckbox v-model="removalAccepted">
            {{ zh ? '确认这些移除' : 'Confirm these removals' }}
          </ElCheckbox>
        </details>
        <ElButton native-type="button" size="small" @click="discard">
          {{ zh ? '拒绝提案' : 'Reject proposal' }}
        </ElButton>
        <ControlHint :reason="applyReason">
          <ElButton type="primary" size="small" native-type="button" :disabled="Boolean(applyReason)" @click="applyProposal">
            {{ zh ? '批准并应用' : 'Approve and apply' }}
          </ElButton>
        </ControlHint>
      </template>
    </StudioProposalReview>
  </Teleport>
</template>

<style scoped>
@reference "../../styles/tailwind.css";

.studio-assistant-dock {
  --chat-surface: var(--wb-surface);
  --chat-inset: var(--wb-control-bg);
  --chat-text: var(--wb-text-strong);
  --chat-muted: var(--wb-muted);
  --chat-line: color-mix(in srgb, var(--wb-text-strong) 10%, var(--wb-surface));
  --chat-accent: var(--wb-text-strong);
  --chat-accent-ink: var(--wb-surface);
  --chat-warning: var(--wb-warning);
  --chat-danger: var(--wb-danger);
  --chat-visible-height: var(--wb-visible-height, 100dvh);
  z-index: 5;
}

.studio-assistant-dock[inert] { visibility: hidden; }

.studio-agent-review-action {
  color: var(--wb-accent-text);
  background: var(--wb-accent-soft);
}

.studio-agent-review-action:hover:not(:disabled) {
  background: color-mix(in srgb, var(--wb-accent) 16%, var(--wb-accent-soft));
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
.studio-agent-spinner { animation: studio-agent-spin 1s linear infinite; }
@keyframes studio-agent-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .studio-agent-spinner { animation: none; } }

.studio-agent-empty {
  display: grid;
  justify-items: center;
  @apply gap-3 p-2;
  color: var(--wb-muted);
  font-size: 13px;
  line-height: 1.55;
  text-align: center;
}

.studio-agent-empty > svg { opacity: .52; }
.studio-agent-empty h3, .studio-agent-empty p { @apply m-0; overflow-wrap: anywhere; }
.studio-agent-empty h3 {
  color: var(--wb-text-strong);
  font-size: clamp(20px, 2.3vw, 27px);
  font-weight: 550;
  line-height: 1.45;
  text-wrap: balance;
}

.studio-agent-empty button {
  width: fit-content;
  @apply py-2 px-3;
  border: 0;
  border-radius: 16px;
  color: var(--wb-text);
  background: var(--wb-control-bg);
  cursor: pointer;
}
.studio-agent-empty button:hover { background: var(--wb-hover); }

.studio-agent-step { color: var(--wb-muted); font-size: 11px; }
.studio-review-removals { color: var(--wb-danger); font-size: 12px; }
.studio-review-removals summary { cursor: pointer; }
.studio-review-removals ul { max-height: 80px; @apply my-1 ps-4; overflow: auto; }

.studio-agent-notice {
  @apply m-0;
  @apply py-2 px-3;
  font-size: 12px;
  line-height: 1.5;

  button {
    color: inherit;
    text-decoration: underline;
  }
}

.studio-agent-error {
  color: var(--wb-danger);
  font-size: 12px;
  line-height: 1.5;
}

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

.studio-agent-sent-note { color: inherit; overflow-wrap: anywhere; }
.studio-agent-text-action:disabled { color: var(--wb-disabled); cursor: default; }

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
.studio-agent-tool:not(.studio-agent-collapse)[aria-expanded='true'] {
  color: var(--wb-text-strong);
  background: var(--wb-hover);
}

.studio-agent-tool:disabled { color: var(--wb-disabled); cursor: default; }

.studio-agent-context-trigger { max-width: min(25vw, 235px); }

@media (width < 440px) {
  .studio-agent-context-trigger { max-width: 76px; }
}
@media (width < 380px) {
  .studio-agent-context-trigger span { @apply sr-only; }
}
.studio-agent-context-trigger svg { flex: none; }
.studio-agent-context-trigger span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
