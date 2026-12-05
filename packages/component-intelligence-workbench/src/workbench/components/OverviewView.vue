<script setup lang="ts">
import type { ComponentPage } from '../../shared'
import { Activity, ArrowUpRight, Boxes, Search, SlidersHorizontal } from '@lucide/vue'
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { useFilters, useResource } from '../composables/resource'
import { useWorkbench } from '../composables/workbench'
import { dateLabel, params, preferredImportPath, statusNames, visibilityNames } from '../services/api'
import FilterSelect from './FilterSelect.vue'
import PageFooter from './PageFooter.vue'
import ScanActions from './ScanActions.vue'
import StatusPane from './StatusPane.vue'

const { overview, project, activeScan, indexed, query, revision } = useWorkbench()
const filters = useFilters()
const state = computed(() => overview.value.value?.registration.id === project.value ? overview.value.value : undefined)
const info = computed(() => state.value?.info)
const size = 24
const { value, error, loading, refresh } = useResource((signal) => {
  void revision.value
  if (!indexed.value)
    return undefined
  const keyword = filters.value('q')
  return query<ComponentPage>(`components?${params({
    q: keyword,
    offset: filters.offset(size),
    limit: size,
    directory: filters.value('directory'),
    visibility: filters.value('visibility'),
    status: filters.value('status'),
    format: filters.value('format'),
    examples: filters.value('examples'),
    sort: filters.value('sort') || (keyword.trim() ? undefined : 'public'),
  })}`, signal)
})
const visibility = Object.entries(visibilityNames)
const exampleOptions = [['yes', '有真实示例'], ['no', '暂无真实示例']] as const
const advanced = computed(() => [
  { key: 'directory', label: '源码目录', all: '所有目录', options: (value.value?.directories ?? []).map(directory => [directory, directory] as const) },
  { key: 'status', label: '解析状态', all: '所有解析状态', options: Object.entries(statusNames) },
  { key: 'format', label: '源码格式', all: '所有源码格式', options: ['sfc', 'tsx', 'jsx', 'ts', 'js'].map(format => [format, format.toUpperCase()] as const) },
  { key: 'sort', label: '组件排序', all: '默认排序', options: [['name', '组件名称'], ['examples', '示例最多'], ['api', 'API 最多']] as const },
])
const advancedCount = computed(() => advanced.value.filter(field => filters.value(field.key)).length)
const filtered = computed(() => Boolean(advancedCount.value || ['q', 'visibility', 'examples'].some(key => filters.value(key))))
</script>

<template>
  <header class="page-head">
    <div>
      <div class="eyebrow">
        <Boxes :size="16" aria-hidden="true" /> 组件概览
      </div>
      <h1>{{ info?.project.name ?? state?.registration.name ?? '项目组件' }}</h1>
      <div class="project-meta">
        <span v-if="info" class="pill success">{{ info.framework.name === 'vue' ? 'Vue' : info.framework.name }} {{ info.framework.versionRange ?? '' }}</span>
        <code v-if="state" :title="info?.project.root">{{ state.registration.directory }}</code>
        <span v-if="info">更新于 {{ dateLabel(info.extraction.analyzedAt) }}</span>
      </div>
    </div>
    <RouterLink v-if="state" class="button catalog-scan" :to="{ name: 'scan', params: { project } }">
      <Activity :size="15" aria-hidden="true" /> {{ activeScan?.status === 'running' ? '查看扫描进度' : '索引状态' }}
    </RouterLink>
  </header>

  <StatusPane v-if="!state && overview.loading.value" title="正在读取项目" busy />
  <StatusPane v-else-if="state?.indexError" title="项目目录不可用" :message="state.indexError" error />
  <StatusPane v-else-if="!info" :title="activeScan?.status === 'running' ? '正在查找项目组件' : '扫描项目，查找组件'" :message="activeScan?.status === 'running' ? '扫描结束后，组件会出现在这里。' : '扫描完成后，可以打开组件查看 API、类型和关系图谱。'">
    <ScanActions v-if="activeScan?.status !== 'running'" compact />
  </StatusPane>

  <template v-else>
    <div class="catalog-toolbar">
      <div class="catalog-controls">
        <label class="search-box">
          <Search :size="17" aria-hidden="true" />
          <input :value="filters.value('q')" type="search" placeholder="搜索组件名、描述或 Props" aria-label="搜索组件" @input="filters.set('q', ($event.target as HTMLInputElement).value)">
        </label>
        <FilterSelect label="公开状态" all="全部公开状态" :options="visibility" :model-value="filters.value('visibility')" @update:model-value="filters.set('visibility', $event)" />
        <FilterSelect label="真实示例" all="示例不限" :options="exampleOptions" :model-value="filters.value('examples')" @update:model-value="filters.set('examples', $event)" />
      </div>
      <details class="catalog-advanced" :open="advancedCount > 0">
        <summary><SlidersHorizontal :size="14" aria-hidden="true" /> 更多筛选 <span v-if="advancedCount" class="counter">{{ advancedCount }}</span></summary>
        <div class="filter-bar">
          <FilterSelect v-for="field in advanced" :key="field.key" :label="field.label" :all="field.all" :options="field.options" :model-value="filters.value(field.key)" @update:model-value="filters.set(field.key, $event)" />
        </div>
      </details>
    </div>

    <StatusPane v-if="error" title="无法读取组件列表" :message="error" error>
      <button type="button" class="button" @click="refresh">
        重试
      </button>
    </StatusPane>
    <StatusPane v-else-if="loading && !value" title="正在读取组件" busy />
    <template v-else-if="value">
      <section aria-labelledby="catalog-title" :aria-busy="loading">
        <div class="catalog-results section-title">
          <h2 id="catalog-title">
            组件 <span class="counter">{{ value.total }}</span>
          </h2>
          <RouterLink v-if="filtered" class="subtle" :to="{ name: 'overview', params: { project } }">
            清除筛选
          </RouterLink>
        </div>
        <StatusPane v-if="!value.items.length" :title="filtered ? '没有匹配的组件' : '索引中暂无组件'" :message="filtered ? '试试更短的关键词，或清除筛选。' : '打开索引状态可以查看扫描范围和结果。'" />
        <ul v-else class="catalog-grid">
          <li v-for="(item, index) in value.items" :key="item.id">
            <RouterLink class="catalog-card panel" :aria-labelledby="`catalog-name-${index}`" :to="{ name: 'components', params: { project, component: item.id }, query: $route.query }">
              <div class="catalog-card-head">
                <h3 :id="`catalog-name-${index}`">
                  {{ item.name }}
                </h3>
                <ArrowUpRight class="catalog-card-arrow" :size="16" aria-hidden="true" />
              </div>
              <div class="catalog-card-body">
                <p v-if="item.description" class="line-clamp" :title="item.description">
                  {{ item.description }}
                </p>
                <code class="catalog-path" :title="item.source.path">{{ preferredImportPath(item.name, item.importPaths) ?? item.source.path }}</code>
                <div class="chips">
                  <span class="pill" :class="item.visibility === 'public' ? 'success' : ''" :title="item.visibility === 'unknown' ? '还没有确认这个组件的公开导入入口。' : undefined">{{ visibilityNames[item.visibility] }}</span>
                  <span v-if="item.status !== 'success'" class="pill" :class="item.status">{{ statusNames[item.status] }}</span>
                </div>
              </div>
              <dl class="catalog-api">
                <div><dt>Props</dt><dd>{{ item.props }}</dd></div>
                <div><dt>Events</dt><dd>{{ item.events }}</dd></div>
                <div><dt>Slots</dt><dd>{{ item.slots }}</dd></div>
                <div><dt>源码用例</dt><dd>{{ item.examples }}</dd></div>
              </dl>
            </RouterLink>
          </li>
        </ul>
        <PageFooter v-if="value.total > size || value.offset" :total="value.total" :offset="value.offset" :limit="value.limit" @page="filters.set('page', String($event))" />
      </section>
    </template>
  </template>
