<script setup lang="ts">
import type { DesignerLocaleOptions } from '@moluoxixi/config-form-designer'
import type { ProjectDocument, ProjectOperation, ProjectRepository, ReadonlyProjectDocument } from '@moluoxixi/config-form-model'
import type { AssistantStatus, StudioEditProposal } from '@moluoxixi/config-form-studio/client'
import type { RevisionPreviewCapture } from '../types/revision-preview'
import { Sparkles } from '@lucide/vue'
import { WORKSPACE_API_PATH, workspaceRequest } from '@moluoxixi/config-form-studio/client'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import ControlHint from '../../components/ControlHint.vue'
import { provideRuntimeResourceUrls } from '../../runtime-host'
import { cloneWorkbenchJson } from '../../utils'
import { discoverWorkspaceUrl } from '../services'
import { prepareRevisionPreview } from '../services/revision-preview'
import PreviewRuntimeHostFrame from './PreviewRuntimeHostFrame/index.vue'

const props = defineProps<{
  busy?: boolean
  document: ReadonlyProjectDocument
  editVersion: number
  locale?: DesignerLocaleOptions
  readEmbedded: ProjectRepository['readEmbedded']
  selectedIds: readonly string[]
  surfaceId: string
  apply: (operations: ProjectOperation[], editVersion: number) => string | undefined
}>()
const emit = defineEmits<{ close: [] }>()

const zh = computed(() => props.locale?.locale === 'zh-CN')
const workspace = ref<string>()
const status = ref<AssistantStatus>()
const connecting = ref(true)
const generating = ref(false)
const message = ref('')
const scope = ref<'selection' | 'page'>(props.selectedIds.length ? 'selection' : 'page')
const device = ref<'desktop' | 'mobile'>('desktop')
const error = ref('')
const frameError = ref('')
const removalAccepted = ref(false)
const proposal = shallowRef<StudioEditProposal>()
const baseVersion = ref<number>()
const frames = shallowRef<RevisionPreviewCapture[]>([])
const frameDocuments = shallowRef<ProjectDocument[]>([])
const readyFrames = ref(new Set<string>())
let activeRequest: AbortController | undefined
provideRuntimeResourceUrls(() => frameDocuments.value, props.readEmbedded, cause => frameError.value = (cause as Error).message)

const targetNames = computed(() => {
  const nodes = props.document.surfacesById[props.surfaceId]?.graph.nodesById
  return props.selectedIds.flatMap((id) => {
    const node = nodes?.[id]
    return node ? [node.kind === 'field' ? node.label ?? node.field : typeof node.props.text === 'string' ? node.props.text : node.component] : []
  })
})

const generateReason = computed(() => {
  if (connecting.value)
    return zh.value ? '正在连接本地服务。' : 'Connecting to the local service.'
  if (!status.value?.configured)
    return zh.value ? '连接并配置模型后可生成。' : 'Connect a local service with a configured model.'
  if (generating.value || props.busy)
    return zh.value ? '当前操作结束后可重新生成。' : 'Wait for the current operation to finish.'
  if (!message.value.trim())
    return zh.value ? '先输入修改要求。' : 'Describe the change first.'
  return undefined
})

const applyReason = computed(() => {
  if (!proposal.value?.operations.length || !frames.value.length)
    return zh.value ? '生成可预览的修改后可应用。' : 'Generate a previewable change first.'
  if (baseVersion.value !== props.editVersion)
    return zh.value ? '页面已有新修改，请重新生成提议。' : 'The page has changed. Regenerate the proposal.'
  if (frameError.value || readyFrames.value.size < frames.value.length || props.busy)
    return frameError.value || (zh.value ? '预览加载完成后可应用。' : 'Wait for both previews to load.')
  if (proposal.value.removed.length && !removalAccepted.value)
    return zh.value ? '确认移除清单后可应用。' : 'Confirm the listed removals first.'
  return undefined
})

