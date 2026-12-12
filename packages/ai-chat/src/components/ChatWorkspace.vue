<script setup lang="ts">
import type { ChatWorkspaceLayout } from '../types'
import { ChevronDown, ChevronUp, LoaderCircle, Maximize2, MessageCircle, Minus, PanelBottom } from '@lucide/vue'
import { computed, nextTick, onBeforeUnmount, ref, useId, useTemplateRef, watch, watchEffect } from 'vue'

const props = withDefaults(defineProps<{
  layout?: ChatWorkspaceLayout
  collapsed?: boolean
  chinese?: boolean
  label?: string
  busy?: boolean
  status?: string
  hasHistory?: boolean
  /** 首次显示对话记录时才挂载默认插槽，之后收起仍保留内容和滚动位置。 */
  lazyHistory?: boolean
}>(), { layout: 'bottom', label: 'Agent', hasHistory: true })
const emit = defineEmits<{
  'update:layout': [layout: ChatWorkspaceLayout]
  'update:collapsed': [collapsed: boolean]
}>()
const paneId = useId()
const statusId = `${paneId}-status`
const historyId = `${paneId}-history`
const launcher = useTemplateRef<HTMLButtonElement>('launcher')
const minimize = useTemplateRef<HTMLButtonElement>('minimize')
const history = useTemplateRef<HTMLElement>('history')
const historyExpanded = ref(false)
const historyHeight = ref(280)
const panelLayout = ref(props.layout)
const bottom = computed(() => panelLayout.value === 'bottom')
const historyOpen = computed(() => !bottom.value || (props.hasHistory && historyExpanded.value))
const historyMounted = ref(false)
const expandLabel = computed(() => props.chinese ? `展开 ${props.label}` : `Expand ${props.label}`)
const minimizeLabel = computed(() => props.chinese ? `收起 ${props.label}` : `Collapse ${props.label}`)
const layoutLabel = computed(() => bottom.value
  ? (props.chinese ? '打开整页对话' : 'Open full-page chat')
  : (props.chinese ? '返回底部对话' : 'Return to bottom chat'))
const historyLabel = computed(() => historyExpanded.value
  ? (props.chinese ? '收起对话记录' : 'Hide chat history')
  : (props.chinese ? '展开对话记录' : 'Show chat history'))
const historyHint = computed(() => props.busy
  ? `${props.chinese ? '执行中' : 'Working'} · ${historyLabel.value}`
  : historyLabel.value)
const resizeLabel = computed(() => props.chinese ? '调整底部对话高度' : 'Resize bottom chat')
let resizeStart: { pointerId: number, y: number, height: number } | undefined
let hoverTimer: ReturnType<typeof setTimeout> | undefined

function cancelHover(): void {
  clearTimeout(hoverTimer)
}

async function toggleCollapsed(collapsed: boolean, restoreFocus = true): Promise<void> {
  cancelHover()
  emit('update:collapsed', collapsed)
  if (restoreFocus) {
    await nextTick()
    if (Boolean(props.collapsed) !== collapsed)
      return
    const control = collapsed ? launcher.value : minimize.value
    control?.focus({ preventScroll: true })
  }
}

function openOnHover(event: PointerEvent): void {
  if (event.pointerType === 'mouse') {
    cancelHover()
    hoverTimer = setTimeout(toggleCollapsed, 180, false, document.activeElement === launcher.value)
  }
}

function beginResize(event: PointerEvent): void {
  if (event.button !== 0 || !(event.currentTarget instanceof HTMLElement))
    return
  event.currentTarget.setPointerCapture(event.pointerId)
  resizeStart = { pointerId: event.pointerId, y: event.clientY, height: history.value?.offsetHeight ?? historyHeight.value }
}

function setHistoryHeight(height: number): void {
  historyHeight.value = Math.round(Math.min(480, Math.max(72, height)))
}

function resizeHistory(event: PointerEvent): void {
  if (resizeStart?.pointerId === event.pointerId)
    setHistoryHeight(resizeStart.height + resizeStart.y - event.clientY)
}

function resizeWithKeyboard(event: KeyboardEvent): void {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')
    return
  event.preventDefault()
  setHistoryHeight((history.value?.offsetHeight ?? historyHeight.value) + (event.key === 'ArrowUp' ? 24 : -24))
}

