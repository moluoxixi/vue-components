<script setup lang="ts">
import type { AssetPage, ComponentPage, ExportFormat } from '../../shared'
import { ArrowUpRight, BookOpen, ChevronLeft, Download, Sparkles, Star, Upload } from '@lucide/vue'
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
import ListFilters from './ListFilters.vue'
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
const filterKeys = ['component', 'tag', 'category', 'validation', 'origin', 'favorite']
const keyword = computed(() => filters.value('q'))
const filtered = computed(() => Boolean(keyword.value || filterKeys.some(key => filters.value(key))))
const size = 24
const { value, loading, error, refresh } = useResource((signal) => {
  void revision.value
  if (id.value)
    return undefined
  return query<AssetPage>(`assets?${params({
    q: keyword.value,
    offset: filters.offset(size),
    limit: size,
    sort: filters.value('sort'),
    ...Object.fromEntries(filterKeys.map(key => [key, filters.value(key)])),
  })}`, signal)
})
const component = filters.model('component')
const favorite = filters.model('favorite')
const componentName = computed(() => value.value?.componentNames[component.value])
const emptyLibrary = computed(() => !loading.value && value.value?.total === 0 && !filtered.value)
const sourceId = computed(() => id.value && canOpenAsset.value ? component.value : '')
const source = useResource(signal => sourceId.value ? query<ComponentPage>(`components?${params({ id: sourceId.value, limit: 1 })}`, signal) : undefined)
const sourceComponent = computed(() => source.value.value?.items.find(item => item.id === sourceId.value))
watch([project, revision], () => {
  selection.value = []
})
const selectedOnPage = computed(() => value.value?.items.filter(item => selection.value.includes(item.id)).length ?? 0)
const wholePageSelected = computed(() => selectedOnPage.value > 0 && selectedOnPage.value === value.value?.items.length)
function togglePage() {
  const ids = new Set(value.value?.items.map(item => item.id))
  selection.value = wholePageSelected.value
    ? selection.value.filter(key => !ids.has(key))
    : [...new Set([...selection.value, ...ids])]
}
const sourceNames = { manual: '手动创建', ai: 'AI 生成', import: '导入' }
const assetFilters = computed(() => [
  { key: 'category', label: '分类', all: '全部分类', options: (value.value?.categories ?? []).map(name => [name, name] as const) },
  { key: 'tag', label: '标签', all: '全部标签', options: (value.value?.tags ?? []).map(name => [name, name] as const) },
  { key: 'origin', label: '示例来源', all: '所有来源', options: Object.entries(sourceNames) },
])
const exportDirectory = ref('')
const saveLocal = ref(false)
const exportHint = computed(() => {
  if (busy.value)
    return '正在导出，完成后可以再次导出。'
  if (saveLocal.value && !exportDirectory.value.trim())
    return '请填写导出根目录下的子目录。'
  return undefined
})
function generate() {
  generateExample(component.value ? { component: component.value, label: componentName.value } : undefined)
}
async function exportSelected() {
  exportError.value = ''
  busy.value = true
  try {
    const saved = await exportAssets(prefix.value, exportFormat.value, selection.value.length ? selection.value : undefined, saveLocal.value ? exportDirectory.value.trim() : undefined)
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
    <RouterLink v-if="component && componentName" class="back-link" :to="{ name: 'components', params: { project, component } }">
      <ChevronLeft :size="15" aria-hidden="true" /> 返回 {{ componentName }}
    </RouterLink>
    <header class="page-head">
      <div>
        <h1>示例库</h1>
        <p>查找已保存的示例和历史版本。测试和其他源码用例可在组件的关系图谱中查看。</p>
      </div>
      <div class="actions">
        <button type="button" class="button" @click="transfer = true">
          <Upload :size="15" aria-hidden="true" /> 导入
        </button>
        <span class="control-wrap" :title="indexed ? undefined : '先在组件页完成项目扫描，再用 AI 生成示例。'">
          <button type="button" class="button primary" :disabled="!indexed" @click="generate"><Sparkles :size="16" aria-hidden="true" /> AI 生成示例</button>
        </span>
      </div>
    </header>
    <ListFilters v-if="!emptyLibrary" class="asset-filters" subject="示例" placeholder="搜索名称、组件、标签或代码" :advanced="assetFilters">
      <ComponentPicker v-model="component" label="关联组件" empty-label="全部组件" />
      <FilterSelect label="验证状态" all="验证状态" :options="Object.entries(assetStatusNames)" :model-value="filters.value('validation')" @update:model-value="filters.set('validation', $event)" />
      <label class="check-control"><input v-model="favorite" type="checkbox" true-value="yes" false-value=""> 只看收藏</label>
    </ListFilters>
    <StatusPane v-if="error" title="无法读取示例" :message="error" error>
      <button type="button" class="button" @click="refresh">
        重试
      </button>
    </StatusPane>
    <StatusPane v-else-if="loading && !value" title="正在读取示例" busy />
    <StatusPane v-else-if="emptyLibrary" title="还没有保存示例" :message="indexed ? '点击「导入」添加已有代码，或用「AI 生成示例」创建草稿并保存到示例库。' : '可以先导入已有代码。完成项目扫描后，还能关联组件并生成示例。'">
      <RouterLink class="button" :to="{ name: 'overview', params: { project } }">
        <BookOpen :size="15" aria-hidden="true" /> {{ indexed ? '浏览组件' : '去扫描项目' }}
      </RouterLink>
    </StatusPane>
    <section v-else-if="value" aria-labelledby="asset-title" :aria-busy="loading">
      <div class="filter-results section-title">
        <div class="actions">
          <h2 id="asset-title" aria-live="polite">
            {{ filtered ? '匹配示例' : '已保存示例' }} <span class="counter">{{ value.total }}</span>
          </h2>
          <RouterLink v-if="filtered || filters.value('sort')" class="subtle" :to="{ name: 'assets', params: { project, asset: '' } }">
            清除筛选
          </RouterLink>
        </div>
        <FilterSelect label="示例排序" all="最近修改" :options="[['name', '按名称排序']]" :model-value="filters.value('sort')" @update:model-value="filters.set('sort', $event)" />
      </div>
      <StatusPane v-if="!value.items.length && value.offset" title="这一页没有示例">
        <button type="button" class="button" @click="filters.set('page', '')">
          返回第一页
        </button>
      </StatusPane>
      <StatusPane v-else-if="!value.items.length" title="没有匹配的示例" message="试试更短的关键词、切换组件，或清除筛选条件。" />
      <div v-else class="panel table-panel asset-list">
        <table>
          <thead>
            <tr>
              <th scope="col">
                <label class="select-page">
                  <input type="checkbox" aria-label="全选本页示例" :checked="wholePageSelected" :indeterminate="selectedOnPage > 0 && !wholePageSelected" @change="togglePage">
                  <span>全选本页</span>
                </label>
              </th>
              <th scope="col">
                示例
              </th>
              <th scope="col">
                关联组件
              </th>
              <th scope="col">
                来源与版本
              </th>
              <th scope="col">
                验证状态
              </th>
              <th scope="col">
                最近修改
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in value.items" :key="row.id">
              <td>
                <input v-model="selection" :value="row.id" type="checkbox" :aria-label="`选择 ${row.name}`">
              </td>
              <td>
                <RouterLink class="table-link" :to="{ name: 'assets', params: { project, asset: row.id }, query: $route.query }">
                  {{ row.name }} <ArrowUpRight :size="14" aria-hidden="true" />
                </RouterLink>
                <Star v-if="row.favorite" :size="14" class="favorite-mark" aria-label="已收藏" />
                <p v-if="row.description" class="line-clamp" :title="row.description">
                  {{ row.description }}
                </p>
                <code v-else-if="row.preview" class="code-preview" :title="row.preview">{{ row.preview }}</code>
                <div v-if="row.category || row.tags.length" class="chips">
                  <button v-if="row.category" type="button" class="chip" :aria-label="`按分类 ${row.category} 筛选`" @click="filters.set('category', row.category)">
                    {{ row.category }}
                  </button>
                  <button v-for="tag in row.tags" :key="tag" type="button" class="chip" :aria-label="`按标签 ${tag} 筛选`" @click="filters.set('tag', tag)">
                    #{{ tag }}
                  </button>
                </div>
              </td>
              <td class="asset-components">
                <template v-for="key in row.componentIds" :key="key">
                  <RouterLink v-if="value.componentNames[key]" :to="{ name: 'components', params: { project, component: key } }">
                    {{ value.componentNames[key] }}
                  </RouterLink>
                  <small v-else :title="key">未找到关联组件</small>
                </template>
                <small v-if="!row.componentIds.length">暂未关联组件</small>
              </td>
              <td class="asset-version">
                {{ row.importedFrom && row.origin !== 'import' ? `导入 · ${sourceNames[row.origin]}` : sourceNames[row.origin] }} <code>v{{ row.version }}</code>
              </td>
              <td class="asset-validation">
                <span class="pill" :class="row.validation === 'passed' ? 'success' : row.validation === 'failed' ? 'error' : 'partial'">{{ assetStatusNames[row.validation] }}</span>
                <small>{{ impactNames[row.impact] }}</small>
              </td>
              <td class="asset-time">
                <time :datetime="row.updatedAt" :title="`创建于 ${dateLabel(row.createdAt)}`">{{ dateLabel(row.updatedAt) }}</time>
              </td>
            </tr>
          </tbody>
        </table>
        <PageFooter v-if="value.total > value.limit || value.offset" :total="value.total" :offset="value.offset" :limit="value.limit" @page="filters.set('page', String($event))" />
      </div>
      <div v-if="value.items.length || selection.length" class="asset-export">
        <div v-if="selection.length" class="actions">
          <span role="status">已选 {{ selection.length }} 条<span v-if="selection.length > selectedOnPage">，其中 {{ selection.length - selectedOnPage }} 条不在当前页</span></span>
          <button type="button" class="subtle" @click="selection = []">
            取消选择
          </button>
        </div>
        <small v-else-if="filtered">未勾选示例时，会导出整个项目库，包括筛选范围外的示例。</small>
        <small v-else>勾选示例可批量导出。</small>
        <div class="actions">
          <FilterSelect v-model="exportFormat" label="示例导出格式" :options="assetExportOptions" />
          <label class="check-control"><input v-model="saveLocal" type="checkbox"> 保存到本地目录</label>
          <input v-if="saveLocal" v-model="exportDirectory" placeholder="相对于导出根目录" aria-label="保存到本地目录">
          <span class="control-wrap" :title="exportHint">
            <button type="button" class="button" :disabled="Boolean(exportHint)" @click="exportSelected">
              <Download :size="15" aria-hidden="true" /> {{ selection.length ? `导出已选 ${selection.length} 条` : '导出整个项目库' }}
            </button>
          </span>
        </div>
      </div>
      <p v-if="exportError" class="inline-error" role="alert">
        {{ exportError }}
      </p>
    </section>
    <TransferDialog v-model="transfer" />
  </template>
</template>

<style scoped>
.asset-filters { --primary-filters: minmax(204px, 280px) 140px auto; }
.asset-filters .ci-component-picker { width: 100%; min-width: 0; }
.asset-filters .check-control, .asset-export .check-control { padding-inline: 2px; white-space: nowrap; cursor: pointer; font-size: 13px; }
.asset-list table { table-layout: fixed; overflow-wrap: anywhere; }
.asset-list th:first-child { width: 44px; }
.asset-list th:nth-child(3) { width: 18%; }
.asset-list th:nth-child(4) { width: 14%; }
.asset-list th:nth-child(5) { width: 135px; }
.asset-list th:last-child { width: 148px; }
.asset-list input { margin: 3px; }
.select-page { display: flex; align-items: center; gap: 12px; cursor: pointer; }
.select-page span { display: none; }
.asset-list .table-link { min-width: 0; max-width: 100%; font-size: 15px; }
.asset-list :is(.line-clamp, .code-preview) { margin-top: 4px; font-size: 13px; }
.asset-list .code-preview { max-width: 100%; }
.asset-list .chips { gap: 5px; margin-top: 7px; }
.asset-list .chip { border: 0; max-width: 100%; font-size: 12px; overflow-wrap: anywhere; }
.asset-list .chip:hover { background: var(--accent-bg); color: var(--accent-strong); }
.asset-list a:hover { text-decoration: underline; }
.asset-components a { display: block; width: fit-content; font-size: 13px; font-weight: 580; }
.asset-version, .asset-time { color: var(--muted); font-size: 13px; }
.asset-version code { display: block; }
.asset-validation small { margin-top: 3px; }
.asset-export { display: flex; align-items: center; flex-wrap: wrap; justify-content: space-between; gap: 10px; margin-block: 16px; color: var(--muted); font-size: 13px; }
.asset-export .actions { min-width: 0; }
.asset-export input { max-width: 100%; }
@media (max-width: 830px) {
  .asset-list :is(table, thead, tbody, thead tr), .select-page span { display: block; }
  .asset-list th:first-child { display: block; width: 100%; padding-inline: 14px; }
  .asset-list th:not(:first-child) { display: none; }
  .asset-list tbody tr { display: grid; grid-template-columns: 24px minmax(0, 1fr) auto; gap: 8px; padding: 14px; border-bottom: 1px solid var(--line); }
  .asset-list tbody tr:last-child { border: 0; }
  .asset-list td { padding: 0; border: 0; min-width: 0; }
  .asset-list td:first-child { grid-row: 1 / span 4; }
  .asset-list td:nth-child(2), .asset-components { grid-column: 2 / -1; }
  .asset-components, .asset-validation, .asset-version { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
  .asset-components a { margin-inline-end: 6px; }
  .asset-validation { grid-area: 3 / 2 / 4 / -1; }
  .asset-validation small { margin: 0; }
  .asset-version, .asset-time { font-size: 12px; }
}
</style>
