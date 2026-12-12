<script setup lang="ts">
import type { ComponentPage } from '../../shared'
import { Activity, ArrowRight, ArrowUpRight, Boxes, CalendarDays, ClipboardCopy, Clock3, Component, CornerDownLeft, Folder, GitBranch, ListFilter, Table2 } from '@lucide/vue'
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { useFilters, useResource } from '../composables/resource'
import { useWorkbench } from '../composables/workbench'
import { dateLabel, params, preferredImportPath, statusNames, visibilityNames } from '../services/api'
import { apiCoverage } from '../services/api-members'
import FilterSelect from './FilterSelect.vue'
import ListFilters from './ListFilters.vue'
import PageFooter from './PageFooter.vue'
import ScanActions from './ScanActions.vue'
import ScanPreflight from './ScanPreflight.vue'
import StatusPane from './StatusPane.vue'

const { overview, project, activeScan, scanBusy, indexed, query, revision } = useWorkbench()
const filters = useFilters()
const state = overview.value
const info = computed(() => state.value?.info)
const frameworkNames = { vue: 'Vue', react: 'React', unknown: '未识别框架' }
const keyword = computed(() => filters.value('q'))
// Decorative only. Search, filtering and public status always use the index.
const symbols = [
  [/calendar|date|time/i, CalendarDays],
  [/copy|clipboard/i, ClipboardCopy],
  [/tree|cascader/i, GitBranch],
  [/select|filter/i, ListFilter],
  [/table|column|grid/i, Table2],
  [/enter|shortcut/i, CornerDownLeft],
] as const
const size = 24
const { value, error, loading, refresh } = useResource((signal) => {
  void revision.value
  if (!indexed.value)
    return undefined
  return query<ComponentPage>(`components?${params({
    q: keyword.value,
    offset: filters.offset(size),
    limit: size,
    directory: filters.value('directory'),
    visibility: filters.value('visibility'),
    status: filters.value('status'),
    format: filters.value('format'),
    examples: filters.value('examples'),
    delivery: filters.value('delivery'),
    saved: filters.value('saved'),
    undocumented: filters.value('undocumented'),
    sort: filters.value('sort') || (keyword.value.trim() ? undefined : 'public'),
  })}`, signal)
})
const cards = computed(() => value.value?.items.map((item) => {
  const path = preferredImportPath(item.name, item.importPaths)
  const members = item.props + item.events + item.slots + item.exposed
  return {
    item,
    icon: symbols.find(([pattern]) => pattern.test(item.name))?.[1] ?? Component,
    path: path || item.source.path,
    coverage: apiCoverage(members, item.undocumented),
    coverageHint: members
      ? `已识别 ${members} 项 API，其中 ${members - item.undocumented} 项有说明。属性 ${item.props} 项，事件 ${item.events} 项，插槽 ${item.slots} 项，公开方法与属性 ${item.exposed} 项。`
      : '暂未识别到 API。',
  }
}) ?? [])
const visibility = Object.entries(visibilityNames)
const savedOptions = [['yes', '有已保存示例'], ['no', '无已保存示例']] as const
const documentationOptions = [['yes', '有缺失说明'], ['no', '无缺失说明']] as const
const sortOptions = [['name', '按名称排序'], ['saved', '已保存示例最多'], ['examples', '源码用例最多'], ['api', 'API 最多']] as const
const advanced = computed(() => [
  { key: 'directory', label: '源码目录', all: '全部目录', options: (value.value?.directories ?? []).map(directory => [directory, directory] as const) },
  { key: 'status', label: '解析状态', all: '全部解析状态', options: Object.entries(statusNames) },
  { key: 'format', label: '源码格式', all: '全部源码格式', options: ['sfc', 'tsx', 'jsx', 'ts', 'js'].map(format => [format, format.toUpperCase()] as const) },
  { key: 'examples', label: '源码用例', all: '源码用例不限', options: [['yes', '有源码用例'], ['no', '无源码用例']] as const },
  { key: 'delivery', label: '文档交付', all: '文档交付不限', options: [['ready', '已选文档示例'], ['missing', '缺少文档示例'], ['off', '不提供给文档']] as const },
])
const filtered = computed(() => ['q', 'visibility', 'saved', 'undocumented', ...advanced.value.map(field => field.key)].some(key => filters.value(key)))
const scanTitle = computed(() => {
  if (activeScan.value?.status === 'queued')
    return '已排队，等待扫描'
  if (scanBusy.value)
    return '正在查找项目组件'
  return activeScan.value?.status === 'failed' ? '上次扫描未完成' : '先扫描项目，查找组件'
})
</script>

