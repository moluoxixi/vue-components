<script setup lang="ts">
import type { ComponentPage, ComponentSummary } from '../../shared'
import { Search, X } from '@lucide/vue'
import { ElDialog } from 'element-plus'
import { computed, reactive, ref, watch } from 'vue'
import { useResource } from '../composables/resource'
import { useWorkbench } from '../composables/workbench'
import { apiResponse, download, errorMessage, params, post } from '../services/api'
import PageFooter from './PageFooter.vue'

const opened = defineModel<boolean>({ required: true })
const { overview, prefix, query } = useWorkbench()
const format = ref<'json' | 'zip' | 'docs'>('json')
const connected = computed(() => Boolean(overview.value.value?.delivery.connected))
const keyword = ref('')
const offset = ref(0)
const limit = 8
const selected = reactive(new Map<string, ComponentSummary>())
const busy = ref(false)
const error = ref('')
const result = ref('')
const list = useResource(signal => format.value === 'json' ? undefined : query<ComponentPage>(`components?${params({ q: keyword.value, offset: offset.value, limit, visibility: format.value === 'docs' ? 'public' : undefined })}`, signal))
const blocked = computed(() => {
  if (busy.value)
    return '正在处理，请等待完成。'
  if (format.value === 'json')
    return ''
  if (format.value === 'docs' && !connected.value)
    return '本地服务连接组件库文档后可以同步。'
  if (!selected.size)
    return '请勾选至少一个组件。'
  if (format.value === 'docs' && [...selected.values()].some(item => item.visibility !== 'public' || !item.packageName))
    return '请移除未确认公开入口的组件。'
  return ''
})
watch([keyword, format], () => {
  offset.value = 0
}, { flush: 'sync' })
watch([format, () => selected.size], () => {
  error.value = ''
  result.value = ''
})

function toggle(item: ComponentSummary) {
  if (selected.has(item.id))
    selected.delete(item.id)
  else if (selected.size < 100)
    selected.set(item.id, item)
}

async function performExport() {
  if (blocked.value)
    return
  busy.value = true
  error.value = ''
  result.value = ''
  try {
    const mode = format.value
    const body = { components: [...selected.keys()] }
    if (mode === 'docs') {
      const { components, examples } = await post<{ components: number, examples: number }>(`${prefix.value}/delivery/sync`, body)
      result.value = `已同步 ${components} 个组件、${examples} 条示例。组件库文档下次构建时会读取。`
      return
    }
    const response = mode === 'json'
      ? await apiResponse(`${prefix.value}/manifest`)
      : await apiResponse(`${prefix.value}/manifest/selection`, { method: 'POST', body: JSON.stringify(body) })
    download(await response.blob(), mode === 'json' ? 'component-manifest.json' : 'component-manifests.zip')
    opened.value = false
  }
  catch (cause) {
    error.value = errorMessage(cause)
  }
  finally {
    busy.value = false
  }
}
</script>

<template>
  <ElDialog v-model="opened" class="ci-project-dialog ci-transfer-dialog" title="导出组件知识" width="min(620px, calc(100vw - 28px))" append-to-body>
    <fieldset class="export-modes">
      <legend>选择交付方式</legend>
      <label class="check-control"><input v-model="format" type="radio" value="json"> 整库 JSON</label>
      <label class="check-control"><input v-model="format" type="radio" value="zip"> 选定组件 ZIP</label>
      <label class="check-control control-wrap" :title="connected ? undefined : '本地服务连接组件库文档后可以同步。'"><input v-model="format" type="radio" value="docs" :disabled="!connected"> 同步到文档</label>
    </fieldset>
    <p v-if="format === 'json'" class="muted">
      下载当前项目完整的 Component Manifest。
    </p>
    <template v-else>
      <p v-if="format === 'docs'" class="muted">
        同步所选组件的展示设置和已指定的示例版本。示例源码和资源会随文档构建公开。
      </p>
      <label class="search-box export-search"><Search :size="16" aria-hidden="true" /><input v-model="keyword" type="search" aria-label="筛选待导出组件" placeholder="搜索组件名称或 Props"></label>
      <p v-if="list.error.value" class="inline-error" role="alert">
        {{ list.error.value }}
      </p>
      <p v-else-if="list.loading.value" class="muted" role="status">
        正在搜索组件…
      </p>
      <p v-else-if="!list.value.value?.items.length" class="muted">
        没有匹配的组件。
      </p>
      <ul v-else class="line-list export-results">
        <li v-for="item in list.value.value.items" :key="item.id">
          <label class="check-control control-wrap" :title="selected.size >= 100 && !selected.has(item.id) ? '每次最多选 100 个组件。' : undefined">
            <input type="checkbox" :aria-label="item.name" :checked="selected.has(item.id)" :disabled="selected.size >= 100 && !selected.has(item.id)" @change="toggle(item)">
            <strong>{{ item.name }}</strong>
            <small v-if="format === 'docs'" :class="{ 'pending-hide': item.documentationExamples === null }">
              {{ item.documentationExamples === null ? '同步后隐藏组件' : item.documentationExamples ? `含 ${item.documentationExamples} 条指定示例` : '仅组件说明和 API' }}
            </small>
            <small v-else :title="item.importPaths[0] ?? item.source.path">{{ item.importPaths[0] ?? item.source.path }}</small>
          </label>
        </li>
      </ul>
      <PageFooter v-if="list.value.value && list.value.value.total > limit && !list.loading.value" :total="list.value.value.total" :offset="list.value.value.offset" :limit="limit" @page="offset = ($event - 1) * limit" />
      <div v-if="selected.size" class="export-selection chips">
        <button v-for="item in selected.values()" :key="item.id" type="button" class="chip" :aria-label="`取消选择 ${item.name}`" @click="selected.delete(item.id)">
          {{ item.name }} <X :size="12" aria-hidden="true" />
        </button>
      </div>
    </template>
    <template #footer>
      <p v-if="error" class="inline-error" role="alert">
        {{ error }}
      </p>
      <p v-else-if="format !== 'json'" class="export-status" :class="{ 'export-result': result }" role="status">
        {{ result || `已选 ${selected.size} 个组件` }}
      </p>
      <span class="control-wrap" :title="blocked || undefined">
        <button class="button primary" type="button" :disabled="Boolean(blocked)" @click="performExport">
          {{ format === 'docs' ? '同步到组件库文档' : format === 'zip' ? '下载 ZIP' : '下载 JSON' }}
        </button>
      </span>
    </template>
  </ElDialog>
</template>

<style scoped>
.export-modes { margin: 0 0 12px; padding: 0; border: 0; display: flex; flex-wrap: wrap; gap: 6px 14px; }
.export-modes legend { padding: 0 0 5px; font-weight: 630; }
.export-search { margin: 12px 0 6px; }
.export-results li { padding: 0; }
.export-results label {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) fit-content(48%);
  gap: 2px 8px;
  padding-block: 13px;
}
.export-results strong { overflow-wrap: anywhere; }
.export-results small { min-width: 0; }
.export-results .pending-hide { color: var(--amber); }
.export-selection { border-top: 1px solid var(--line); padding-top: 8px; }
.export-selection .chip { display: inline-flex; align-items: center; gap: 4px; }
.export-status { text-align: left; color: var(--muted); margin-right: auto; }
.export-result { color: var(--accent-strong); }
@media (max-width: 540px) {
  .export-results label { grid-template-columns: auto minmax(0, 1fr); padding-block: 8px; }
  .export-results small { grid-column: 2; }
}
</style>
