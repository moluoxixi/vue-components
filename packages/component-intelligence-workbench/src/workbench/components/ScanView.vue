<script setup lang="ts">
import type { DiagnosticEntry, Page } from '../../shared'
import { Activity, AlertTriangle, ArrowUpRight, CheckCircle2, FileSearch, ListFilter } from '@lucide/vue'
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { useFilters, useResource } from '../composables/resource'
import { useWorkbench } from '../composables/workbench'
import { dateLabel, diagnosticSeverityNames, params } from '../services/api'
import DiagnosticMessage from './DiagnosticMessage.vue'
import Evidence from './Evidence.vue'
import FilterSelect from './FilterSelect.vue'
import PageFooter from './PageFooter.vue'
import ScanActions from './ScanActions.vue'
import ScanPreflight from './ScanPreflight.vue'
import StatusPane from './StatusPane.vue'

const { project, overview, activeScan, indexed, query, revision } = useWorkbench()
const filters = useFilters()
const tab = computed(() => filters.value('tab', 'runs'))
const current = overview.value
const keyword = filters.model('q')
const stats = computed(() => current.value?.info?.stats)
const { value, error, loading } = useResource((signal) => {
  void revision.value
  return indexed.value && tab.value === 'diagnostics' ? query<Page<DiagnosticEntry>>(`diagnostics?${params({ q: keyword.value, severity: filters.value('severity'), offset: filters.offset(24) })}`, signal) : undefined
})
const phases = { inventory: '检查源码变化', discovery: '识别项目、组件和导出', analysis: '提取组件和类型', verification: '校验索引一致性' }
const duration = (milliseconds?: number) => milliseconds === undefined ? '—' : milliseconds < 1000 ? `${milliseconds} ms` : `${(milliseconds / 1000).toFixed(1)} s`
</script>

