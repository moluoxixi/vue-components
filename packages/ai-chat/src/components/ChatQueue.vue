<script setup lang="ts" generic="Request extends ChatQueueEntry">
import type { ChatQueueEntry } from '../types'
import { ArrowDown, ArrowUp, CornerDownRight, ListEnd, MoreHorizontal, Pencil, Trash2 } from '@lucide/vue'
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue'

const props = defineProps<{
  chinese?: boolean
  items: readonly Request[]
  paused?: boolean
  resumeReason?: string
  waitingReason?: string
  steerReason?: string
  steerTargetReason?: (request: Request) => string | undefined
  sendNowReason?: string
  steeringId?: string
  targetReason?: (request: Request) => string | undefined
  editingId?: string
  draftText?: (request: Request) => string
  editReason?: (request: Request, text: string) => string | undefined
}>()
const emit = defineEmits<{
  'steer': [request: Request]
  'sendNow': [request: Request]
  'remove': [request: Request]
  'resume': []
  'update:editingId': [id: string | undefined]
  'save': [request: Request, text: string]
  'move': [request: Request, index: number]
}>()
const label = computed(() => props.chinese ? '待办消息' : 'Queued messages')
const steerLabel = computed(() => props.chinese ? '引导' : 'Steer')
const sendLabel = computed(() => props.chinese ? '立即发送' : 'Send now')
const removeLabel = computed(() => props.chinese ? '删除待办' : 'Remove queued message')
const editLabel = computed(() => props.chinese ? '编辑待办' : 'Edit queued message')
const moreLabel = computed(() => props.chinese ? '更多待办操作' : 'More queued message actions')
const menuId = useId()
const holdReason = computed(() => props.editingId
  ? (props.chinese ? '先保存或取消正在编辑的消息。' : 'Save or cancel the message being edited.')
  : props.steeringId ? (props.chinese ? '等引导发送完成。' : 'Wait for the guidance to be sent.') : undefined)
const editing = computed(() => props.items.find(item => item.id === props.editingId))
const field = useTemplateRef<HTMLTextAreaElement[]>('field')
const draft = ref('')
const saveReason = computed(() => editing.value && props.editReason?.(editing.value, draft.value.trim()))
const draggedId = ref<string>()
const draggedIndex = computed(() => props.items.findIndex(item => item.id === draggedId.value))
const dropIndex = ref<number>()
const dropEdge = computed(() => {
  if (dropIndex.value === undefined || draggedIndex.value < 0 || draggedIndex.value === dropIndex.value)
    return undefined
  return draggedIndex.value < dropIndex.value ? 'after' : 'before'
})
const expandedId = ref<string>()
const canReorder = computed(() => Boolean(props.draftText && props.items.length > 1 && !holdReason.value))
let editRow: HTMLElement | null = null

function positionMenu(event: MouseEvent): void {
  if (!(event.currentTarget instanceof HTMLButtonElement) || !event.currentTarget.popoverTargetElement)
    return
  const menu = event.currentTarget.popoverTargetElement as HTMLElement
  const anchor = event.currentTarget.getBoundingClientRect()
  menu.style.right = `${Math.max(8, window.innerWidth - anchor.right)}px`
  menu.style.top = anchor.top < 100 ? `${anchor.bottom + 6}px` : 'auto'
  menu.style.bottom = anchor.top < 100 ? 'auto' : `${window.innerHeight - anchor.top + 6}px`
}

function closeMenu(event: MouseEvent): void {
  if (event.currentTarget instanceof HTMLElement)
    event.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover()
}

function handleMenuEscape(event: KeyboardEvent): void {
  if (event.currentTarget instanceof HTMLButtonElement && event.currentTarget.popoverTargetElement?.matches(':popover-open'))
    event.stopPropagation()
}

function beginEdit(item: Request, event: MouseEvent): void {
  if (holdReason.value || !props.draftText)
    return
  editRow = event.currentTarget instanceof HTMLElement ? event.currentTarget.closest('li') : null
  closeMenu(event)
  draft.value = props.draftText(item)
  emit('update:editingId', item.id)
  void nextTick(() => field.value?.[0]?.focus())
}

function closeEdit(): void {
  emit('update:editingId', undefined)
  const row = editRow
  editRow = null
  void nextTick(() => row?.querySelector<HTMLButtonElement>('[popovertarget]')?.focus())
}

function save(item: Request): void {
  if (saveReason.value)
    return
  emit('save', item, draft.value.trim())
  closeEdit()
}

function steerBlock(item: Request): string | undefined {
  return holdReason.value || props.steerReason || props.steerTargetReason?.(item) || props.targetReason?.(item)
}

function sendBlock(item: Request): string | undefined {
  return holdReason.value || props.sendNowReason || props.targetReason?.(item)
}

function startDrag(item: Request, event: DragEvent): void {
  const row = event.currentTarget instanceof HTMLElement ? event.currentTarget.closest('li') : null
  if (!event.dataTransfer || !canReorder.value || !row) {
    event.preventDefault()
    return
  }
  const bounds = row.getBoundingClientRect()
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', item.id)
  event.dataTransfer.setDragImage(row, event.clientX - bounds.left, event.clientY - bounds.top)
  draggedId.value = item.id
}

function dragOver(index: number, event: DragEvent): void {
  if (draggedIndex.value >= 0 && canReorder.value && event.dataTransfer) {
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    dropIndex.value = index
  }
}

function finishDrag(): void {
  draggedId.value = undefined
  dropIndex.value = undefined
}

function drop(index: number, event: DragEvent): void {
  const item = props.items[draggedIndex.value]
  if (item && canReorder.value) {
    event.preventDefault()
    emit('move', item, index)
  }
  finishDrag()
}
</script>

