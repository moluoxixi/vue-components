<script setup lang="ts">
import type { ComponentKnowledge, SourceRange } from '@moluoxixi/ai-doc-assistant'
import type { EditorId } from '@moluoxixi/open-in-editor/preferences'
import { ExternalLink, FileCode2 } from '@lucide/vue'
import { ElMessage } from 'element-plus'
import { computed, ref } from 'vue'
import { useResource } from '../composables/resource'
import { useWorkbench } from '../composables/workbench'
import { errorMessage, params, post, sourceLabel } from '../services/api'
import { editorNames } from '../services/editors'
import CodeBlock from './CodeBlock.vue'

const props = defineProps<{ source: SourceRange, label?: string }>()
const open = ref(false)
const opening = ref(false)
const { prefix, query, revision } = useWorkbench()
const reference = computed(() => ({ path: props.source.path, start: props.source.start.offset, end: props.source.end.offset }))
const { value, loading, error } = useResource((signal) => {
  void revision.value
  return open.value ? query<ReturnType<ComponentKnowledge['getSourceEvidence']>>(`evidence?${params(reference.value)}`, signal) : undefined
})

async function openEditor() {
  opening.value = true
  try {
    const { editor } = await post<{ editor: EditorId }>(`${prefix.value}/open-editor`, reference.value)
    ElMessage.success(`已请求 ${editorNames[editor]} 打开源码。`)
  }
  catch (cause) {
    ElMessage.error(errorMessage(cause))
  }
  finally {
    opening.value = false
  }
}
</script>

<template>
  <div class="source-evidence">
    <details class="evidence" @toggle="open = ($event.currentTarget as HTMLDetailsElement).open">
      <summary><FileCode2 :size="14" aria-hidden="true" /> <span v-if="props.label">{{ props.label }} · </span><code>{{ sourceLabel(props.source) }}</code></summary>
      <small v-if="loading" role="status">读取对应源码…</small>
      <p v-else-if="error" class="inline-error" role="alert">
        {{ error }}
      </p>
      <template v-else-if="value">
        <CodeBlock :code="value.code" :first-line="value.firstLine" :from="value.source.start.line" :to="value.source.end.line" :label="props.source.path" />
        <small v-if="value.truncated">源码段过长，当前显示前 120 行或前 24 000 个字符。</small>
      </template>
    </details>
    <span class="control-wrap source-editor" :title="opening ? '正在尝试打开编辑器，请稍候。' : '在本机编辑器中打开这个源码位置'">
      <button type="button" class="subtle" :disabled="opening" :aria-label="`在编辑器打开 ${sourceLabel(props.source)}`" @click="openEditor"><ExternalLink :size="13" aria-hidden="true" /> 在编辑器打开</button>
    </span>
  </div>
</template>

<style scoped>
.source-evidence { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; column-gap: 8px; min-width: 0; }
.source-editor { grid-column: 2; grid-row: 1; margin-top: 4px; }
.source-editor button { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; white-space: nowrap; }
@media (min-width: 561px) {
  .source-evidence:has(.evidence[open]) .evidence { grid-column: 1 / -1; grid-row: 1; }
  .source-evidence:has(.evidence[open]) summary { margin-inline-end: 100px; }
}
@media (max-width: 560px) {
  .source-evidence { grid-template-columns: minmax(0, 1fr); }
  .source-editor { grid-column: 1; grid-row: 2; justify-self: start; margin-top: 0; }
  .source-editor button { min-height: 32px; }
}
</style>
