<script setup lang="ts">
import { ChatAnnotationEditor } from '@moluoxixi/ai-chat'
import { useTemplateRef } from 'vue'

const props = defineProps<{
  anchor: { getBoundingClientRect: () => DOMRect }
  label: string
  initialText: string
  chinese: boolean
  editing: boolean
  above?: boolean
}>()
const emit = defineEmits<{ save: [text: string], draft: [text: string], close: [reason: 'cancel' | 'dismiss'] }>()
const editor = useTemplateRef<InstanceType<typeof ChatAnnotationEditor>>('editor')
</script>

<template>
  <ElPopover
    :visible="true"
    :virtual-ref="props.anchor"
    virtual-triggering
    trigger="click"
    :placement="props.above ? 'top-start' : 'bottom-start'"
    :width="326"
    :show-arrow="false"
    :popper-options="{ modifiers: [{ name: 'preventOverflow', options: { padding: 12 } }] }"
    :popper-style="{ maxWidth: 'calc(100vw - 24px)', padding: '0', border: '0', boxShadow: 'none', background: 'transparent' }"
    append-to="#workbench-overlays"
    transition="none"
    @after-enter="editor?.focus()"
  >
    <ChatAnnotationEditor
      ref="editor"
      class="studio-annotation-popup"
      :label="props.label"
      :initial-text="props.initialText"
      :chinese="props.chinese"
      :editing="props.editing"
      @save="emit('save', $event)"
      @draft="emit('draft', $event)"
      @close="emit('close', $event)"
    />
  </ElPopover>
</template>

<style scoped>
.studio-annotation-popup {
  --chat-surface: var(--wb-surface);
  --chat-text: var(--wb-text-strong);
  --chat-muted: var(--wb-muted);
  --chat-line: var(--wb-separator);
  --chat-accent: var(--wb-text-strong);
  --chat-accent-ink: var(--wb-surface);
  --chat-inset: var(--wb-control-bg);
}
</style>
