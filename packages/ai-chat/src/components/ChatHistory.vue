<script setup lang="ts">
import { Archive, ArchiveRestore, ArrowLeft, ChevronDown, History, MessagesSquare, Plus, Trash2 } from '@lucide/vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'

const props = defineProps<{
  sessions: readonly { id: string, title: string, archived?: boolean }[]
  activeId: string
  chinese?: boolean
  disabledReason?: string
  triggerLabel?: string
}>()
const emit = defineEmits<{ create: [], select: [id: string], archive: [id: string, archived: boolean], remove: [id: string] }>()
const menu = useTemplateRef<HTMLDetailsElement>('menu')
const createButton = useTemplateRef<HTMLButtonElement>('createButton')
const archiveToggle = useTemplateRef<HTMLButtonElement>('archiveToggle')
const deleteDialog = useTemplateRef<HTMLDialogElement>('deleteDialog')
const showArchived = ref(false)
const deleteTarget = ref<(typeof props.sessions)[number]>()
const hasArchives = computed(() => props.sessions.some(item => item.archived))
const visibleSessions = computed(() => props.sessions.filter(item => Boolean(item.archived) === showArchived.value))
const archiveLabel = computed(() => showArchived.value
  ? (props.chinese ? '恢复会话' : 'Restore conversation')
  : (props.chinese ? '归档会话' : 'Archive conversation'))
const deleteLabel = computed(() => props.chinese ? '删除会话' : 'Delete conversation')
let titleScroll: { animation: Animation, viewport: HTMLElement } | undefined

function stopTitleScroll(): void {
  if (titleScroll) {
    titleScroll.animation.cancel()
    titleScroll.viewport.style.removeProperty('--ac-history-title-width')
    delete titleScroll.viewport.dataset.scrolling
  }
  titleScroll = undefined
}

