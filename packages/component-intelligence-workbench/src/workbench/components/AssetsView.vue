<script setup lang="ts">
import type { AssetPage, ComponentPage, ExportFormat } from '../../shared'
import { ArrowUpRight, Download, Search, Sparkles, Star, Upload } from '@lucide/vue'
import { ElMessage } from 'element-plus'
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useFilters, useResource } from '../composables/resource'
import { useWorkbench } from '../composables/workbench'
import { assetStatusNames, dateLabel, errorMessage, impactNames, params } from '../services/api'
import { assetExportOptions, exportAssets } from '../services/transfer'
import AssetEditor from './AssetsView/components/AssetEditor.vue'
import ComponentPicker from './AssetsView/components/ComponentPicker.vue'
import TransferDialog from './AssetsView/components/TransferDialog.vue'
import FilterSelect from './FilterSelect.vue'
import PageFooter from './PageFooter.vue'
import StatusPane from './StatusPane.vue'

const route = useRoute()
const router = useRouter()
const { project, prefix, query, revision, indexed, assetSeed, generateExample } = useWorkbench()
const filters = useFilters()
const id = computed(() => String(route.params.asset ?? ''))
const canOpenAsset = computed(() => id.value !== 'new' || (assetSeed.value?.project === project.value && !assetSeed.value.target))
watch(id, (asset) => {
  if (asset === 'new' && !canOpenAsset.value)
    void router.replace({ name: 'assets', params: { project: project.value, asset: '' }, query: route.query })
}, { immediate: true })
const selection = ref<string[]>([])
const transfer = ref(false)
const exportFormat = ref<ExportFormat>('zip')
const exportError = ref('')
const busy = ref(false)
const { value, loading, error } = useResource((signal) => {
  void revision.value
  return id.value ? undefined : query<AssetPage>(`assets?${params({ q: filters.value('q'), offset: filters.offset(24), ...Object.fromEntries(['component', 'tag', 'category', 'validation', 'origin', 'favorite', 'sort'].map(key => [key, filters.value(key)])) })}`, signal)
})
const component = computed({ get: () => filters.value('component'), set: value => filters.set('component', value) })
const sourceId = computed(() => id.value && canOpenAsset.value ? component.value : '')
const source = useResource(signal => sourceId.value ? query<ComponentPage>(`components?${params({ id: sourceId.value, limit: 1 })}`, signal) : undefined)
const sourceComponent = computed(() => source.value.value?.items.find(item => item.id === sourceId.value))
watch(project, () => {
  selection.value = []
})
const sourceNames = { manual: '手动创建', ai: 'AI 生成', import: '导入' }
const assetFilters = computed(() => [
  { key: 'category', label: '分类', all: '全部分类', options: (value.value?.categories ?? []).map(name => [name, name] as const) },
  { key: 'tag', label: '标签', all: '全部标签', options: (value.value?.tags ?? []).map(name => [name, name] as const) },
  { key: 'validation', label: '验证状态', all: '验证状态', options: Object.entries(assetStatusNames) },
  { key: 'origin', label: '资产来源', all: '所有来源', options: Object.entries(sourceNames) },
  { key: 'sort', label: '示例排序', all: '最近修改', options: [['name', '名称']] as const },
])
const exportDirectory = ref('')
const saveLocal = ref(false)
function generate() {
  generateExample(component.value ? { component: component.value, label: value.value?.componentNames[component.value] } : undefined)
}
async function exportSelected() {
  exportError.value = ''
  busy.value = true
  try {
    const saved = await exportAssets(prefix.value, exportFormat.value, selection.value.length ? selection.value : undefined, saveLocal.value ? exportDirectory.value : undefined)
    ElMessage.success(saved ? `已保存到 ${saved}` : '已导出示例')
  }
  catch (cause) {
    exportError.value = errorMessage(cause)
  }
  finally {
    busy.value = false
  }
}
</script>

