<script setup lang="ts">
import { Check, Scan, X } from '@lucide/vue'
import { computed, ref, useTemplateRef } from 'vue'

const props = defineProps<{ label: string, initialText: string, chinese?: boolean, editing?: boolean }>()
const emit = defineEmits<{ save: [text: string], draft: [text: string], close: [reason: 'cancel' | 'dismiss'] }>()
const field = useTemplateRef<HTMLTextAreaElement>('field')
const text = ref(props.initialText)
const empty = computed(() => text.value.trim() ? undefined : (props.chinese ? '输入批注后可添加。' : 'Write a note to add the annotation.'))
const editing = computed(() => props.editing ?? Boolean(props.initialText))
const confirmLabel = computed(() => editing.value
  ? (props.chinese ? '保存批注' : 'Save annotation')
  : (props.chinese ? '加入 Agent' : 'Add to Agent'))

function update(event: Event): void {
  text.value = (event.currentTarget as HTMLTextAreaElement).value
  emit('draft', text.value)
}

function save(): void {
  if (!empty.value)
    emit('save', text.value.trim())
}
function shortcut(event: KeyboardEvent): void {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault()
    save()
  }
}
defineExpose({ focus: () => field.value?.focus() })
</script>

<template>
  <form class="ai-chat-annotation-editor" role="dialog" :aria-label="props.chinese ? '组件批注' : 'Element annotation'" @submit.prevent="save" @keydown.esc.prevent.stop="emit('close', 'dismiss')">
    <div class="ai-chat-annotation-editor__target" :title="props.label">
      <Scan :size="13" aria-hidden="true" />
      <span>{{ props.label }}</span>
    </div>
    <div class="ai-chat-annotation-editor__entry">
      <textarea ref="field" :value="text" rows="1" maxlength="8000" :aria-label="props.chinese ? '批注内容' : 'Annotation text'" :placeholder="props.chinese ? '添加批注…' : 'Add an annotation…'" @input="update" @keydown="shortcut" />
      <div class="ai-chat-annotation-editor__actions">
        <button type="button" class="ai-chat-icon" :title="props.chinese ? '取消' : 'Cancel'" :aria-label="props.chinese ? '取消' : 'Cancel'" @click="emit('close', 'cancel')">
          <X :size="16" aria-hidden="true" />
        </button>
        <span :title="empty ?? `${confirmLabel} · Enter`" :tabindex="empty ? 0 : undefined">
          <button type="submit" class="ai-chat-submit" :aria-label="confirmLabel" :disabled="Boolean(empty)">
            <Check :size="17" aria-hidden="true" />
          </button>
        </span>
      </div>
    </div>
  </form>
</template>
