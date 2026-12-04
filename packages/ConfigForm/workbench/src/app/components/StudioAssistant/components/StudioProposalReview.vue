<script setup lang="ts">
import type { WorkbenchLocaleId } from '../../../../locale'
import type { RevisionPreviewCapture } from '../../../types/revision-preview'
import { ArrowLeft } from '@lucide/vue'
import { computed } from 'vue'
import PreviewRuntimeHostFrame from '../../PreviewRuntimeHostFrame/index.vue'

const props = defineProps<{
  frames: readonly RevisionPreviewCapture[]
  locale: WorkbenchLocaleId
  open: boolean
  viewport: 'desktop' | 'mobile'
}>()
const emit = defineEmits<{
  'close': []
  'error': [message: string]
  'update:viewport': [viewport: 'desktop' | 'mobile']
}>()
const zh = computed(() => props.locale === 'zh-CN')

function selectViewport(value: unknown): void {
  if (value === 'desktop' || value === 'mobile')
    emit('update:viewport', value)
}
</script>

<template>
  <section
    v-show="props.open"
    class="studio-assistant-review"
    :data-open="props.open"
    :aria-label="zh ? 'AI 修改预览' : 'Proposal comparison'"
    @keydown.esc.stop="emit('close')"
  >
    <header class="studio-assistant-review__heading">
      <h2>{{ zh ? '前后对照' : 'Before and after' }}</h2>
      <label class="studio-assistant-review__device">
        <span>{{ zh ? '对照尺寸' : 'Comparison viewport' }}</span>
        <ElSelect :model-value="props.viewport" :aria-label="zh ? '对照尺寸' : 'Comparison viewport'" @update:model-value="selectViewport">
          <ElOption value="desktop" :label="zh ? '桌面' : 'Desktop'" />
          <ElOption value="mobile" :label="zh ? '手机 · 390 px' : 'Phone · 390 px'" />
        </ElSelect>
      </label>
      <ElButton native-type="button" @click="emit('close')">
        <ArrowLeft :size="15" aria-hidden="true" /> {{ zh ? '返回 Agent' : 'Back to Agent' }}
      </ElButton>
    </header>
    <div class="studio-assistant-review__frames" :class="{ 'is-phone': props.viewport === 'mobile' }">
      <section v-for="(frame, index) in props.frames" :key="frame.revision">
        <h3>{{ index === 0 ? (zh ? '当前设计' : 'Current design') : (zh ? '提议结果' : 'Proposed design') }}</h3>
        <PreviewRuntimeHostFrame
          :adapter="frame.preset"
          :breakpoint="props.viewport"
          :compilation="frame.compilation"
          :locale="props.locale"
          :revision="frame.revision"
          :session="frame.session"
          :session-id="frame.sessionId"
          :title="index === 0 ? (zh ? '修改前预览' : 'Before preview') : (zh ? '修改后预览' : 'After preview')"
          @error="emit('error', $event.message)"
        />
      </section>
    </div>
  </section>
</template>

<style scoped>
@reference "../../../../styles/tailwind.css";

.studio-assistant-review {
  display: grid;
  height: 100%;
  min-height: 0;
  grid-template-rows: auto minmax(0, 1fr);
  color: var(--wb-text);
  background: var(--wb-workspace-bg);
}

.studio-assistant-review :is(h2, h3) { @apply m-0; }

.studio-assistant-review__heading {
  display: flex;
  min-width: 0;
  min-height: 43px;
  flex-wrap: wrap;
  align-items: center;
  @apply gap-2 py-2 px-3;
  border-bottom: 1px solid var(--wb-separator);
  background: var(--wb-surface);
}

.studio-assistant-review__heading h2 {
  color: var(--wb-text-strong);
  font-size: 13px;
  font-weight: 650;
}

.studio-assistant-review__device {
  display: flex;
  min-width: 0;
  align-items: center;
  @apply gap-2 ms-auto;
  color: var(--wb-muted);
  font-size: 12px;
}

.studio-assistant-review__device .el-select { width: 112px; }

.studio-assistant-review__frames {
  display: grid;
  grid-template-columns: repeat(2, minmax(248px, 1fr));
  @apply gap-3 p-4;
  overflow: auto;
  overscroll-behavior: contain;
}

.studio-assistant-review__frames.is-phone {
  grid-template-columns: repeat(2, 390px);
  justify-content: safe center;
}

.studio-assistant-review__frames section {
  display: grid;
  min-width: 0;
  grid-template-rows: auto minmax(350px, 1fr);
  @apply gap-2;
}

.studio-assistant-review__frames h3 {
  font-size: 12px;
  font-weight: 600;
}

.studio-assistant-review__frames iframe {
  display: block;
  width: 100%;
  height: 100%;
  min-height: 350px;
  border: 1px solid var(--wb-control-border);
  background: var(--wb-canvas-sheet);
}

@media (max-width: 480px) {
  .studio-assistant-review__frames:not(.is-phone) {
    grid-template-columns: minmax(0, 1fr);
    grid-auto-rows: minmax(400px, 1fr);
  }
}
</style>