<template>
  <header class="page-head catalog-heading">
    <div>
      <div class="eyebrow">
        <Boxes :size="16" aria-hidden="true" /> 组件概览
      </div>
      <h1>{{ info?.project.name ?? state?.registration.name ?? '项目组件' }}</h1>
      <div class="project-meta">
        <span v-if="info" class="pill info">{{ frameworkNames[info.framework.name] }} {{ info.framework.versionRange ?? '' }}</span>
        <span v-if="state" :title="info?.project.root"><Folder :size="15" aria-hidden="true" /><code>{{ state.registration.directory }}</code></span>
        <span v-if="info"><Clock3 :size="14" aria-hidden="true" />更新于 {{ dateLabel(info.extraction.analyzedAt) }}</span>
        <RouterLink v-if="state" class="catalog-scan" :to="{ name: 'scan', params: { project } }">
          <Activity :size="15" aria-hidden="true" /> {{ scanBusy ? '查看扫描进度' : '索引状态' }} <ArrowRight :size="13" aria-hidden="true" />
        </RouterLink>
      </div>
    </div>
  </header>

  <StatusPane v-if="!state && overview.loading.value" title="正在读取项目" busy />
  <StatusPane v-else-if="state?.indexError" title="项目目录不可用" :message="state.indexError" error>
    <RouterLink class="button" :to="{ name: 'settings', params: { project } }">
      检查项目配置
    </RouterLink>
  </StatusPane>
  <template v-else-if="!info">
    <ScanPreflight :check="state?.preflight" compact />
    <StatusPane
      :title="scanTitle"
      :busy="scanBusy"
      :error="activeScan?.status === 'failed'"
      :message="scanBusy ? '扫描完成后，这里会自动显示组件。' : activeScan?.error || '扫描完成后，打开组件就能查看属性、事件、插槽和关系图谱。'"
    >
      <ScanActions v-if="!scanBusy" compact />
    </StatusPane>
  </template>

  <template v-else>
    <ScanPreflight v-if="state?.preflight?.unresolvedVue" :check="state.preflight" />
    <ListFilters class="catalog-toolbar" subject="组件" placeholder="搜索组件名称、说明或属性名" :advanced="advanced">
      <FilterSelect label="公开状态" all="全部公开状态" :options="visibility" :model-value="filters.value('visibility')" @update:model-value="filters.set('visibility', $event)" />
      <FilterSelect label="已保存示例" all="已保存示例不限" :options="savedOptions" :model-value="filters.value('saved')" @update:model-value="filters.set('saved', $event)" />
      <FilterSelect label="API 说明" all="API 说明不限" :options="documentationOptions" :model-value="filters.value('undocumented')" @update:model-value="filters.set('undocumented', $event)" />
    </ListFilters>

    <StatusPane v-if="error" title="无法读取组件列表" :message="error" error>
      <button type="button" class="button" @click="refresh">
        重试
      </button>
    </StatusPane>
    <StatusPane v-else-if="loading && !value" title="正在读取组件" busy />
    <section v-else-if="value" aria-labelledby="catalog-title" :aria-busy="loading">
      <div class="filter-results section-title">
        <div class="actions">
          <h2 id="catalog-title" aria-live="polite">
            {{ filtered ? '匹配组件' : '全部组件' }} <span class="counter">{{ value.total }}</span>
          </h2>
          <RouterLink v-if="filtered || filters.value('sort')" class="subtle" :to="{ name: 'overview', params: { project } }">
            清除筛选
          </RouterLink>
        </div>
        <FilterSelect label="组件排序" :all="keyword.trim() ? '按相关性排序' : '公开组件优先'" :options="sortOptions" :model-value="filters.value('sort')" @update:model-value="filters.set('sort', $event)" />
      </div>
      <StatusPane v-if="!cards.length && value.offset" title="这一页没有组件" message="组件数量可能已变化。">
        <button type="button" class="button" @click="filters.set('page', '')">
          返回第一页
        </button>
      </StatusPane>
      <StatusPane v-else-if="!cards.length && filtered" title="没有匹配的组件" message="试试更短的组件名、属性名，或清除筛选条件。" />
      <StatusPane v-else-if="!cards.length" title="还没有找到组件" message="请检查扫描目录、排除项和项目依赖。">
        <RouterLink class="button" :to="{ name: 'scan', params: { project } }">
          查看扫描结果
        </RouterLink>
      </StatusPane>
      <ul v-else class="catalog-grid">
        <li v-for="({ item, icon, path, coverage, coverageHint }, index) in cards" :key="item.id" class="catalog-card panel">
          <RouterLink class="catalog-open" :aria-labelledby="`catalog-name-${index}`" :to="{ name: 'components', params: { project, component: item.id }, query: $route.query }">
            <div class="catalog-card-head">
              <span class="catalog-symbol"><component :is="icon" :size="20" :stroke-width="1.8" aria-hidden="true" /></span>
              <h3 :id="`catalog-name-${index}`">
                {{ item.name }}
              </h3>
              <span class="pill" :class="item.visibility === 'public' ? 'success' : ''" :title="item.visibility === 'unknown' ? '还没有确认这个组件的公开导入入口。' : undefined">{{ visibilityNames[item.visibility] }}</span>
            </div>
            <p v-if="item.description" class="line-clamp" :title="item.description">
              {{ item.description }}
            </p>
            <div class="catalog-origin">
              <span v-if="item.status !== 'success'" class="pill" :class="item.status">{{ statusNames[item.status] }}</span>
              <code class="catalog-path" :title="item.source.path">{{ path }}</code>
            </div>
          </RouterLink>
          <dl class="catalog-api">
            <div :title="coverageHint">
              <dt>API 说明</dt>
              <dd>{{ coverage }}</dd>
            </div>
            <div title="在项目源码中找到的用法，可能来自测试、演示或业务代码。">
              <dt>源码用例</dt>
              <dd>
                <RouterLink v-if="item.examples" :aria-label="`查看 ${item.name} 的 ${item.examples} 条源码用例`" :to="{ name: 'relations', params: { project }, query: { root: `c:${item.id}`, kind: 'usage' } }">
                  {{ item.examples }} <ArrowUpRight :size="12" aria-hidden="true" />
                </RouterLink>
                <span v-else>0</span>
              </dd>
            </div>
            <div title="已存入示例库并关联到这个组件的示例。">
              <dt>已保存示例</dt>
              <dd>
                <RouterLink v-if="item.savedExamples" :aria-label="`查看 ${item.name} 的 ${item.savedExamples} 条已保存示例`" :to="{ name: 'assets', params: { project }, query: { component: item.id } }">
                  {{ item.savedExamples }} <ArrowUpRight :size="12" aria-hidden="true" />
                </RouterLink>
                <span v-else>0</span>
                <RouterLink v-if="item.documentationExamples" class="documentation-count" :to="{ name: 'components', params: { project, component: item.id }, query: $route.query, hash: '#exports' }" :title="`已为文档选择 ${item.documentationExamples} 条示例，点击查看指定版本。`">
                  文档 {{ item.documentationExamples }}
                </RouterLink>
              </dd>
            </div>
          </dl>
        </li>
      </ul>
      <PageFooter v-if="cards.length && (value.total > size || value.offset)" :total="value.total" :offset="value.offset" :limit="value.limit" @page="filters.set('page', String($event))" />
    </section>
  </template>
