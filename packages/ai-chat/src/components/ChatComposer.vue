<script setup lang="ts">
import type { ChatAttachment, ChatReference } from '../types'
import { ArrowUp, CornerDownRight, File, ListEnd, Paperclip, Square, X } from '@lucide/vue'
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import { prepareChatFiles } from '../services'

const props = withDefaults(defineProps<{
  modelValue: string
  label?: string
  placeholder?: string
  chinese?: boolean
  attachments?: readonly ChatAttachment[]
  references?: readonly ChatReference[]
  suggestions?: readonly ChatReference[]
  allowAttachments?: boolean
  allowImages?: boolean
  busy?: boolean
  queued?: boolean
  steering?: { reason?: string }
  disabledReason?: string
  stopReason?: string
  maxLength?: number
}>(), { maxLength: 8000 })
const emit = defineEmits<{
  'update:modelValue': [value: string]
  'update:attachments': [files: ChatAttachment[]]
  'reference': [item: ChatReference]
  'removeReference': [item: ChatReference]
  'locateReference': [item: ChatReference]
  'submit': []
  'steer': []
  'stop': []
}>()
const input = useTemplateRef<HTMLTextAreaElement>('input')
const fileInput = useTemplateRef<HTMLInputElement>('files')
const suggestionsId = useId()
const selection = ref<{ start: number, end: number, query: string }>()
const active = ref(0)
const attaching = ref(false)
const attachmentError = ref('')
const matches = computed(() => props.suggestions?.filter(item =>
  !props.references?.some(reference => reference.id === item.id)
  && item.label.toLowerCase().includes(selection.value?.query.toLowerCase() ?? ''),
).slice(0, 8) ?? [])
const submitName = computed(() => props.queued ? (props.chinese ? '加入待办' : 'Queue message') : (props.chinese ? '发送' : 'Send'))
const submitHint = computed(() => props.busy && props.steering && !props.steering.reason
  ? `${submitName.value} (Enter) · ${props.chinese ? '引导' : 'Steer'} (⌘ / Ctrl + Enter)`
  : submitName.value)
const sendReason = computed(() => props.disabledReason || (attaching.value ? (props.chinese ? '附件读取后可发送。' : 'Wait for attachments to finish loading.') : undefined))
const steerName = computed(() => props.chinese ? '引导当前任务' : 'Steer current task')
const steerReason = computed(() => props.steering?.reason || sendReason.value)
const showPrimaryStop = computed(() => props.busy && Boolean(sendReason.value) && !props.modelValue.trim())

function resize(): void {
  const field = input.value
  if (!field || !field.clientWidth)
    return
  field.style.height = '0px'
  field.style.height = `${Math.min(field.scrollHeight, 132)}px`
}

function updateSearch(field: HTMLTextAreaElement): void {
  const end = field.selectionStart
  const match = /(?:^|\s)@([^\s@]*)$/.exec(field.value.slice(0, end))
  selection.value = match && props.suggestions?.length ? { start: end - match[1]!.length - 1, end, query: match[1]! } : undefined
  active.value = 0
}

function inputText(event: Event): void {
  const field = event.currentTarget as HTMLTextAreaElement
  emit('update:modelValue', field.value)
  updateSearch(field)
}

function acceptReference(item: ChatReference): void {
  const range = selection.value
  if (!range)
    return
  emit('update:modelValue', props.modelValue.slice(0, range.start) + props.modelValue.slice(range.end))
  selection.value = undefined
  emit('reference', item)
  void nextTick(() => {
    input.value?.focus()
    input.value?.setSelectionRange(range.start, range.start)
  })
}

function submit(): void {
  if (!sendReason.value) {
    selection.value = undefined
    emit('submit')
  }
}

function steer(): void {
  if (!steerReason.value) {
    selection.value = undefined
    emit('steer')
  }
}

function keydown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229)
    return
  if (selection.value && event.key === 'Escape') {
    event.stopPropagation()
    selection.value = undefined
    return
  }
  if (selection.value && matches.value.length && ['ArrowDown', 'ArrowUp', 'Enter', 'Tab'].includes(event.key) && !event.shiftKey && !event.metaKey && !event.ctrlKey) {
    event.preventDefault()
    if (event.key === 'Enter' || event.key === 'Tab')
      acceptReference(matches.value[active.value]!)
    else
      active.value = (active.value + (event.key === 'ArrowDown' ? 1 : -1) + matches.value.length) % matches.value.length
    return
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    if (props.busy && props.steering && (event.metaKey || event.ctrlKey))
      steer()
    else
      submit()
  }
}

async function addFiles(files: File[]): Promise<void> {
  if (!props.allowAttachments || !files.length || attaching.value)
    return
  const existing = props.attachments?.slice() ?? []
  attachmentError.value = ''
  attaching.value = true
  try {
    const prepared = await prepareChatFiles(files, existing, Boolean(props.allowImages))
    if ((props.attachments?.length ?? 0) === existing.length && existing.every((item, index) => item.id === props.attachments?.[index]?.id))
      emit('update:attachments', [...existing, ...prepared])
  }
  catch (error) {
    attachmentError.value = error instanceof Error && error.message === 'ATTACHMENT_LIMIT'
      ? (props.chinese ? '最多添加 4 个附件，总大小不超过 2 MB。' : 'Attach up to four files, with a total size under 2 MB.')
      : (props.chinese ? '无法读取此附件。请用文本文件，或选择支持图片的模型。' : 'This attachment could not be read. Use a text file or an image-capable model.')
  }
  finally { attaching.value = false }
}

function picked(event: Event): void {
  const field = event.currentTarget as HTMLInputElement
  void addFiles(Array.from(field.files ?? []))
  field.value = ''
}

