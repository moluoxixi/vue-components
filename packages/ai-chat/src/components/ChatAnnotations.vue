<script setup lang="ts" generic="Target">
import type { ChatAnnotation } from '../types'
import { Crosshair, MessageSquareText, Pencil, Trash2 } from '@lucide/vue'
import { computed, onBeforeUnmount, onMounted, useId, useTemplateRef } from 'vue'

const props = defineProps<{
  notes: readonly ChatAnnotation<Target>[]
  chinese?: boolean
  locatable?: boolean
  scopeLabel?: (note: ChatAnnotation<Target>) => string | undefined
}>()
const emit = defineEmits<{ edit: [note: ChatAnnotation<Target>, anchor: HTMLElement], remove: [note: ChatAnnotation<Target>], locate: [note: ChatAnnotation<Target>] }>()
const menu = useTemplateRef<HTMLDetailsElement>('menu')
const trigger = useTemplateRef<HTMLElement>('trigger')
const listId = useId()
const label = computed(() => props.chinese
  ? `${props.notes.length} 条批注`
  : `${props.notes.length} ${props.notes.length === 1 ? 'annotation' : 'annotations'}`)

function close(): void {
  if (menu.value)
    menu.value.open = false
}

function dismiss(event: PointerEvent): void {
  if (event.target instanceof Node && !menu.value?.contains(event.target))
    close()
}

function edit(note: ChatAnnotation<Target>): void {
  if (!trigger.value)
    return
  close()
  emit('edit', note, trigger.value)
}

onMounted(() => document.addEventListener('pointerdown', dismiss))
onBeforeUnmount(() => document.removeEventListener('pointerdown', dismiss))
</script>

<template>
  <details v-if="props.notes.length" ref="menu" class="ai-chat-annotations" @keydown.esc.stop="close(); trigger?.focus()">
    <summary ref="trigger" class="ai-chat-text-button ai-chat-annotations__trigger" :aria-controls="listId">
      <MessageSquareText :size="15" aria-hidden="true" />
      {{ label }}
    </summary>
    <ol :id="listId" role="list" class="ai-chat-popover ai-chat-annotations__list" :aria-label="props.chinese ? '待发送批注' : 'Pending annotations'">
      <li v-for="(note, index) in props.notes" :key="note.id" class="ai-chat-annotations__item">
        <div class="ai-chat-annotations__item-header">
          <span class="ai-chat-annotations__number" aria-hidden="true">{{ index + 1 }}</span>
          <div class="ai-chat-annotations__target" :title="note.label">
            <strong>{{ note.label }}</strong>
            <small v-if="props.scopeLabel?.(note)">{{ props.scopeLabel(note) }}</small>
          </div>
          <button v-if="props.locatable" type="button" class="ai-chat-icon" :title="props.chinese ? '定位批注' : 'Locate annotation'" :aria-label="props.chinese ? `定位批注 ${note.label}` : `Locate annotation for ${note.label}`" @click="close(); emit('locate', note)">
            <Crosshair :size="15" aria-hidden="true" />
          </button>
          <button type="button" class="ai-chat-icon" :title="props.chinese ? '编辑批注' : 'Edit annotation'" :aria-label="props.chinese ? `编辑批注 ${note.label}` : `Edit annotation for ${note.label}`" aria-haspopup="dialog" @click="edit(note)">
            <Pencil :size="15" aria-hidden="true" />
          </button>
          <button type="button" class="ai-chat-icon" :title="props.chinese ? '移除批注' : 'Remove annotation'" :aria-label="props.chinese ? `移除批注 ${note.label}` : `Remove annotation for ${note.label}`" @click="emit('remove', note); trigger?.focus()">
            <Trash2 :size="15" aria-hidden="true" />
          </button>
        </div>
        <p>{{ note.text }}</p>
      </li>
    </ol>
  </details>
</template>