</template>

<style scoped>
.catalog-heading { display: grid; grid-template-columns: minmax(0, 1fr) min(32%, 368px); align-items: center; padding-bottom: 24px; }
.catalog-heading::after { content: ''; height: 138px; background: url('../styles/catalog-illustration.svg') right center / contain no-repeat; }
.catalog-heading h1 { font-size: clamp(26px, 3.2vw, 38px); letter-spacing: -.035em; }
.catalog-heading .eyebrow { font-size: 13px; margin-bottom: 12px; }
.catalog-heading .project-meta { gap: 10px 18px; font-size: 13px; margin-top: 16px; }
.project-meta > span, .catalog-scan { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
.catalog-scan:hover { text-decoration: underline; text-underline-offset: 4px; }
.catalog-toolbar { --primary-filters: 135px 150px 134px; }
.catalog-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(310px, 100%), 1fr)); gap: 16px; padding: 0; margin: 0 0 16px; list-style: none; }
.catalog-card { min-width: 0; display: flex; flex-direction: column; border-radius: 13px; transition: border-color .16s, box-shadow .16s; }
.catalog-card:has(.catalog-open:hover), .catalog-card:focus-within { border-color: color-mix(in srgb, var(--accent) 55%, var(--line)); box-shadow: 0 5px 18px #2345760c; }
.catalog-open { display: flex; flex-direction: column; flex: 1; gap: 12px; padding: 20px 20px 16px; color: var(--text); border-radius: inherit; }
.catalog-card-head, .catalog-origin { display: flex; align-items: center; gap: 8px; }
.catalog-card-head h3 { flex: 1; min-width: 0; overflow-wrap: anywhere; font-size: 17px; letter-spacing: -.02em; font-weight: 680; }
.catalog-symbol { display: grid; place-items: center; width: 36px; height: 36px; flex: none; margin-inline-end: 3px; border-radius: 10px; color: var(--accent); background: var(--accent-bg); }
.catalog-open:hover h3 { color: var(--accent); }
.catalog-open p { color: var(--muted); font-size: 14px; line-height: 1.6; overflow-wrap: anywhere; }
.catalog-origin { margin-top: auto; min-width: 0; }
.catalog-path { color: var(--soft); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
.catalog-api { display: flex; align-items: center; flex-wrap: wrap; justify-content: space-between; gap: 4px 8px; margin: 0 20px; border-top: 1px solid var(--line); padding: 12px 0; }
.catalog-api > div { display: flex; align-items: center; column-gap: 6px; }
.catalog-api dt { color: var(--muted); font-size: 12px; }
.catalog-api dd { margin: 0; font-size: 13px; font-weight: 600; font-variant-numeric: tabular-nums; }
.catalog-api dd span { color: var(--soft); font-weight: 400; }
.catalog-api dd a { display: inline-flex; align-items: center; gap: 4px; min-height: 24px; }
.catalog-api dd a:hover { text-decoration: underline; }
.catalog-api dd .documentation-count { margin-inline-start: 6px; font: 500 12px var(--sans); white-space: nowrap; }
@media (max-width: 860px) {
  .catalog-heading { grid-template-columns: minmax(0, 1fr); }
  .catalog-heading::after { display: none; }
}
@media (max-width: 680px) {
  .catalog-heading .project-meta { gap: 8px 12px; font-size: 12px; }
  .catalog-heading h1 { font-size: clamp(20px, 5.6vw, 28px); }
  .catalog-open { padding: 16px; gap: 10px; }
  .catalog-api { margin-inline: 16px; }
  .catalog-card-head h3 { font-size: 16px; }
  .catalog-grid { gap: 12px; }
}
</style>