watchEffect(() => {
  if (!props.lazyHistory || (historyOpen.value && !props.collapsed))
    historyMounted.value = true
})
watch(() => props.busy, (busy) => {
  if (busy)
    historyExpanded.value = true
})
watch([() => props.layout, () => props.collapsed], ([layout, collapsed]) => {
  // A host can reset the layout while the previous panel is still fading out.
  if (!collapsed)
    panelLayout.value = layout
})
onBeforeUnmount(cancelHover)
defineExpose({ showHistory: () => historyExpanded.value = true })
</script>

<template>
  <aside class="ai-chat-workspace" :data-layout="panelLayout" :data-collapsed="Boolean(props.collapsed)" :aria-label="props.label">
    <Transition name="ai-chat-launcher">
      <button
        v-show="props.collapsed"
        ref="launcher"
        type="button"
        class="ai-chat-icon ai-chat-workspace__launcher"
        :inert="!props.collapsed"
        :aria-hidden="!props.collapsed ? true : undefined"
        :aria-controls="paneId"
        :aria-label="expandLabel"
        :aria-describedby="props.status ? statusId : undefined"
        :title="props.status ? `${expandLabel} · ${props.status}` : expandLabel"
        aria-expanded="false"
        @pointerenter="openOnHover"
        @pointerleave="cancelHover"
        @click="toggleCollapsed(false)"
      >
        <MessageCircle :size="21" aria-hidden="true" />
        <span v-if="props.busy || props.status" class="ai-chat-workspace__badge" :data-running="Boolean(props.busy)" aria-hidden="true">
          <LoaderCircle v-if="props.busy" :size="14" class="ai-chat-spinner" />
        </span>
      </button>
    </Transition>
    <span v-if="props.collapsed && props.status" :id="statusId" class="ai-chat-sr-only" role="status">{{ props.status }}</span>

    <Transition name="ai-chat-panel">
      <div
        v-show="!props.collapsed" :id="paneId" class="ai-chat-workspace__panel"
        :inert="Boolean(props.collapsed)" :aria-hidden="props.collapsed ? true : undefined"
        :data-history-open="historyOpen" :style="bottom ? { '--ac-history-height': `${historyHeight}px` } : undefined"
      >
        <div
          v-if="bottom && historyOpen"
          class="ai-chat-workspace__resize"
          role="separator"
          tabindex="0"
          aria-orientation="horizontal"
          :aria-label="resizeLabel"
          :title="resizeLabel"
          :aria-controls="historyId"
          :aria-valuenow="historyHeight"
          :aria-valuemin="72"
          :aria-valuemax="480"
          @pointerdown="beginResize"
          @pointermove="resizeHistory"
          @lostpointercapture="resizeStart = undefined"
          @keydown="resizeWithKeyboard"
        />
        <header class="ai-chat-workspace__header">
          <div class="ai-chat-workspace__title">
            <slot name="title">
              <h2>{{ props.label }}</h2>
            </slot>
            <slot name="context" />
          </div>
          <div class="ai-chat-workspace__actions">
            <LoaderCircle v-if="props.busy && (!bottom || !props.hasHistory)" :size="16" class="ai-chat-workspace__activity ai-chat-spinner" aria-hidden="true" />
            <slot name="actions" />
            <button v-if="bottom && props.hasHistory" type="button" class="ai-chat-icon" :aria-label="historyLabel" :title="historyHint" :aria-controls="historyId" :aria-expanded="historyExpanded" @click="historyExpanded = !historyExpanded">
              <LoaderCircle v-if="props.busy" :size="16" class="ai-chat-spinner" aria-hidden="true" />
              <ChevronDown v-else-if="historyExpanded" :size="17" aria-hidden="true" />
              <ChevronUp v-else :size="17" aria-hidden="true" />
            </button>
            <button type="button" class="ai-chat-icon" :aria-label="layoutLabel" :title="layoutLabel" @click="emit('update:layout', bottom ? 'page' : 'bottom')">
              <Maximize2 v-if="bottom" :size="16" aria-hidden="true" />
              <PanelBottom v-else :size="17" aria-hidden="true" />
            </button>
            <button ref="minimize" type="button" class="ai-chat-icon" :aria-label="minimizeLabel" :title="minimizeLabel" :aria-controls="paneId" aria-expanded="true" @click="toggleCollapsed(true)">
              <Minus :size="17" aria-hidden="true" />
            </button>
          </div>
        </header>
        <div v-show="historyOpen" :id="historyId" ref="history" class="ai-chat-workspace__body">
          <slot v-if="historyMounted" />
        </div>
        <footer class="ai-chat-workspace__footer">
          <slot name="footer" />
        </footer>
      </div>
    </Transition>
  </aside>
</template>