async function connect(): Promise<void> {
  connecting.value = true
  error.value = ''
  status.value = undefined
  try {
    workspace.value = await discoverWorkspaceUrl()
    if (workspace.value) {
      status.value = await workspaceRequest<AssistantStatus>(
        `${workspace.value}${WORKSPACE_API_PATH}/ai/status`,
        {},
        (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(5000) }),
      )
    }
  }
  catch {
    error.value = zh.value ? '本地服务未连接。启动服务后重试。' : 'The local service is unreachable. Start it and retry.'
  }
  finally { connecting.value = false }
}

function discard(): void {
  proposal.value = undefined
  frames.value = []
  frameDocuments.value = []
  frameError.value = ''
  readyFrames.value.clear()
  removalAccepted.value = false
}

async function generate(): Promise<void> {
  if (generateReason.value)
    return
  discard()
  error.value = ''
  generating.value = true
  const abort = new AbortController()
  activeRequest = abort
  const snapshot = { document: cloneWorkbenchJson(props.document) as ProjectDocument, version: props.editVersion }
  const target = { surfaceId: props.surfaceId, selectedIds: scope.value === 'selection' ? [...props.selectedIds] : [] }
  try {
    const next = await workspaceRequest<StudioEditProposal>(
      `${workspace.value}${WORKSPACE_API_PATH}/ai/propose`,
      { document: snapshot.document, ...target, message: message.value },
      (url, init) => fetch(url, { ...init, signal: abort.signal }),
    )
    if (abort.signal.aborted)
      return
    if (next.operations.length > 0) {
      const documents = [snapshot.document, next.document]
      frames.value = documents.map((document, index) => prepareRevisionPreview({
        document,
        surfaceId: target.surfaceId,
        repositoryRevision: snapshot.version + index,
      }))
      frameDocuments.value = documents
    }
    baseVersion.value = snapshot.version
    proposal.value = next
  }
  catch (cause) {
    if (!abort.signal.aborted)
      error.value = (cause as Error).message
  }
  finally {
    activeRequest = undefined
    generating.value = false
  }
}

function applyProposal(): void {
  if (applyReason.value || !proposal.value || baseVersion.value === undefined)
    return
  const reason = props.apply(proposal.value.operations, baseVersion.value)
  if (reason)
    error.value = reason
  else
    emit('close')
}

onMounted(connect)
onBeforeUnmount(() => activeRequest?.abort())
</script>