<template>
  <StatusPane v-if="!canOpenAsset" title="正在返回示例库" busy />
  <StatusPane v-else-if="sourceId && source.loading.value && !sourceComponent" title="正在查找关联组件" busy />
  <AssetEditor v-else-if="id" :id="id" :key="`${id}:${sourceId}`" :source-component="sourceComponent" />
  <template v-else>
    <header class="page-head">
      <div>
        <h1>示例</h1>
        <p>查看已保存的用法和版本，按组件查找示例。</p>
      </div><div class="actions">
        <button type="button" class="button" @click="transfer = true">
          <Upload :size="15" /> 导入
        </button>
        <span class="control-wrap" :title="indexed ? undefined : '完成项目扫描后可以用 AI 生成示例。'">
          <button type="button" class="button primary" :disabled="!indexed" @click="generate"><Sparkles :size="16" aria-hidden="true" /> AI 生成示例</button>
        </span>
      </div>
    </header>
    <div class="filter-bar">
      <label class="search-box"><Search :size="17" /><input type="search" :value="filters.value('q')" aria-label="搜索示例" placeholder="搜索名称、组件、标签或代码" @input="filters.set('q', ($event.target as HTMLInputElement).value)"></label>
      <ComponentPicker v-model="component" label="关联组件" empty-label="全部组件" />
      <FilterSelect v-for="filter in assetFilters" :key="filter.key" :label="filter.label" :all="filter.all" :options="filter.options" :model-value="filters.value(filter.key)" @update:model-value="filters.set(filter.key, $event)" />
      <label class="check-control"><input type="checkbox" :checked="Boolean(filters.value('favorite'))" @change="filters.set('favorite', ($event.target as HTMLInputElement).checked ? 'yes' : '')"> 收藏</label>
    </div>
    <div class="filter-bar">
      <FilterSelect v-model="exportFormat" label="示例导出格式" :options="assetExportOptions" />
      <label class="check-control"><input v-model="saveLocal" type="checkbox"> 保存到本地目录</label><input v-if="saveLocal" v-model="exportDirectory" placeholder="相对于导出根目录" aria-label="保存到本地目录"><span class="control-wrap" :title="busy ? '等待导出结束。' : saveLocal && !exportDirectory.trim() ? '请填写已授权导出根目录下的子目录。' : undefined"><button type="button" class="button" :disabled="busy || (saveLocal && !exportDirectory.trim())" @click="exportSelected"><Download :size="15" /> {{ selection.length ? `导出已选 ${selection.length} 条` : '导出整个项目库' }}</button></span><button v-if="selection.length" type="button" class="subtle" @click="selection = []">
        取消选择
      </button>
    </div>
    <p v-if="exportError" class="inline-error" role="alert">
      {{ exportError }}
    </p>
    <StatusPane v-if="error" title="无法读取示例" :message="error" error />
    <StatusPane v-else-if="loading && !value" title="正在读取示例" busy />
    <StatusPane v-else-if="!value?.items.length" title="没有匹配的示例" />
    <section v-else class="panel table-panel" :aria-busy="loading">
      <div class="table-scroll">
        <table>
          <thead><tr><th>选择</th><th>示例 / 摘要</th><th>关联组件</th><th>来源 / 版本</th><th>验证</th><th>创建 / 修改</th></tr></thead>
          <tbody>
            <tr v-for="row in value.items" :key="row.id">
              <td><input v-model="selection" :value="row.id" type="checkbox" :aria-label="`选择 ${row.name}`"></td><td>
                <RouterLink class="table-link" :to="{ name: 'assets', params: { project, asset: row.id }, query: $route.query }">
                  {{ row.name }} <ArrowUpRight :size="14" />
                </RouterLink><Star v-if="row.favorite" :size="14" class="favorite-mark" aria-label="已收藏" /><p>{{ row.description }}</p><code v-if="row.preview" class="code-preview">{{ row.preview }}</code><div class="chips">
                  <span v-if="row.category" class="chip">{{ row.category }}</span><span v-for="tag in row.tags" :key="tag" class="chip">{{ tag }}</span>
                </div>
              </td>
              <td>
                <RouterLink v-for="key in row.componentIds" :key="key" class="location" :to="{ name: 'components', params: { project, component: key } }">
                  {{ value.componentNames[key] ?? key }}
                </RouterLink><small v-if="!row.componentIds.length">待关联</small>
              </td>
              <td><span class="pill">{{ row.importedFrom ? `导入 · ${sourceNames[row.origin]}` : sourceNames[row.origin] }}</span><code class="location">v{{ row.version }}</code></td><td><span class="pill" :class="row.validation === 'passed' ? 'success' : row.validation === 'failed' ? 'error' : 'partial'">{{ assetStatusNames[row.validation] }}</span><small>{{ impactNames[row.impact] }}</small></td><td><small>{{ dateLabel(row.createdAt) }}</small><small>{{ dateLabel(row.updatedAt) }}</small></td>
            </tr>
          </tbody>
        </table>
      </div>
      <PageFooter :total="value.total" :offset="value.offset" :limit="value.limit" @page="filters.set('page', String($event))" />
    </section>
    <TransferDialog v-model="transfer" />
  </template>
</template>
