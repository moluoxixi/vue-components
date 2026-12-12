<script setup lang="ts">
import type { PreviewResponse } from '../../../../shared/protocol'
import type { RequestStatus } from '../../state'
import { Check, FileDiff, RefreshCw } from '@lucide/vue'
import { ElButton, ElDialog, ElSkeleton, ElTooltip } from 'element-plus'
import { computed, nextTick, ref } from 'vue'

const props = defineProps<{
  applyStatus: RequestStatus
  preview?: PreviewResponse
  previewStatus: RequestStatus
}>()

const emit = defineEmits<{
  apply: []
  refresh: []
}>()

const confirmOpen = ref(false)
const applyTrigger = ref<HTMLElement>()
const cancelTarget = ref<HTMLElement>()
const applyHint = computed(() => {
  if (props.applyStatus === 'loading')
    return 'Wait for the current changes to finish saving.'
  if (props.previewStatus === 'loading')
    return 'Wait for the preview to finish loading.'
  return props.preview?.previewToken && props.previewStatus === 'ready' ? '' : 'Rebuild the preview before applying changes.'
})
const operationCount = computed(() => props.preview?.files.reduce((total, file) => total + file.operations.length, 0) ?? 0)
const overwriteCount = computed(() => props.preview?.files.reduce(
  (total, file) => total + file.operations.filter(operation => operation.overwriteRequired).length,
  0,
) ?? 0)

function confirmApply(): void {
  confirmOpen.value = false
  emit('apply')
}

function focusDialog(): void {
  void nextTick(() => cancelTarget.value?.querySelector('button')?.focus())
}

function restoreApplyFocus(): void {
  void nextTick(() => applyTrigger.value?.querySelector('button')?.focus())
}
</script>

<template>
  <section
    id="panel-changes"
    class="workspace-view changes-view"
    role="tabpanel"
    aria-labelledby="tab-changes"
    tabindex="0"
  >
    <header class="view-heading">
      <div>
        <h2 id="changes-heading">
          Changes
        </h2>
        <p>Inspect every file operation before writing to disk.</p>
      </div>
      <div class="heading-actions">
        <ElButton @click="emit('refresh')">
          <RefreshCw :size="17" aria-hidden="true" />
          Rebuild preview
        </ElButton>
        <ElTooltip :content="applyHint" :disabled="!applyHint">
          <span ref="applyTrigger" class="focus-wrapper">
            <ElButton
              type="primary"
              :disabled="!!applyHint"
              :loading="props.applyStatus === 'loading'"
              @click="confirmOpen = true"
            >
              <Check :size="17" aria-hidden="true" />
              Apply changes
            </ElButton>
          </span>
        </ElTooltip>
      </div>
    </header>

    <div v-if="props.previewStatus === 'loading'" class="view-state" role="status">
      <ElSkeleton :rows="6" animated />
    </div>

    <div v-else-if="props.preview?.files.length" class="diff-list">
      <article v-for="file in props.preview.files" :key="file.resourceId" class="diff-item">
        <header>
          <FileDiff :size="18" aria-hidden="true" />
          <code>{{ file.relativePath }}</code>
          <span class="operation-kind" :class="`is-${file.type}`">{{ file.type }}</span>
          <span>{{ file.operations.length }} operations</span>
        </header>
        <ul class="operation-list" :aria-label="`Operations for ${file.relativePath}`">
          <li v-for="operation in file.operations" :key="operation.targetUnitId">
            <span
              class="operation-kind"
              :class="operation.overwriteRequired ? 'is-overwrite' : `is-${operation.type}`"
            >
              {{ operation.overwriteRequired ? 'overwrite' : operation.type }}
            </span>
            <code>{{ operation.jsonPointer }}</code>
            <span class="operation-values">
              <del v-if="operation.before !== undefined">{{ operation.before }}</del>
              <span>{{ operation.after }}</span>
            </span>
          </li>
        </ul>
        <pre tabindex="0" :aria-label="`Diff for ${file.relativePath}`">{{ file.diff }}</pre>
      </article>
    </div>

    <div
      v-else
      class="view-state"
      :class="{ 'is-error': props.previewStatus === 'error' }"
      :role="props.previewStatus === 'error' ? 'alert' : 'status'"
    >
      No valid preview is available.
    </div>

    <ElDialog
      v-model="confirmOpen"
      title="Write locale files?"
      width="min(460px, calc(100vw - 32px))"
      destroy-on-close
      @opened="focusDialog"
      @closed="restoreApplyFocus"
    >
      <p>This will write {{ operationCount }} translations across {{ props.preview?.files.length ?? 0 }} files.</p>
      <p v-if="overwriteCount" class="dialog-warning">
        {{ overwriteCount }} existing translations will be overwritten.
      </p>
      <template #footer>
        <span ref="cancelTarget" class="focus-wrapper">
          <ElButton autofocus @click="confirmOpen = false">Cancel</ElButton>
        </span>
        <ElButton type="primary" @click="confirmApply">
          Confirm write
        </ElButton>
      </template>
    </ElDialog>
  </section>
</template>
