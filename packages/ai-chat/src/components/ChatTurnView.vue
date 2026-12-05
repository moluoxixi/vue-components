<script setup lang="ts">
import type { ChatTurn } from '../types'
import { Check, ChevronRight, CircleAlert, Copy, LoaderCircle, Pencil, RotateCcw, SquareTerminal } from '@lucide/vue'
import { computed, defineAsyncComponent, onBeforeUnmount, ref, watch } from 'vue'

const props = defineProps<{
  turn: ChatTurn
  chinese?: boolean
  statusLabel?: string
  actions?: boolean
  canRetry?: boolean
  canEdit?: boolean
}>()
const emit = defineEmits<{ retry: [], edit: [] }>()
const ChatMarkdown = defineAsyncComponent(() => import('./ChatTurnView/components/ChatMarkdown.vue'))
const reply = ref(props.turn.reply)
let replyFrame: number | undefined
const richReply = computed(() => /[\x60*_[\]<>]|(?:^|\n)(?:#{1,6} |[-*+] |\d+\. |\|)/.test(reply.value ?? ''))
const copied = ref(false)
const details = (value: unknown): string => typeof value === 'string' ? value : JSON.stringify(value, null, 2)
const stopped = computed(() => ['stopped', 'interrupted', 'error'].includes(props.turn.state))
const copyLabel = computed(() => props.chinese ? (copied.value ? '已复制' : '复制消息') : (copied.value ? 'Copied' : 'Copy message'))
const statusNames = computed(() => props.chinese
  ? { pending: '待执行', running: '执行中', done: '已完成', error: '失败', stopped: '已停止' }
  : { pending: 'Pending', running: 'Running', done: 'Done', error: 'Failed', stopped: 'Stopped' })

function cancelReplyFrame(): void {
  if (replyFrame !== undefined)
    cancelAnimationFrame(replyFrame)
  replyFrame = undefined
}

watch([() => props.turn.reply, () => props.turn.state], ([text, state]) => {
  if (state !== 'working' || !text) {
    cancelReplyFrame()
    reply.value = text
  }
  else if (replyFrame === undefined) {
    replyFrame = requestAnimationFrame(() => {
      replyFrame = undefined
      reply.value = props.turn.reply
    })
  }
})
onBeforeUnmount(cancelReplyFrame)

function duration(value: number): string {
  return value >= 1000 ? `${(value / 1000).toFixed(1)} s` : `${Math.round(value)} ms`
}
async function copy(): Promise<void> {
  try {
    await navigator.clipboard.writeText(props.turn.reply || props.turn.prompt)
    copied.value = true
  }
  catch { copied.value = false }
}
</script>

<template>
  <article class="ai-chat-turn" :data-state="props.turn.state">
    <div class="ai-chat-turn__user">
      <small v-if="props.turn.target">{{ props.turn.target }}</small>
      <p v-if="props.turn.prompt">
        {{ props.turn.prompt }}
      </p>
      <ul v-if="props.turn.input && (props.turn.input.attachments.length || props.turn.input.references.length || props.turn.input.annotations.length)" class="ai-chat-turn__context">
        <li v-for="file in props.turn.input.attachments" :key="file.id">
          {{ file.name }}
        </li>
        <li v-for="reference in props.turn.input.references" :key="reference.id">
          @{{ reference.label }}
        </li>
        <li v-for="(annotation, index) in props.turn.input.annotations" :key="annotation.id" class="ai-chat-turn__annotation">
          <span class="ai-chat-annotations__number" aria-hidden="true">{{ index + 1 }}</span>
          <slot name="annotation" :annotation="annotation">
            {{ annotation.label }} · {{ annotation.text }}
          </slot>
        </li>
      </ul>
      <div v-for="note in props.turn.guidance" :key="note.id" class="ai-chat-turn__guidance">
        <small>{{ props.chinese ? '引导' : 'Guidance' }}</small>
        <p>{{ note.transcript }}</p>
      </div>
    </div>
    <div class="ai-chat-turn__reply">
      <div v-if="props.statusLabel" class="ai-chat-turn__status">
        <LoaderCircle v-if="props.turn.state === 'working'" :size="14" class="ai-chat-spinner" aria-hidden="true" />
        <CircleAlert v-else-if="props.turn.state === 'error'" :size="14" aria-hidden="true" />
        {{ props.statusLabel }}
      </div>
      <ul v-if="props.turn.tasks?.length" class="ai-chat-plan" :aria-label="props.chinese ? '执行计划' : 'Execution plan'">
        <li v-for="task in props.turn.tasks" :key="task.id" :data-state="task.status">
          <Check v-if="task.status === 'done'" :size="13" aria-hidden="true" />
          <LoaderCircle v-else-if="task.status === 'running'" :size="13" class="ai-chat-spinner" aria-hidden="true" />
          <CircleAlert v-else-if="task.status === 'error'" :size="13" aria-hidden="true" />
          <span v-else class="ai-chat-plan__dot" aria-hidden="true" />
          <span>{{ task.label }}<small v-if="task.detail"> · {{ task.detail }}</small></span>
          <small>{{ statusNames[task.status] }}</small>
        </li>
      </ul>
      <details v-for="tool in props.turn.tools" :key="tool.id" class="ai-chat-call" :data-state="tool.status">
        <summary>
          <ChevronRight :size="14" class="ai-chat-chevron" aria-hidden="true" />
          <SquareTerminal :size="14" aria-hidden="true" />
          <span>{{ tool.name }}</span><small>{{ statusNames[tool.status] }}{{ tool.durationMs === undefined ? '' : ` · ${duration(tool.durationMs)}` }}</small>
        </summary>
        <slot name="tool" :tool="tool">
          <template v-if="tool.input !== undefined">
            <strong>{{ props.chinese ? '参数' : 'Input' }}</strong><pre>{{ details(tool.input) }}</pre>
          </template>
          <template v-if="tool.output !== undefined">
            <strong>{{ props.chinese ? '结果' : 'Result' }}</strong><pre>{{ details(tool.output) }}</pre>
          </template>
          <p v-if="tool.error" class="ai-chat-error">
            {{ tool.error }}
          </p>
        </slot>
      </details>
      <Suspense v-if="reply && richReply">
        <ChatMarkdown :text="reply" :streaming="props.turn.state === 'working'" />
        <template #fallback>
          <p>{{ reply }}</p>
        </template>
      </Suspense>
      <p v-else-if="reply">
        {{ reply }}
      </p>
      <slot />
      <footer v-if="props.actions && props.turn.state !== 'working'" class="ai-chat-turn__actions">
        <button type="button" class="ai-chat-icon" :aria-label="copyLabel" :title="copyLabel" @click="copy">
          <component :is="copied ? Check : Copy" :size="14" aria-hidden="true" />
        </button>
        <button v-if="props.canEdit" type="button" class="ai-chat-icon" :aria-label="props.chinese ? '编辑消息' : 'Edit message'" :title="props.chinese ? '编辑消息' : 'Edit message'" @click="emit('edit')">
          <Pencil :size="14" aria-hidden="true" />
        </button>
        <button v-if="props.canRetry" type="button" class="ai-chat-icon" :aria-label="props.chinese ? (stopped ? '重试消息' : '重新生成') : (stopped ? 'Retry message' : 'Regenerate')" :title="props.chinese ? (stopped ? '重试消息' : '重新生成') : (stopped ? 'Retry message' : 'Regenerate')" @click="emit('retry')">
          <RotateCcw :size="14" aria-hidden="true" />
        </button>
        <span v-if="props.turn.usage" class="ai-chat-usage" :title="`Input: ${props.turn.usage.input ?? '—'} · Output: ${props.turn.usage.output ?? '—'}`">{{ (props.turn.usage.total ?? ((props.turn.usage.input ?? 0) + (props.turn.usage.output ?? 0))).toLocaleString() }} tokens</span>
      </footer>
    </div>
  </article>
</template>
