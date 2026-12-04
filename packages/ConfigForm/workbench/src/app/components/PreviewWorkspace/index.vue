<script setup lang="ts">
import type { ExperienceRuntimeHostIdentityEvent } from '../../../runtime-host'
import type { PreviewWorkspaceEmits, PreviewWorkspaceProps } from '../../../studio'
import { Maximize2, Minimize2, Monitor, PanelRight, RotateCcw, Smartphone, Tablet, X } from '@lucide/vue'
import { createDesignerLocale } from '@moluoxixi/config-form-designer'
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'
import ControlHint from '../../../components/ControlHint.vue'
import WorkbenchCommandHint from '../../../components/WorkbenchCommandHint/index.vue'
import { STUDIO_FRAME_WIDTHS } from '../../../studio'
import PreviewRuntimeHostFrame from '../PreviewRuntimeHostFrame/index.vue'
import StudioExperienceInspector from './components/StudioExperienceInspector.vue'

const props = defineProps<PreviewWorkspaceProps>()
const emit = defineEmits<PreviewWorkspaceEmits>()
const inspect = ref(false)
const workspace = useTemplateRef<HTMLElement>('workspace')
const stage = useTemplateRef<HTMLElement>('stage')
const stageWidth = ref(0)
let stageObserver: ResizeObserver | undefined
let returnFocus: HTMLElement | undefined
onMounted(() => {
  returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
  workspace.value?.focus()
  const element = stage.value
  if (element) {
    const measure = () => stageWidth.value = element.clientWidth
    measure()
    stageObserver = new ResizeObserver(measure)
    stageObserver.observe(element)
  }
})
onBeforeUnmount(() => {
  if (workspace.value?.contains(document.activeElement) && returnFocus?.isConnected)
    returnFocus.focus()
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
const viewports = computed(() => [
  { icon: Monitor, id: 'desktop' as const, label: locale.value.t('preview.desktop', 'Desktop preview') },
  { icon: Tablet, id: 'tablet' as const, label: locale.value.t('preview.tablet', 'Tablet preview') },
  { icon: Smartphone, id: 'mobile' as const, label: locale.value.t('preview.mobile', 'Mobile preview') },
])
const frameWidth = computed(() => STUDIO_FRAME_WIDTHS[props.viewport])
const frameScale = computed(() => Math.min(1, (stageWidth.value || frameWidth.value) / frameWidth.value))
const frameStyle = computed(() => ({
  '--studio-preview-width': `${frameWidth.value}px`,
  '--studio-preview-scale': frameScale.value,
  '--studio-preview-height': `${100 / frameScale.value}%`,
}))
const fullscreenLabel = computed(() => props.full
  ? (locale.value.locale === 'zh-CN' ? '退出全屏' : 'Exit full screen')
  : (locale.value.locale === 'zh-CN' ? '全屏预览' : 'Full-screen preview'))
const draftHint = computed(() => props.draft
  ? (locale.value.locale === 'zh-CN' ? '应用或放弃提案后可重置体验。' : 'Apply or discard the proposal to reset the experience.')
  : undefined)

function closeWithEscape(): void {
  if (props.full)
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
    v-if="props.open"
    ref="workspace"
    class="preview-workspace"
    aria-labelledby="preview-workspace-title"
    tabindex="-1"
    @keydown.esc.prevent.stop="closeWithEscape"
  >
    <aside
      class="preview-pane"
      role="complementary"
      :aria-label="locale.t('preview.page', 'Page preview')"
    >
      <header class="pane-header">
        <div class="preview-heading">
          <button v-if="props.full" type="button" class="preview-exit-full" :aria-label="fullscreenLabel" @click="emit('toggleFullscreen')">
            <Minimize2 :size="16" aria-hidden="true" />
            <span>{{ fullscreenLabel }}</span>
          </button>
          <strong id="preview-workspace-title">{{ locale.locale === 'zh-CN' ? '页面预览' : 'Page preview' }}</strong>
          <span class="preview-live-state" :data-tone="props.state.tone" role="status" aria-live="polite">
            <span aria-hidden="true" />
            {{ props.draft ? (locale.locale === 'zh-CN' ? 'Agent 提案预览' : 'Agent draft') : props.state.label }}
          </span>
          <span class="preview-viewport-readout">{{ frameWidth }} px</span>
        </div>
        <div class="preview-toolbar">
          <ControlHint :reason="draftHint">
            <WorkbenchCommandHint :label="locale.locale === 'zh-CN' ? '重置体验并恢复初始值' : 'Reset the experience and restore initial values'">
              <button
                type="button"
                :aria-label="locale.locale === 'zh-CN' ? '重置体验' : 'Reset experience'"
                :disabled="props.draft"
                @click="emit('reset')"
              >
                <RotateCcw :size="15" aria-hidden="true" />
              </button>
            </WorkbenchCommandHint>
          </ControlHint>
          <WorkbenchCommandHint v-if="!props.draft" :label="locale.locale === 'zh-CN' ? '查看当前表单值、触达字段和校验错误' : 'Inspect current values, touched fields and validation errors'">
            <button
              type="button"
              :aria-pressed="inspect"
              :aria-label="locale.locale === 'zh-CN' ? '体验状态' : 'Experience state'"
              @click="inspect = !inspect"
            >
              <PanelRight :size="15" aria-hidden="true" />
            </button>
          </WorkbenchCommandHint>
          <div
            class="preview-viewport-switch"
            role="group"
            :aria-label="locale.t('preview.viewport', 'Preview viewport')"
          >
            <WorkbenchCommandHint v-for="item in viewports" :key="item.id" :label="`${item.label} · ${STUDIO_FRAME_WIDTHS[item.id]}px${locale.locale === 'zh-CN' ? '，空间不足时缩放显示' : ', scaled to fit the available width'}`">
              <button
                type="button"
                :aria-label="item.label"
                :aria-pressed="props.viewport === item.id"
                @click="emit('update:viewport', item.id)"
              >
                <component :is="item.icon" :size="15" aria-hidden="true" />
              </button>
            </WorkbenchCommandHint>
          </div>
          <WorkbenchCommandHint v-if="!props.full" :label="fullscreenLabel">
            <button type="button" :aria-label="fullscreenLabel" @click="emit('toggleFullscreen')">
              <Maximize2 :size="16" aria-hidden="true" />
            </button>
          </WorkbenchCommandHint>
          <WorkbenchCommandHint v-if="!props.full" :label="locale.locale === 'zh-CN' ? '关闭体验，返回设计画布' : 'Close experience and return to the design canvas'" shortcut="Esc">
            <button
              type="button"
              :aria-label="locale.t('preview.close', 'Close preview')"
              @click="emit('close')"
            >
              <X :size="16" aria-hidden="true" />
            </button>
          </WorkbenchCommandHint>
        </div>
      </header>

      <div class="preview-body" :class="{ 'has-inspector': inspect && !props.draft }">
        <div class="preview-canvas">
          <div ref="stage" class="preview-stage" :data-viewport="props.viewport" :style="frameStyle">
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
          </div>
        </div>
        <StudioExperienceInspector v-if="inspect && !props.draft" :states="props.instanceStates ?? {}" :locale="locale.locale" />
      </div>
    </aside>
  </section>
</template>