function scrollTitle(event: PointerEvent): void {
  stopTitleScroll()
  const row = event.currentTarget
  if (!(row instanceof HTMLElement) || event.pointerType !== 'mouse' || window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    return
  const viewport = row.querySelector<HTMLElement>('.ai-chat-history__title-viewport')
  const text = viewport?.querySelector('.ai-chat-history__title-text')
  const actions = row.querySelector('.ai-chat-history__actions')
  if (!viewport || !text || !actions)
    return
  const rtl = getComputedStyle(row).direction === 'rtl'
  const viewportBounds = viewport.getBoundingClientRect()
  const actionBounds = actions.getBoundingClientRect()
  const width = Math.floor(rtl ? viewportBounds.right - actionBounds.right : actionBounds.left - viewportBounds.left)
  const overflow = Math.ceil(text.getBoundingClientRect().width - width)
  const fade = Number.parseFloat(getComputedStyle(viewport).getPropertyValue('--ac-history-title-fade')) || 10
  if (overflow <= 0 || width <= fade * 2)
    return
  const distance = overflow + fade
  viewport.style.setProperty('--ac-history-title-width', `${width}px`)
  viewport.dataset.scrolling = ''
  const animation = text.animate({ transform: ['translateX(0)', `translateX(${rtl ? distance : -distance}px)`] }, {
    delay: 240,
    duration: distance * 20,
    fill: 'both',
  })
  titleScroll = { animation, viewport }
}

function updatePanel(): void {
  if (!menu.value?.open) {
    stopTitleScroll()
    showArchived.value = false
  }
}

function close(): void {
  if (menu.value)
    menu.value.open = false
}
function outside(event: PointerEvent): void {
  if (event.target instanceof Node && !menu.value?.contains(event.target))
    close()
}

function archive(id: string): void {
  emit('archive', id, !showArchived.value)
  void nextTick(() => (archiveToggle.value ?? createButton.value)?.focus())
}

function requestDelete(item: (typeof props.sessions)[number]): void {
  deleteTarget.value = item
  deleteDialog.value?.showModal()
}

function confirmDelete(): void {
  if (!deleteTarget.value || props.disabledReason)
    return
  const { id } = deleteTarget.value
  deleteDialog.value?.close()
  emit('remove', id)
  void nextTick(() => (archiveToggle.value ?? createButton.value)?.focus())
}

onMounted(() => document.addEventListener('pointerdown', outside))
onBeforeUnmount(() => {
  stopTitleScroll()
  document.removeEventListener('pointerdown', outside)
})
</script>

<template>
  <details ref="menu" class="ai-chat-history" @toggle="updatePanel" @keydown.esc.stop="close(); menu?.querySelector('summary')?.focus()">
    <summary :aria-label="props.chinese ? '历史会话' : 'Chat history'" :title="props.triggerLabel ?? (props.chinese ? '历史会话' : 'Chat history')">
      <template v-if="props.triggerLabel">
        <MessagesSquare :size="16" aria-hidden="true" />
        <span>{{ props.triggerLabel }}</span>
        <ChevronDown :size="13" aria-hidden="true" />
      </template>
      <History v-else :size="16" aria-hidden="true" />
    </summary>
    <div class="ai-chat-popover ai-chat-history__panel" role="group" :aria-label="props.chinese ? '会话列表' : 'Conversations'">
      <span v-if="!showArchived" :title="props.disabledReason" :tabindex="props.disabledReason ? 0 : undefined">
        <button ref="createButton" type="button" class="ai-chat-text-button" :disabled="Boolean(props.disabledReason)" @click="emit('create'); close()"><Plus :size="16" aria-hidden="true" />{{ props.chinese ? '新会话' : 'New conversation' }}</button>
      </span>
      <ul class="ai-chat-history__list">
        <li v-for="item in visibleSessions" :key="item.id" :data-current="props.activeId === item.id" @pointerenter="scrollTitle" @pointerleave="stopTitleScroll">
          <span v-if="showArchived" class="ai-chat-history__title" :title="item.title">
            <span class="ai-chat-history__title-viewport">
              <span class="ai-chat-history__title-text">{{ item.title }}</span>
            </span>
          </span>
          <span v-else class="ai-chat-history__title" :title="props.disabledReason ?? item.title" :tabindex="props.disabledReason ? 0 : undefined">
            <button type="button" class="ai-chat-text-button" :aria-current="props.activeId === item.id ? 'true' : undefined" :disabled="Boolean(props.disabledReason)" @click="emit('select', item.id); close()">
              <span class="ai-chat-history__title-viewport">
                <span class="ai-chat-history__title-text">{{ item.title }}</span>
              </span>
            </button>
          </span>
          <div class="ai-chat-history__actions">
            <span :title="props.disabledReason ?? archiveLabel" :tabindex="props.disabledReason ? 0 : undefined">
              <button type="button" class="ai-chat-icon" :aria-label="archiveLabel" :disabled="Boolean(props.disabledReason)" @click="archive(item.id)">
                <component :is="showArchived ? ArchiveRestore : Archive" :size="15" aria-hidden="true" />
              </button>
            </span>
            <span :title="props.disabledReason ?? deleteLabel" :tabindex="props.disabledReason ? 0 : undefined">
              <button type="button" class="ai-chat-icon ai-chat-history__delete" :aria-label="deleteLabel" aria-haspopup="dialog" :disabled="Boolean(props.disabledReason)" @click="requestDelete(item)">
                <Trash2 :size="15" aria-hidden="true" />
              </button>
            </span>
          </div>
        </li>
      </ul>
      <button v-if="hasArchives || showArchived" ref="archiveToggle" type="button" class="ai-chat-text-button ai-chat-history__switch" @click="showArchived = !showArchived">
        <ArrowLeft v-if="showArchived" :size="15" aria-hidden="true" />
        <Archive v-else :size="15" aria-hidden="true" />
        {{ showArchived ? (props.chinese ? '返回会话列表' : 'Back to conversations') : (props.chinese ? '已归档' : 'Archived') }}
      </button>
    </div>
    <dialog ref="deleteDialog" class="ai-chat-history__confirm" :aria-label="deleteLabel" @close="deleteTarget = undefined" @keydown.esc.stop>
      <h2>{{ deleteLabel }}</h2>
      <p>{{ props.chinese ? `删除「${deleteTarget?.title ?? ''}」后，该会话无法恢复。` : `Delete “${deleteTarget?.title ?? ''}”? This conversation cannot be restored.` }}</p>
      <div class="ai-chat-history__confirm-actions">
        <button type="button" class="ai-chat-text-button" autofocus @click="deleteDialog?.close()">
          {{ props.chinese ? '取消' : 'Cancel' }}
        </button>
        <span :title="props.disabledReason" :tabindex="props.disabledReason ? 0 : undefined">
          <button type="button" class="ai-chat-text-button ai-chat-history__delete" :disabled="Boolean(props.disabledReason)" @click="confirmDelete">{{ props.chinese ? '删除' : 'Delete' }}</button>
        </span>
      </div>
    </dialog>
  </details>
</template>