<template>
  <header class="page-head">
    <div>
      <div class="eyebrow">
        <Activity :size="16" /> 索引
      </div><h1>扫描与诊断</h1><p>更新组件知识，追踪每次扫描和源码问题。</p>
    </div><ScanActions />
  </header>
  <nav v-if="stats" class="scan-totals" aria-label="按解析状态查看组件">
    <RouterLink :to="{ name: 'overview', params: { project } }">
      组件总数 <strong>{{ stats.components }}</strong>
    </RouterLink>
    <RouterLink :to="{ name: 'overview', params: { project }, query: { status: 'success' } }">
      完整解析 <strong>{{ stats.successful }}</strong>
    </RouterLink>
    <RouterLink :to="{ name: 'overview', params: { project }, query: { status: 'partial' } }">
      部分解析 <strong>{{ stats.partial }}</strong>
    </RouterLink>
    <RouterLink :to="{ name: 'overview', params: { project }, query: { status: 'failed' } }">
      解析失败 <strong>{{ stats.failed }}</strong>
    </RouterLink>
  </nav>
  <ScanPreflight :check="current?.preflight" :compact="indexed" />
  <p v-if="activeScan?.status === 'queued'" class="panel section scan-progress" role="status">
    已排队。最多同时扫描两个项目，空出名额后将自动开始。
  </p>
  <div v-if="activeScan?.status === 'running'" class="panel section scan-progress" role="status">
    <div class="section-title">
      <h2><FileSearch :size="18" /> {{ activeScan.progress ? phases[activeScan.progress.phase] : '等待扫描进程' }}</h2><code v-if="activeScan.progress?.phase === 'analysis'">{{ activeScan.progress.completed }} / {{ activeScan.progress.total }}</code>
    </div>
    <progress v-if="activeScan.progress?.phase === 'analysis' && activeScan.progress.total" :value="activeScan.progress.completed" :max="activeScan.progress.total" aria-label="分析组件进度" />
    <progress v-else aria-label="扫描正在运行" />
  </div>
  <p v-if="activeScan?.status === 'failed'" class="inline-error" role="alert">
    <AlertTriangle :size="16" /> {{ activeScan.error }}
  </p>
  <nav class="tabs" aria-label="扫描视图">
    <button class="tab" :class="{ active: tab === 'runs' }" type="button" @click="filters.set('tab', 'runs')">
      <Activity :size="15" />扫描记录
    </button><button class="tab" :class="{ active: tab === 'diagnostics' }" type="button" @click="filters.set('tab', 'diagnostics')">
      <AlertTriangle :size="15" />诊断问题 <span class="counter"><template v-if="tab === 'diagnostics' && value && (keyword || filters.value('severity'))">{{ value.total }} / </template>{{ stats?.diagnostics ?? 0 }}</span>
    </button>
  </nav>
  <template v-if="tab === 'diagnostics'">
    <div class="filter-bar issue-filters">
      <label class="search-box"><ListFilter :size="17" /><input v-model="keyword" type="search" aria-label="搜索诊断" placeholder="搜索组件、问题、错误码或文件路径"></label>
      <FilterSelect label="严重程度" all="所有严重程度" :options="Object.entries(diagnosticSeverityNames)" :model-value="filters.value('severity')" @update:model-value="filters.set('severity', $event)" />
    </div>
    <StatusPane v-if="error" title="无法读取诊断" :message="error" error />
    <StatusPane v-else-if="loading && !value" title="正在读取诊断" busy />
    <StatusPane v-else-if="!value?.items.length" :title="indexed ? '没有匹配的诊断' : '等待首次扫描'" :message="indexed ? '试试清除严重程度或搜索筛选。' : '扫描完成后会显示已记录的问题。'" />
    <section v-else class="panel table-panel">
      <div class="table-scroll">
        <table class="issue-table">
          <thead><tr><th>严重程度 / 类型</th><th>问题原因与处理方式</th><th>组件与源码</th></tr></thead><tbody>
            <tr v-for="(item, index) in value.items" :key="`${item.code}-${item.componentId}-${item.source?.start.offset}-${index}`">
              <td><span class="pill" :class="item.severity">{{ diagnosticSeverityNames[item.severity] }}</span><code class="location">{{ item.code }}</code></td>
              <td><DiagnosticMessage :issue="item" /></td>
              <td>
                <RouterLink v-if="item.componentId" class="issue-component" :to="{ name: 'components', params: { project, component: item.componentId }, hash: '#diagnostics' }">
                  {{ item.componentName || '打开组件' }} <ArrowUpRight :size="13" aria-hidden="true" />
                </RouterLink>
                <Evidence v-if="item.source" :source="item.source" />
                <small v-if="!item.source && !item.componentId">项目级诊断</small>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <PageFooter :total="value.total" :offset="value.offset" :limit="value.limit" @page="filters.set('page', String($event))" />
    </section>
  </template>
  <template v-else>
    <StatusPane v-if="!current?.history.length" title="暂无扫描任务" message="选择全量扫描建立第一个组件索引。" />
    <section v-else class="panel table-panel">
      <div class="table-scroll">
        <table>
          <thead><tr><th>开始时间</th><th>方式</th><th>结果</th><th>耗时</th><th>发现 / 解析 / 复用</th><th>变化</th></tr></thead><tbody>
            <tr v-for="job in current.history" :key="job.id">
              <td>{{ job.status === 'queued' ? '等待开始' : dateLabel(job.startedAt) }}</td><td>{{ job.mode === 'full' ? '全量' : '增量' }}</td><td><span class="pill" :class="job.status === 'done' ? 'success' : job.status"><CheckCircle2 v-if="job.status === 'done'" :size="13" />{{ job.status === 'done' ? job.result?.changes.mode === 'unchanged' ? '无变化' : '完成' : job.status === 'failed' ? '失败' : job.status === 'queued' ? '已排队' : '运行中' }}</span><small v-if="job.error">{{ job.error }}</small></td><td class="numeric">
                {{ duration(job.duration) }}
              </td><td class="numeric">
                {{ job.result ? `${job.result.stats.components} / ${job.result.changes.parsed} / ${job.result.changes.reused}` : '—' }}
              </td><td>
                <details v-if="job.result">
                  <summary>+{{ job.result.changes.added.length }} · ~{{ job.result.changes.modified.length }} · −{{ job.result.changes.removed.length }}</summary><div class="scan-files">
                    <code v-for="(path, index) in [...job.result.changes.added, ...job.result.changes.modified, ...job.result.changes.removed]" :key="index">{{ path }}</code><p v-if="!job.result.changes.added.length && !job.result.changes.modified.length && !job.result.changes.removed.length">
                      没有文件变化
                    </p>
                  </div>
                </details><span v-else>—</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </template>
</template>

<style scoped>
.scan-totals { display: flex; gap: 12px clamp(16px, 4vw, 48px); align-items: baseline; flex-wrap: wrap; margin-block-end: 18px; }
.scan-totals a { display: flex; gap: 10px; align-items: baseline; color: var(--muted); font-size: 14px; }
.scan-totals strong { font: 620 20px var(--mono); color: var(--text); }
.scan-totals a:hover, .scan-totals a:hover strong { color: var(--accent-strong); text-decoration: underline; text-underline-offset: 4px; }
.issue-filters { --filter-width: 144px; }
.issue-component { display: inline-flex; align-items: center; gap: 4px; margin-bottom: 5px; font-size: 14px; font-weight: 620; overflow-wrap: anywhere; }
.issue-table { table-layout: fixed; }
.issue-table th:first-child { width: 16%; }
.issue-table th:last-child { width: 39%; }
.issue-table .location { margin-top: 5px; }
@media (max-width: 920px) {
  .issue-table, .issue-table tbody, .issue-table tr, .issue-table td { display: block; }
  .issue-table thead { display: none; }
  .issue-table tr { padding: 16px; }
  .issue-table tr + tr { border-top: 1px solid var(--line); }
  .issue-table td { padding: 0; border: 0; }
  .issue-table td + td { margin-top: 10px; }
  .issue-table td:first-child { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .issue-table .location { margin-top: 0; }
}
@media (max-width: 560px) {
  .issue-filters { --filter-width: 100%; }
  .scan-totals { display: grid; grid-template-columns: 1fr 1fr; }
}
</style>