<template>
  <section v-if="props.items.length" class="ai-chat-queue" :aria-label="label">
    <ul>
      <li
        v-for="(item, index) in props.items" :key="item.id"
        :data-dragging="draggedId === item.id" :data-drop="dropIndex === index ? dropEdge : undefined"
        @dragover="dragOver(index, $event)" @drop="drop(index, $event)"
      >
        <form v-if="props.editingId === item.id" class="ai-chat-queue__edit" @submit.prevent="save(item)" @keydown.esc.stop.prevent="closeEdit">
          <textarea ref="field" v-model="draft" rows="2" maxlength="8000" :aria-label="editLabel" />
          <div class="ai-chat-queue__edit-actions">
            <span :title="index ? (props.chinese ? '上移' : 'Move earlier') : (props.chinese ? '已经排在第一条。' : 'This message is already first.')" :tabindex="index ? undefined : 0">
              <button type="button" class="ai-chat-icon" :aria-label="props.chinese ? '上移待办' : 'Move queued message earlier'" :disabled="index === 0" @click="emit('move', item, index - 1)"><ArrowUp :size="15" aria-hidden="true" /></button>
            </span>
            <span :title="index < props.items.length - 1 ? (props.chinese ? '下移' : 'Move later') : (props.chinese ? '已经排在最后一条。' : 'This message is already last.')" :tabindex="index === props.items.length - 1 ? 0 : undefined">
              <button type="button" class="ai-chat-icon" :aria-label="props.chinese ? '下移待办' : 'Move queued message later'" :disabled="index === props.items.length - 1" @click="emit('move', item, index + 1)"><ArrowDown :size="15" aria-hidden="true" /></button>
            </span>
            <button type="button" class="ai-chat-text-button ai-chat-queue__cancel" @click="closeEdit">
              {{ props.chinese ? '取消' : 'Cancel' }}
            </button>
            <span :title="saveReason" :tabindex="saveReason ? 0 : undefined">
              <button type="submit" class="ai-chat-primary" :disabled="Boolean(saveReason)">{{ props.chinese ? '保存消息' : 'Save message' }}</button>
            </span>
          </div>
        </form>
        <template v-else>
          <span class="ai-chat-queue__grip" :draggable="canReorder" :title="canReorder ? (props.chinese ? '拖动排序' : 'Drag to reorder') : undefined" @dragstart="startDrag(item, $event)" @dragend="finishDrag"><ListEnd :size="16" aria-hidden="true" /></span>
          <div class="ai-chat-queue__message">
            <button
              type="button" class="ai-chat-text-button ai-chat-queue__preview" :aria-expanded="expandedId === item.id" :draggable="canReorder"
              @dragstart="startDrag(item, $event)" @dragend="finishDrag" @click="expandedId = expandedId === item.id ? undefined : item.id"
            >
              {{ item.transcript }}
            </button>
            <small v-if="props.targetReason?.(item)">{{ props.targetReason(item) }}</small>
          </div>
          <div class="ai-chat-queue__actions">
            <span :title="steerBlock(item) ?? (props.chinese ? '把这条消息加入正在执行的任务' : 'Add this message to the running task')" :tabindex="steerBlock(item) ? 0 : undefined">
              <button type="button" class="ai-chat-text-button" :aria-label="steerLabel" :disabled="Boolean(steerBlock(item))" @click="emit('steer', item)">
                <CornerDownRight :size="15" aria-hidden="true" /><span>{{ steerLabel }}</span>
              </button>
            </span>
            <span :title="holdReason || removeLabel" :tabindex="holdReason ? 0 : undefined">
              <button type="button" class="ai-chat-icon" :aria-label="removeLabel" :disabled="Boolean(holdReason)" @click="emit('remove', item)">
                <Trash2 :size="15" aria-hidden="true" />
              </button>
            </span>
            <button type="button" class="ai-chat-icon" :aria-label="moreLabel" :title="moreLabel" :popovertarget="`${menuId}-${item.id}`" @click="positionMenu" @keydown.esc="handleMenuEscape">
              <MoreHorizontal :size="16" aria-hidden="true" />
            </button>
            <div :id="`${menuId}-${item.id}`" popover="auto" class="ai-chat-popover ai-chat-queue__menu" role="group" :aria-label="moreLabel" @keydown.esc.stop>
              <span :title="sendBlock(item)" :tabindex="sendBlock(item) ? 0 : undefined">
                <button type="button" class="ai-chat-text-button" :disabled="Boolean(sendBlock(item))" @click="closeMenu($event); emit('sendNow', item)">
                  <ArrowUp :size="15" aria-hidden="true" />{{ sendLabel }}
                </button>
              </span>
              <span v-if="props.draftText" :title="holdReason" :tabindex="holdReason ? 0 : undefined">
                <button type="button" class="ai-chat-text-button" :disabled="Boolean(holdReason)" @click="beginEdit(item, $event)">
                  <Pencil :size="15" aria-hidden="true" />{{ editLabel }}
                </button>
              </span>
            </div>
          </div>
        </template>
      </li>
    </ul>
    <div v-if="props.paused || props.waitingReason" class="ai-chat-queue__status">
      <p v-if="props.waitingReason" role="status">
        {{ props.waitingReason }}
      </p>
      <span v-if="props.paused" :title="props.resumeReason" :tabindex="props.resumeReason ? 0 : undefined">
        <button type="button" class="ai-chat-text-button" :disabled="Boolean(props.resumeReason)" @click="emit('resume')">
          {{ props.chinese ? '继续队列' : 'Resume queue' }}
        </button>
      </span>
    </div>
  </section>
</template>
