<script setup lang="ts">
import type { ExperienceRuntimeHostIdentityEvent } from '../../../runtime-host'
import type { PreviewWorkspaceEmits, PreviewWorkspaceProps } from '../../../studio'
import { createDesignerLocale } from '@moluoxixi/config-form-designer'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { STUDIO_FRAME_WIDTHS } from '../../../studio'
import PreviewRuntimeHostFrame from '../PreviewRuntimeHostFrame/index.vue'
import StudioExperienceInspector from './components/StudioExperienceInspector.vue'

const props = defineProps<PreviewWorkspaceProps & { annotating?: boolean }>()
const emit = defineEmits<PreviewWorkspaceEmits & {
  cancelAnnotation: []
}>()
const workspace = useTemplateRef<HTMLElement>('workspace')
const previewCanvas = useTemplateRef<HTMLElement>('previewCanvas')
const stageWidth = ref(0)
let stageObserver: ResizeObserver | undefined
let returnFocus: HTMLElement | undefined

function focusPreview(): void {
  returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
  void nextTick(() => {
    if (props.open)
      workspace.value?.focus()
  })
}

function restoreFocus(): void {
  if (workspace.value?.contains(document.activeElement) && returnFocus?.isConnected)
    returnFocus.focus()
}

watch(() => props.open, open => open ? focusPreview() : restoreFocus())
onMounted(() => {
  if (props.open)
    focusPreview()
  const element = previewCanvas.value
  if (element) {
    stageObserver = new ResizeObserver(([entry]) => stageWidth.value = entry?.contentRect.width ?? 0)
    stageObserver.observe(element)
  }
})
onBeforeUnmount(() => {
  restoreFocus()
  stageObserver?.disconnect()
})

const locale = computed(() => createDesignerLocale(props.locale))
const runtimeAvailable = computed(() =>
  Boolean(props.adapter
    && props.compilation
    && props.revision
    && props.session
    && props.sessionId),
)
const frameWidth = computed(() => STUDIO_FRAME_WIDTHS[props.viewport])
const frameScale = computed(() => props.zoom ?? Math.min(1, Math.max(0.05, ((stageWidth.value || frameWidth.value) - 2) / frameWidth.value)))
defineExpose({ scale: () => frameScale.value })
const frameStyle = computed(() => ({
  '--studio-preview-width': `${frameWidth.value}px`,
  '--studio-preview-scale': frameScale.value,
  '--studio-preview-display-width': `${Math.round(frameWidth.value * frameScale.value) + 2}px`,
  '--studio-preview-height': `${100 / frameScale.value}%`,
}))
function closeWithEscape(): void {
  if (props.annotating)
    emit('cancelAnnotation')
  else if (props.full)
    emit('toggleFullscreen')
  else
    emit('close')
}

function handleRuntimeReady(event: ExperienceRuntimeHostIdentityEvent): void {
  if (event.revision === props.revision && event.sessionId === props.sessionId)
    emit('ready', event)
}
</script>

<template>
  <section
    v-show="props.open"
    ref="workspace"
    class="preview-workspace"
    :aria-label="locale.t('preview.page', 'Page preview')"
    tabindex="-1"
    @keydown.esc.prevent.stop="closeWithEscape"
  >
    <aside
      class="preview-pane"
      role="complementary"
      :aria-label="locale.t('preview.page', 'Page preview')"
    >
      <div class="preview-body" :class="{ 'has-inspector': props.inspect && !props.draft }">
        <div ref="previewCanvas" class="preview-canvas">
          <slot v-if="props.open" name="navigation" />
          <p v-if="props.annotating" class="preview-annotation-hint" role="status">
            {{ locale.locale === 'zh-CN' ? '点击元素或拖框选择多个组件。按 Esc 退出。' : 'Click an element or drag to annotate a group. Press Esc to exit.' }}
          </p>
          <p v-if="runtimeAvailable && !props.draft && props.state.tone === 'error'" class="preview-diagnostics" role="alert">
            {{ props.state.label }}
          </p>
          <div class="preview-stage" :data-viewport="props.viewport" :style="frameStyle">
            <PreviewRuntimeHostFrame
              v-if="runtimeAvailable && props.adapter && props.compilation && props.session"
              :key="`${props.adapter}:${props.sessionId}:${props.revision}`"
              :adapter="props.adapter"
              :breakpoint="props.viewport"
              :compilation="props.compilation"
              :locale="locale.locale"
              :namespace="props.namespace"
              :revision="props.revision"
              :session="props.session"
              :session-id="props.sessionId"
              :title="locale.t('preview.runtimeFrame', 'Page preview runtime')"
              @error="emit('error', $event)"
              @instance-state="emit('instanceState', $event)"
              @mounted="emit('mounted', $event)"
              @ready="handleRuntimeReady"
              @session="emit('session', $event)"
            />
            <div v-else class="preview-errors" role="status">
              <strong>{{ locale.t('preview.unavailable', 'Preview unavailable') }}</strong>
              <p>{{ props.state.label }}</p>
            </div>
            <slot v-if="props.open && runtimeAvailable" name="empty" />
          </div>
        </div>
        <StudioExperienceInspector v-if="props.inspect && !props.draft" :states="props.instanceStates ?? {}" :locale="locale.locale" />
      </div>
    </aside>
  </section>
</template>

<style scoped>
@reference "../../../styles/tailwind.css";

.preview-annotation-hint {
  flex: none;
  @apply mt-0 mb-2 mx-auto;
  color: var(--wb-muted);
  font-size: 12px;
}
</style>