<template>
  <ElDialog
    :model-value="true"
    :title="zh ? 'AI 编辑' : 'AI edit'"
    width="min(1080px, calc(var(--wb-viewport-width) - 24px))"
    top="1rem"
    append-to="#workbench-overlays"
    @close="emit('close')"
  >
    <div class="studio-assistant">
      <p v-if="connecting" role="status">
        {{ zh ? '正在连接本地服务…' : 'Connecting to the local service…' }}
      </p>
      <p v-else-if="!workspace">
        {{ zh ? '从已配置模型的 ConfigForm 本地工作区打开设计器，便可使用 AI 编辑。' : 'Open the designer from a local ConfigForm workspace with a configured model to edit with AI.' }}
      </p>
      <p v-else-if="!status?.configured">
        {{ zh ? '在服务端配置 CONFIG_FORM_AI_API_FORMAT、CONFIG_FORM_AI_MODEL 和 CONFIG_FORM_AI_API_KEY，重启后重试。' : 'Set CONFIG_FORM_AI_API_FORMAT, CONFIG_FORM_AI_MODEL and CONFIG_FORM_AI_API_KEY on the service, then restart it.' }}
      </p>
      <ElButton v-if="workspace && !connecting && !status?.configured" native-type="button" @click="connect">
        {{ zh ? '重新连接' : 'Reconnect' }}
      </ElButton>
      <ElAlert v-if="error || frameError" :title="error || frameError" type="error" :closable="false" role="alert" />
      <form class="studio-assistant__request" @submit.prevent="generate">
        <label v-if="targetNames.length" class="studio-assistant__scope">
          <span>{{ zh ? '修改范围' : 'Edit target' }}</span>
          <ElSelect v-model="scope" :aria-label="zh ? '修改范围' : 'Edit target'">
            <ElOption value="selection" :label="`${zh ? '所选组件' : 'Selection'} · ${targetNames.join(', ')}`" />
            <ElOption value="page" :label="zh ? '当前页面' : 'Current page'" />
          </ElSelect>
        </label>
        <label>
          <span>{{ zh ? '修改要求' : 'Describe the change' }}</span>
          <ElInput v-model="message" type="textarea" :rows="3" maxlength="8000" :aria-label="zh ? '修改要求' : 'Describe the change'" />
        </label>
        <div class="studio-assistant__actions">
          <ElButton v-if="generating" native-type="button" @click="activeRequest?.abort()">
            {{ zh ? '停止生成' : 'Stop' }}
          </ElButton>
          <ControlHint v-else :reason="generateReason">
            <ElButton type="primary" native-type="submit" :disabled="Boolean(generateReason)">
              <Sparkles :size="15" aria-hidden="true" /> {{ zh ? '生成修改预览' : 'Generate proposal' }}
            </ElButton>
          </ControlHint>
          <span v-if="generating" role="status">{{ zh ? '正在生成提议…' : 'Generating proposal…' }}</span>
        </div>
      </form>
      <template v-if="proposal">
        <p v-if="proposal.explanation" role="status">
          {{ proposal.explanation }}
        </p>
        <p v-if="!proposal.operations.length">
          {{ zh ? '本轮没有产生可应用的修改。' : 'This request produced no changes.' }}
        </p>
        <template v-if="frames.length">
          <label class="studio-assistant__device">
            {{ zh ? '对照尺寸' : 'Comparison viewport' }}
            <ElSelect v-model="device" :aria-label="zh ? '对照尺寸' : 'Comparison viewport'">
              <ElOption value="desktop" :label="zh ? '桌面' : 'Desktop'" />
              <ElOption value="mobile" :label="zh ? '手机 · 390 px' : 'Phone · 390 px'" />
            </ElSelect>
          </label>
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
                @mounted="readyFrames.add(frame.revision)"
                @error="frameError = $event.message"
              />
            </section>
          </div>
          <div v-if="proposal.removed.length" class="studio-assistant__removals">
            <strong>{{ zh ? '拟移除的内容' : 'Proposed removals' }}</strong>
            <ul>
              <li v-for="(item, index) in proposal.removed" :key="index">
                {{ item }}
              </li>
            </ul>
            <ElCheckbox v-model="removalAccepted">
              {{ zh ? '确认移除上述内容' : 'Confirm these removals' }}
            </ElCheckbox>
          </div>
          <div class="studio-assistant__actions">
            <ElButton native-type="button" @click="discard">
              {{ zh ? '放弃提议' : 'Discard proposal' }}
            </ElButton>
            <ControlHint :reason="applyReason">
              <ElButton native-type="button" type="primary" :disabled="Boolean(applyReason)" @click="applyProposal">
                {{ zh ? '应用修改' : 'Apply changes' }}
              </ElButton>
            </ControlHint>
          </div>
        </template>
      </template>
    </div>
  </ElDialog>
</template>

<style scoped>
@reference "../../styles/tailwind.css";

.studio-assistant {
  display: grid;
  @apply gap-4 pt-4;
}
.studio-assistant p,
.studio-assistant h3 {
  @apply m-0;
}
.studio-assistant__request,
.studio-assistant__request label {
  display: grid;
  @apply gap-2;
}
.studio-assistant__actions,
.studio-assistant__device {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  @apply gap-2;
}
.studio-assistant__device .el-select {
  width: 150px;
}
.studio-assistant__compare {
  display: grid;
  grid-template-columns: repeat(2, minmax(250px, 1fr));
  @apply gap-3;
  overflow-x: auto;
}
.studio-assistant__compare.is-phone {
  grid-template-columns: repeat(2, 390px);
  justify-content: safe center;
}
.studio-assistant__compare section {
  min-width: 0;
}
.studio-assistant__compare h3 {
  @apply mb-4;
  font-size: 13px;
}
.studio-assistant__compare iframe {
  display: block;
  width: 100%;
  height: clamp(240px, 46dvh, 500px);
  border: 1px solid var(--wb-separator);
  background: #fff;
}
.studio-assistant__removals {
  @apply p-3;
  border-inline-start: 2px solid var(--wb-warning);
}
</style>
