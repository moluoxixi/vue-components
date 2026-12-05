<script setup lang="ts">
import type { ChatDraft, ChatModelChoice, ChatModelProfile, ChatQueueEntry, ChatRun, ChatTurn } from '@moluoxixi/ai-chat'
import type { CopyTextExample, ExampleEvent } from './types'
import { applyChatProgress, ChatComposer, ChatHistory, ChatModelPicker, ChatQueue, ChatThread, finishChatProgress, readChatEvents, useChatQueue, useChatSessions } from '@moluoxixi/ai-chat'
import { CopyText } from '@moluoxixi/components/CopyText'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'

interface ExampleRequest extends ChatQueueEntry { input: ChatDraft, model?: ChatModelChoice }
interface ExampleDraft extends ChatDraft { example?: CopyTextExample }
const sessions = useChatSessions<ChatTurn, ExampleDraft, ExampleRequest>({
  key: 'component-example.ai-chat',
  newDraft: () => ({ text: '', attachments: [], references: [], annotations: [] }),
  storage: { read: key => localStorage.getItem(key), write: (key, value) => localStorage.setItem(key, value) },
})
const draft = computed(() => sessions.current.value.draft)
const turns = computed(() => sessions.current.value.turns)
const profiles = shallowRef<ChatModelProfile[]>([])
const model = ref<ChatModelChoice>()
const loading = ref(true)
const error = ref('')
const example = computed({
  get: () => draft.value.example,
  set: (value: CopyTextExample | undefined) => draft.value.example = value,
})
const copied = ref(false)
const snippet = computed(() => {
  const data = example.value
  if (!data)
    return ''
  const literal = (text: string) => JSON.stringify(text).replaceAll('<', '\\u003c')
  return [
    '<script setup lang="ts">',
    'import { CopyText } from \'@moluoxixi/components/CopyText\'',
    '',
    `const text = ${literal(data.text)}`,
    `const copyLabel = ${literal(data.copyLabel)}`,
    `const copiedLabel = ${literal(data.copiedLabel)}`,
    '<' + '/script>',
    '',
    '<template>',
    '  <CopyText :text="text" :copy-label="copyLabel" :copied-label="copiedLabel" />',
    '</template>',
  ].join('\n')
})
const selectedModel = computed(() => profiles.value.find(item => item.id === model.value?.profile)?.models.find(item => item.id === model.value?.model))
const unavailable = computed(() => loading.value ? '模型列表加载后可发送。' : !profiles.value.length ? '配置示例服务的模型后可发送。' : undefined)
const { pending, running, paused, enqueue, remove, sendNow, stop, reset, snapshot } = useChatQueue<ExampleRequest>({
  blockReason: () => unavailable.value,
  execute,
  onError: message => error.value = message,
})
const history = computed(() => sessions.sessions.value.map(session => ({
  id: session.id,
  title: session.turns[0]?.prompt.slice(0, 80) || '新会话',
  archived: session.archived,
})))
const sendReason = computed(() => unavailable.value || (!draft.value.text.trim() ? '输入示例需求后可发送。' : undefined))
const turnStatus = (turn: ChatTurn) => turn.state === 'working' ? '正在生成示例…' : ''

async function refreshModels(): Promise<void> {
  loading.value = true
  try {
    const response = await fetch('/api/models', { signal: AbortSignal.timeout(8000) })
    if (!response.ok)
      throw new Error('模型列表暂时不可用。')
    profiles.value = await response.json() as ChatModelProfile[]
    const first = profiles.value[0]
    if (!selectedModel.value && first?.models[0])
      model.value = { profile: first.id, model: first.models[0].id }
  }
  catch { error.value = '无法读取示例服务的模型列表。' }
  finally { loading.value = false }
}

function submit(): void {
  if (sendReason.value)
    return
  if (!pending.value.length && !running.value)
    paused.value = false
  const text = draft.value.text.trim()
  enqueue({ id: crypto.randomUUID(), transcript: text, input: { ...draft.value, text }, model: model.value })
  draft.value.text = ''
  draft.value.attachments = []
}