</template>

<style scoped>
.catalog-scan { color: var(--muted); }
.catalog-toolbar { padding-bottom: 15px; border-bottom: 1px solid var(--line); }
.catalog-controls { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.catalog-controls .search-box { max-width: 490px; }
.catalog-controls .ci-filter-select { --filter-width: 124px; }
.catalog-advanced { margin-top: 9px; }
.catalog-advanced summary { display: inline-flex; align-items: center; gap: 6px; color: var(--muted); font-size: 12px; }
.catalog-advanced summary::after { content: ''; width: 5px; height: 5px; margin-left: 3px; border: solid currentColor; border-width: 0 1px 1px 0; transform: translateY(-2px) rotate(45deg); }
.catalog-advanced[open] summary::after { transform: translateY(1px) rotate(225deg); }
.catalog-advanced .filter-bar { margin: 9px 0 0; }
.catalog-advanced .ci-filter-select { --filter-width: 132px; }
.catalog-results { min-height: 35px; margin: 10px 0 5px; }
.catalog-results h2 { font-size: 17px; }
.catalog-results .subtle { font-size: 12px; }
.catalog-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(252px, 100%), 1fr)); gap: 16px; padding: 0; margin: 0 0 16px; list-style: none; }
.catalog-grid > li { min-width: 0; }
.catalog-card { display: flex; flex-direction: column; gap: 10px; min-width: 0; height: 100%; padding: 15px 15px 0; color: var(--text); }
.catalog-card:hover { border-color: var(--accent); background: var(--canvas); color: var(--text); }
.catalog-card-head { display: flex; align-items: center; gap: 8px; }
.catalog-card-head h3 { flex: 1; min-width: 0; overflow-wrap: anywhere; font-size: 16px; font-weight: 680; }
.catalog-card-arrow { color: var(--soft); }
.catalog-card:hover .catalog-card-arrow { color: var(--accent); }
.catalog-card-body { flex: 1; min-width: 0; display: grid; align-content: start; gap: 6px; }
.catalog-card-body p { color: var(--muted); font-size: 12px; }
.catalog-path { color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; }
.catalog-api { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; border-top: 1px solid var(--line); margin: 1px 0 0; padding: 8px 0 9px; }
.catalog-api > div { display: flex; flex-direction: column-reverse; gap: 2px; }
.catalog-api dt { color: var(--muted); font-size: 10px; }
.catalog-api dd { margin: 0; font: 630 14px/1.15 var(--mono); }
.catalog-api > div:last-child dd { color: var(--accent); }
</style>
