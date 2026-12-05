<script setup lang="ts" generic="Turn extends ChatTurn">
import type { ChatAnnotation, ChatTool, ChatTurn } from '../types'
import { ArrowDown } from '@lucide/vue'
import { useVirtualizer } from '@tanstack/vue-virtual'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import ChatTurnView from './ChatTurnView.vue'

const props = defineProps<{
  turns: readonly Turn[]
  chinese?: boolean
  label?: string
  statusLabel?: (turn: Turn) => string
  actions?: boolean
  canRetry?: (turn: Turn) => boolean
  canEdit?: (turn: Turn) => boolean
}>()
const emit = defineEmits<{ edit: [turn: Turn], retry: [turn: Turn] }>()
defineSlots<{
  empty?: () => unknown
  tool?: (scope: { tool: ChatTool }) => unknown
  annotation?: (scope: { annotation: ChatAnnotation }) => unknown
  turn?: (scope: { turn: Turn }) => unknown
}>()
const scroller = useTemplateRef<HTMLElement>('scroller')
const list = useTemplateRef<HTMLElement>('list')
const following = ref(true)
const virtual = computed(() => props.turns.length >= 40)
const layout = useVirtualizer(computed(() => ({
  count: virtual.value ? props.turns.length : 0,
  getScrollElement: () => scroller.value,
  getItemKey: (index: number) => props.turns[index]!.id,
  estimateSize: () => 148,
  overscan: 6,
})))
const rows = computed(() => virtual.value ? layout.value.getVirtualItems() : props.turns.map((turn, index) => ({ key: turn.id, index, start: 0 })))
let observer: ResizeObserver | undefined
let frame = 0
let followedScrollTop: number | undefined

function scrollChanged(): void {
  const node = scroller.value
  if (node?.clientHeight && (!following.value || node.scrollTop !== followedScrollTop))
    following.value = node.scrollHeight - node.scrollTop - node.clientHeight < 36
}

function scrollToLatest(): void {
  following.value = true
  scheduleLatest()
}

function scheduleLatest(): void {
  if (!following.value || frame)
    return
  frame = requestAnimationFrame(() => {
    frame = 0
    const node = scroller.value
    if (following.value && node?.clientHeight) {
      node.scrollTop = node.scrollHeight
      followedScrollTop = node.scrollTop
    }
  })
}

function measure(marker: unknown): void {
  if (virtual.value && (marker === null || marker instanceof HTMLElement))
    layout.value.measureElement(marker)
}

watch(() => props.turns[0]?.id, () => void nextTick(scrollToLatest))
watch(() => props.turns.length, scheduleLatest, { flush: 'post' })
onMounted(() => {
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(scheduleLatest)
    if (list.value)
      observer.observe(list.value)
    if (scroller.value)
      observer.observe(scroller.value)
  }
  scheduleLatest()
})
onBeforeUnmount(() => {
  observer?.disconnect()
  if (frame)
    cancelAnimationFrame(frame)
})
defineExpose({ scrollToLatest, height: () => scroller.value?.clientHeight })
</script>

<template>
  <div class="ai-chat-thread">
    <div ref="scroller" class="ai-chat-thread__scroll" role="log" :aria-label="props.label ?? (props.chinese ? '对话记录' : 'Conversation')" aria-live="polite" @scroll.passive="scrollChanged">
      <div ref="list" class="ai-chat-thread__list" :class="{ 'is-virtual': virtual }" :data-empty="!props.turns.length" :style="virtual ? { height: `${layout.getTotalSize()}px` } : undefined">
        <slot v-if="!props.turns.length" name="empty" />
        <div v-for="row in rows" :key="String(row.key)" :ref="measure" :data-index="row.index" class="ai-chat-thread__row" :style="virtual ? { transform: `translateY(${row.start}px)` } : undefined">
          <ChatTurnView
            :turn="props.turns[row.index]!"
            :chinese="props.chinese"
            :status-label="props.statusLabel?.(props.turns[row.index]!)"
            :actions="props.actions"
            :can-edit="props.canEdit?.(props.turns[row.index]!)"
            :can-retry="props.canRetry?.(props.turns[row.index]!)"
            @edit="emit('edit', props.turns[row.index]!)"
            @retry="emit('retry', props.turns[row.index]!)"
          >
            <template v-if="$slots.tool" #tool="scope">
              <slot name="tool" v-bind="scope" />
            </template>
            <template v-if="$slots.annotation" #annotation="scope">
              <slot name="annotation" v-bind="scope" />
            </template>
            <slot name="turn" :turn="props.turns[row.index]!" />
          </ChatTurnView>
        </div>
      </div>
    </div>
    <button v-if="!following" type="button" class="ai-chat-jump ai-chat-icon" :aria-label="props.chinese ? '返回最新消息' : 'Jump to latest'" :title="props.chinese ? '返回最新消息' : 'Jump to latest'" @click="scrollToLatest">
      <ArrowDown :size="16" aria-hidden="true" />
    </button>
  </div>
</template>