function paste(event: ClipboardEvent): void {
  if (!props.allowAttachments)
    return
  const files = Array.from(event.clipboardData?.files ?? [])
  if (files.length) {
    event.preventDefault()
    void addFiles(files)
  }
}

watch(() => props.modelValue, resize, { flush: 'post' })
watch(matches, () => active.value = Math.min(active.value, Math.max(0, matches.value.length - 1)))
defineExpose({
  focus: () => {
    input.value?.focus()
    resize()
  },
  resize,
})
</script>

<template>
  <form class="ai-chat-composer" @submit.prevent="submit">
    <slot name="before" />
    <ul v-if="props.attachments?.length || props.references?.length" class="ai-chat-chips" :aria-label="props.chinese ? '附件与引用' : 'Attachments and references'">
      <li v-for="file in props.attachments" :key="file.id">
        <img v-if="/^data:image\/(png|jpeg|webp|gif);base64,/i.test(file.data)" :src="file.data" alt="">
        <File v-else :size="14" aria-hidden="true" />
        <span>{{ file.name }}</span>
        <button type="button" class="ai-chat-icon" :aria-label="props.chinese ? `移除附件 ${file.name}` : `Remove attachment ${file.name}`" @click="emit('update:attachments', props.attachments?.filter(item => item.id !== file.id) ?? [])">
          <X :size="14" aria-hidden="true" />
        </button>
      </li>
      <li v-for="item in props.references" :key="item.id">
        <button type="button" class="ai-chat-reference" @click="emit('locateReference', item)">
          @{{ item.label }}
        </button>
        <button type="button" class="ai-chat-icon" :aria-label="props.chinese ? `移除引用 ${item.label}` : `Remove reference ${item.label}`" @click="emit('removeReference', item)">
          <X :size="14" aria-hidden="true" />
        </button>
      </li>
    </ul>
    <div class="ai-chat-input-wrap">
      <textarea
        ref="input"
        class="ai-chat-input"
        rows="1"
        :aria-label="props.label ?? (props.chinese ? '输入消息' : 'Message')"
        :value="props.modelValue"
        :placeholder="props.placeholder"
        :maxlength="props.maxLength"
        :aria-controls="selection ? suggestionsId : undefined"
        :aria-activedescendant="selection && matches.length ? `${suggestionsId}-${active}` : undefined"
        @input="inputText"
        @keydown="keydown"
        @paste="paste"
        @focus="resize"
        @blur="selection = undefined"
      />
      <div v-if="selection" :id="suggestionsId" class="ai-chat-popover ai-chat-suggestions" role="listbox" :aria-label="props.chinese ? '可引用对象' : 'Reference suggestions'">
        <button
          v-for="(item, index) in matches" :id="`${suggestionsId}-${index}`" :key="item.id"
          type="button" role="option" :aria-selected="active === index"
          @pointerdown.prevent
          @click="acceptReference(item)"
        >
          @ {{ item.label }}
        </button>
        <p v-if="!matches.length">
          {{ props.chinese ? '没有匹配的引用' : 'No matching references' }}
        </p>
      </div>
    </div>
    <p v-if="attachmentError" class="ai-chat-error" role="alert">
      {{ attachmentError }}
    </p>
    <div class="ai-chat-toolbar">
      <div class="ai-chat-toolbar__start">
        <span v-if="props.allowAttachments" :title="attaching ? (props.chinese ? '正在读取附件' : 'Reading attachments') : (props.chinese ? '添加附件' : 'Attach files')">
          <button type="button" class="ai-chat-icon" :disabled="attaching" :aria-label="props.chinese ? '添加附件' : 'Attach files'" @click="fileInput?.click()">
            <Paperclip :size="17" aria-hidden="true" />
          </button>
        </span>
        <input v-if="props.allowAttachments" ref="files" type="file" multiple hidden :accept="props.allowImages ? 'image/png,image/jpeg,image/webp,image/gif,.txt,.md,.csv,.json,.vue,.ts,.js,.css,.html' : '.txt,.md,.csv,.json,.vue,.ts,.js,.css,.html'" @change="picked">
        <slot name="start" />
      </div>
      <div class="ai-chat-toolbar__end">
        <slot name="end" />
        <span v-if="props.busy" :title="props.stopReason ?? (props.chinese ? '停止' : 'Stop')" :tabindex="props.stopReason ? 0 : undefined">
          <button type="button" :class="showPrimaryStop ? 'ai-chat-submit' : 'ai-chat-icon'" :aria-label="props.chinese ? '停止' : 'Stop'" :disabled="Boolean(props.stopReason)" @click="emit('stop')">
            <Square :size="16" :fill="showPrimaryStop ? 'currentColor' : 'none'" aria-hidden="true" />
          </button>
        </span>
        <span v-if="props.busy && props.steering && !showPrimaryStop" :title="steerReason || `${steerName} · ⌘ / Ctrl + Enter`" :tabindex="steerReason ? 0 : undefined">
          <button type="button" class="ai-chat-icon" :aria-label="steerName" :disabled="Boolean(steerReason)" @click="steer"><CornerDownRight :size="17" aria-hidden="true" /></button>
        </span>
        <span v-if="!showPrimaryStop" :title="sendReason ?? submitHint" :tabindex="sendReason ? 0 : undefined">
          <button type="submit" class="ai-chat-submit" :aria-label="submitName" :disabled="Boolean(sendReason)">
            <ListEnd v-if="props.queued" :size="17" aria-hidden="true" />
            <ArrowUp v-else :size="19" aria-hidden="true" />
          </button>
        </span>
      </div>
    </div>
  </form>
</template>