async function execute(run: ChatRun<ExampleRequest>): Promise<boolean> {
  const input = run.request.input
  const history = turns.value.filter(item => item.state === 'done' && item.reply).slice(-6).flatMap(item => [
    { role: 'user', content: item.prompt },
    { role: 'assistant', content: item.reply?.slice(0, 4000) },
  ])
  turns.value.push({ id: run.id, input, prompt: input.text, target: 'CopyText', state: 'working' })
  const active = turns.value.at(-1)!
  error.value = ''
  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Chat-Example': '1' },
      body: JSON.stringify({ prompt: input.text, attachments: input.attachments, current: example.value, history, model: run.request.model }),
      signal: run.controller.signal,
    })
    if (!response.ok || !response.body)
      throw new Error('无法连接示例服务。')
    let complete = false
    let proposed: CopyTextExample | undefined
    for await (const event of readChatEvents<ExampleEvent>(response.body)) {
      run.controller.signal.throwIfAborted()
      if (event.type === 'example')
        proposed = event.example
      else if (event.type === 'done')
        complete = true
      else if (event.type === 'error')
        throw new Error(event.message)
      else
        applyChatProgress(active, event)
    }
    if (!complete)
      throw new Error('对话中断。消息仍在待办，可以重试。')
    if (proposed) {
      example.value = proposed
      copied.value = false
    }
    active.state = 'done'
    return true
  }
  catch (cause) {
    active.state = run.controller.signal.aborted ? 'stopped' : 'error'
    finishChatProgress(active, active.state)
    if (!run.controller.signal.aborted) {
      error.value = cause instanceof Error ? cause.message : '生成失败。'
      active.reply = error.value
    }
    return false
  }
  finally { sessions.save() }
}

function save(): void {
  sessions.current.value.pending = snapshot()
  sessions.save()
}

function updateSessions(update: () => void): void {
  if (running.value)
    return
  const previous = sessions.current.value
  previous.pending = snapshot()
  update()
  if (sessions.activeId.value !== previous.id) {
    reset(sessions.current.value.pending)
    error.value = ''
  }
  save()
}

function changeSession(id?: string): void {
  updateSessions(() => id ? sessions.select(id) : sessions.create())
}

async function copySource(): Promise<void> {
  try {
    await navigator.clipboard.writeText(snippet.value)
    copied.value = true
  }
  catch { error.value = '无法复制。可以选中源码手动复制。' }
}

watch(draft, save, { deep: true })
watch([pending, running], save)
onMounted(() => {
  reset(sessions.current.value.pending)
  void refreshModels()
})
onBeforeUnmount(() => {
  save()
  reset()
})
</script>

<template>
  <main class="example-workbench">
    <header>
      <h1>组件示例工作区</h1>
      <span>CopyText</span>
    </header>
    <section class="example-thread" aria-label="示例对话">
      <ChatThread :turns="turns" chinese actions :can-edit="() => !draft.text" :status-label="turnStatus" @edit="draft.text = $event.prompt">
        <template #empty>
          <div class="example-empty">
            <h2>从一个可复制的值开始</h2>
            <p>定义显示文本、复制按钮名称和成功提示。你可以在右侧试用真实组件。</p>
            <button type="button" @click="draft.text = '生成一个可复制的邀请链接，复制按钮叫「复制邀请链接」，成功后提示「链接已复制」。'">
              创建邀请链接示例
            </button>
          </div>
        </template>
      </ChatThread>
      <div class="example-dock">
        <p v-if="error" class="example-error" role="alert">
          {{ error }}
        </p>
        <ChatQueue :items="pending" :paused="paused" :resume-reason="unavailable" steer-reason="此示例支持顺序排队和立即发送。" :send-now-reason="unavailable" chinese @send-now="sendNow" @remove="remove" @resume="paused = false" />
        <ChatComposer v-model="draft.text" v-model:attachments="draft.attachments" placeholder="描述示例，或继续调整已生成的组件…" chinese label="示例需求" allow-attachments :allow-images="selectedModel?.images" :busy="Boolean(running)" :queued="Boolean(running || pending.length)" :disabled-reason="sendReason" @submit="submit" @stop="stop">
          <template #start>
            <ChatHistory
              :sessions="history" :active-id="sessions.activeId.value" :disabled-reason="running ? '任务结束后可管理会话。' : undefined" chinese
              @select="changeSession" @create="changeSession()"
              @archive="(id, archived) => updateSessions(() => sessions.setArchived(id, archived))"
              @remove="id => updateSessions(() => sessions.remove(id))"
            />
          </template>
          <template #end>
            <ChatModelPicker :profiles="profiles" :choice="model" :loading="loading" chinese @change="model = $event" @refresh="refreshModels" />
          </template>
        </ChatComposer>
      </div>
    </section>
    <aside class="example-output" aria-label="组件预览与源码">
      <section>
        <h2>预览</h2>
        <div v-if="example" class="example-preview">
          <CopyText :text="example.text" :copy-label="example.copyLabel" :copied-label="example.copiedLabel" />
        </div>
        <p v-else class="example-preview">
          生成后可在这里操作组件
        </p>
      </section>
      <section v-if="snippet">
        <div class="example-output-heading">
          <h2>Vue 源码</h2>
          <button type="button" @click="copySource">
            {{ copied ? '已复制' : '复制源码' }}
          </button>
        </div>
        <pre><code>{{ snippet }}</code></pre>
      </section>
    </aside>
  </main>
</template>
