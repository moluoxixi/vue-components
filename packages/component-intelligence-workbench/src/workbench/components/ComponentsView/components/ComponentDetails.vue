<script setup lang="ts">
import type { AssistantContext, ComponentDetail } from '../../../../shared'
import type { ApiMember } from '../../../services/api-members'
import { ArrowLeft, ArrowUpRight, BookOpen, ChevronDown, CircleAlert, CodeXml, Copy, FileCheck2, GitFork, List, MoveHorizontal, Search, Table2 } from '@lucide/vue'
import { ElDropdown, ElDropdownItem, ElDropdownMenu } from 'element-plus'
import { computed, nextTick, ref, useTemplateRef, watch, watchEffect } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useResource } from '../../../composables/resource'
import { useWorkbench } from '../../../composables/workbench'
import { copyText, diagnosticSeverityNames, errorMessage, preferredImportPath, statusNames, visibilityNames } from '../../../services/api'
import { apiCoverage, apiSections, filterApiSections } from '../../../services/api-members'
import DiagnosticMessage from '../../DiagnosticMessage.vue'
import Evidence from '../../Evidence.vue'
import ScanActions from '../../ScanActions.vue'
import StatusPane from '../../StatusPane.vue'
import ComponentApiTable from './ComponentDetails/components/ComponentApiTable.vue'

const props = defineProps<{ component: string }>()
const route = useRoute()
const router = useRouter()
const { project, query, revision, context, overview, setDelivery } = useWorkbench()
const { value, loading, error, refresh } = useResource((signal) => {
  void revision.value
  return query<ComponentDetail>(`component/${encodeURIComponent(props.component)}`, signal)
})
const item = computed(() => value.value?.component)
const canProvide = computed(() => item.value?.visibility === 'public' && Boolean(item.value.packageName))
const provided = computed(() => Boolean(item.value && canProvide.value && !overview.value.value?.delivery.excludedComponents.includes(item.value.id)))
const deliveryPending = ref(false)
const deliveryError = ref('')
const deliveryHint = computed(() => deliveryPending.value ? '正在保存，完成后可再次修改。' : !canProvide.value ? '尚未确认组件的公开导出入口。补充导出并重新扫描后即可勾选。' : undefined)

async function changeDelivery(event: Event) {
  const input = event.target as HTMLInputElement
  const component = item.value
  if (!component || deliveryPending.value)
    return
  deliveryPending.value = true
  deliveryError.value = ''
  try {
    await setDelivery({ kind: 'component', id: component.id, provided: input.checked })
  }
  catch (error) {
    input.checked = provided.value
    deliveryError.value = errorMessage(error)
  }
  finally {
    deliveryPending.value = false
  }
}
const importPath = computed(() => item.value && preferredImportPath(item.value.name, item.value.exports.flatMap(entry => entry.importPath ?? [])))
const importBinding = computed(() => {
  const component = item.value
  const path = importPath.value
  if (!component || !path || !/^[A-Z_$][\w$]*$/.test(component.name))
    return undefined
  const entries = component.exports.filter(entry => entry.importPath === path)
  if (entries.some(entry => entry.name === component.name))
    return `{ ${component.name} }`
  if (entries.some(entry => entry.name === 'default'))
    return component.name
  return undefined
})
const importText = useTemplateRef<HTMLElement>('importText')
const keyword = ref('')
const missingOnly = ref(false)
const mobileTable = ref(localStorage.getItem('ci.mobileApi') === 'table')
const layoutAction = computed(() => mobileTable.value ? '切换为列表' : '切换为表格')
watch(mobileTable, table => localStorage.setItem('ci.mobileApi', table ? 'table' : 'list'))
const article = useTemplateRef<HTMLElement>('article')
const reader = computed(() => article.value?.closest('main'))
const apiSearch = useTemplateRef<HTMLInputElement>('apiSearch')
const api = computed(() => item.value && filterApiSections<ApiMember>(item.value, keyword.value, missingOnly.value))
const extractionLabels = { description: '组件描述', props: '属性', events: '事件', slots: '插槽', exposed: '公开方法与属性', exports: '导出', examples: '源码用例', sources: '源码位置', types: '类型定义' }
const diagnostics = computed(() => value.value?.diagnostics ?? [])
const hasDiagnostics = computed(() => diagnostics.value.length > 0 || (item.value && item.value.extraction.status !== 'success'))
const sections = computed(() => [
  ...(api.value?.groups ?? []).map(section => ({ id: section.id, label: `${section.label} ${section.title}`, count: section.members.length })),
  { id: 'exports', label: '文档交付' },
  ...hasDiagnostics.value ? [{ id: 'diagnostics', label: '分析诊断', count: diagnostics.value.length || undefined }] : [],
])
const active = ref('props')
const activeApi = computed(() => apiSections.find(section => section.id === active.value))
const activeLabel = computed(() => activeApi.value?.label ?? sections.value.find(section => section.id === active.value)?.label)
const sectionAnchor = computed(() => route.hash.slice(1) || route.query.tab)
const catalogQuery = computed(() => ({ ...route.query, tab: undefined }))
const inContext = computed<AssistantContext>(() => ({
  label: item.value?.name,
  component: item.value?.id ?? props.component,
  section: activeApi.value?.id,
}))
watchEffect(() => {
  context.value = inContext.value
})

function readingBounds(main: HTMLElement) {
  const bounds = main.getBoundingClientRect()
  return { top: bounds.top + Number.parseFloat(getComputedStyle(main).scrollPaddingTop), bottom: bounds.bottom }
}

function markReadingSection() {
  const first = document.getElementById(sections.value[0].id)
  if (!first || !reader.value)
    return
  const { top, bottom } = readingBounds(reader.value)
  const margin = Number.parseFloat(getComputedStyle(first).scrollMarginTop) || 0
  const readingTop = top + margin + 6
  if (active.value === sectionAnchor.value) {
    const selected = document.getElementById(active.value)?.getBoundingClientRect()
    if (selected && selected.top > readingTop && selected.top < bottom)
      return
  }
  let current: string = api.value?.groups[0]?.id ?? ''
  for (const section of sections.value) {
    const marker = document.getElementById(section.id)
    if (marker && marker.getBoundingClientRect().top <= readingTop)
      current = section.id
  }
  active.value = current
}

function resetSearch() {
  keyword.value = ''
  missingOnly.value = false
  apiSearch.value?.focus({ preventScroll: true })
}

function jumpTo(id: string) {
  const target = document.getElementById(id)
  if (!target)
    return
  active.value = id
  target.scrollIntoView({ block: 'start' })
  target.querySelector('h2')?.focus({ preventScroll: true })
}

function sectionLink(id: string) {
  return { name: 'components', params: { project: project.value, component: props.component }, query: catalogQuery.value, hash: `#${id}` }
}

function selectSection(id: string) {
  if (route.hash === `#${id}`)
    jumpTo(id)
  else
    void router.push(sectionLink(id))
}

watch([keyword, missingOnly], () => {
  active.value = api.value?.groups[0]?.id ?? ''
  if (!reader.value || !article.value)
    return
  const { top, bottom } = readingBounds(reader.value)
  const first = article.value.querySelector('.api-table tbody tr, .status-pane')
  // Scroll the search and results together so the sticky outline never covers the input.
  if (article.value.getBoundingClientRect().top < top || (first && first.getBoundingClientRect().bottom > bottom))
    article.value.scrollIntoView({ block: 'start' })
}, { flush: 'post' })
watch([() => item.value?.id, sectionAnchor], async ([id, anchor]) => {
  if (!id || route.name !== 'components')
    return
  if (apiSections.some(section => section.id === anchor) && !sections.value.some(section => section.id === anchor)) {
    keyword.value = ''
    missingOnly.value = false
    await nextTick()
  }
  if (typeof anchor === 'string' && sections.value.some(section => section.id === anchor))
    jumpTo(anchor)
  else
    markReadingSection()
}, { flush: 'post' })
watch(reader, (main, _, onCleanup) => {
  if (!main)
    return
  main.addEventListener('scroll', markReadingSection, { passive: true })
  const resize = new ResizeObserver(markReadingSection)
  resize.observe(main)
  onCleanup(() => {
    main.removeEventListener('scroll', markReadingSection)
    resize.disconnect()
  })
})
</script>

<template>
  <RouterLink class="back-link reading-back" :to="{ name: 'overview', params: { project }, query: catalogQuery }">
    <ArrowLeft :size="15" aria-hidden="true" /> 组件概览
  </RouterLink>
  <StatusPane v-if="error" title="无法读取组件" :message="error" error>
    <button type="button" class="button" @click="refresh">
      重试
    </button>
  </StatusPane>
  <StatusPane v-else-if="!item && loading" title="正在读取组件" busy />
  <div v-else-if="item && api" class="component-reading">
    <header class="reading-head">
      <div class="reading-title">
        <h1>{{ item.name }}</h1>
        <span class="pill" :class="{ success: item.visibility === 'public' }">{{ visibilityNames[item.visibility] }}</span>
        <RouterLink v-if="hasDiagnostics" class="pill diagnostic-link" :title="statusNames[item.extraction.status]" :to="sectionLink('diagnostics')" @click.exact="route.hash === '#diagnostics' && jumpTo('diagnostics')">
          <CircleAlert :size="13" aria-hidden="true" />
          <span v-if="item.extraction.status !== 'success'" class="diagnostic-status">{{ statusNames[item.extraction.status] }} ·</span> 查看诊断
        </RouterLink>
      </div>
      <p v-if="item.description" class="reading-description">
        {{ item.description }}
      </p>
      <div v-if="importPath" class="reading-import">
        <code ref="importText"><template v-if="importBinding"><span>import</span> {{ importBinding }} <span>from</span> <b>{{ JSON.stringify(importPath) }}</b></template><template v-else>{{ importPath }}</template></code>
        <button class="icon-button" type="button" :title="importBinding ? '复制导入语句' : '复制导入路径'" :aria-label="`${importBinding ? '复制导入语句' : '复制公开导入路径'} ${importPath}`" @click="copyText(importText?.textContent || importPath)">
          <Copy :size="16" aria-hidden="true" />
        </button>
      </div>
      <code v-else class="reading-source">{{ item.source.path }}</code>
      <div class="reading-status">
        <span v-if="api.total" class="api-coverage"><FileCheck2 :size="15" aria-hidden="true" /><strong>{{ apiCoverage(api.total, api.missing) }}</strong> 项 API 有说明</span>
        <RouterLink v-if="item.examples.length" class="reading-link" :to="{ name: 'relations', params: { project }, query: { root: `c:${item.id}`, kind: 'usage' } }" title="查看项目中的测试、演示和业务用法">
          <CodeXml :size="16" aria-hidden="true" /> 源码用例 {{ item.examples.length }} <ArrowUpRight :size="13" aria-hidden="true" />
        </RouterLink>
        <RouterLink v-if="value?.savedExamples" class="reading-link" aria-label="查看已保存示例" :to="{ name: 'assets', params: { project }, query: { component: item.id } }">
          <BookOpen :size="15" aria-hidden="true" /> 已保存示例 {{ value.savedExamples }} <ArrowUpRight :size="13" aria-hidden="true" />
        </RouterLink>
      </div>
    </header>
    <div class="reading-rail">
      <nav class="reading-outline" aria-label="本页目录">
        <strong>本页目录</strong>
        <ElDropdown class="reading-outline-menu" trigger="click" placement="bottom-start" popper-class="ci-more-menu ci-reading-menu" :show-arrow="false" :show-timeout="0" :hide-timeout="0" @command="selectSection">
          <button class="button reading-outline-trigger" type="button" aria-label="本页目录">
            <List :size="16" aria-hidden="true" /> 本页目录
            <span>{{ activeLabel }}</span><ChevronDown :size="14" aria-hidden="true" />
          </button>
          <template #dropdown>
            <ElDropdownMenu>
              <ElDropdownItem v-for="section in sections" :key="section.id" :command="section.id" :aria-current="active === section.id ? 'location' : undefined">
                {{ section.label }}<small v-if="section.count !== undefined">{{ section.count }}</small>
              </ElDropdownItem>
            </ElDropdownMenu>
          </template>
        </ElDropdown>
        <ul>
          <li v-for="section in sections" :key="section.id">
            <RouterLink :to="sectionLink(section.id)" :aria-current="active === section.id ? 'location' : undefined" @click.exact="route.hash === `#${section.id}` && jumpTo(section.id)">
              {{ section.label }}<span v-if="section.count !== undefined">{{ section.count }}</span>
            </RouterLink>
          </li>
        </ul>
      </nav>
      <RouterLink class="button reading-graph" aria-label="关系图谱" :to="{ name: 'relations', params: { project }, query: { root: `c:${item.id}` } }">
        <GitFork class="graph-icon" :size="16" aria-hidden="true" />
        <span>关系图谱 <ArrowUpRight :size="15" aria-hidden="true" /></span>
        <small>查看依赖与源码</small>
      </RouterLink>
    </div>

    <article ref="article" class="reading-content" :aria-label="`${item.name} 组件说明`">
      <div v-if="api.total" class="api-tools" role="search" aria-label="筛选当前组件的 API">
        <label class="search-box">
          <Search :size="16" aria-hidden="true" />
          <input ref="apiSearch" v-model="keyword" type="search" placeholder="搜索 API 名称或说明" aria-label="搜索 API 名称或说明" autocomplete="off" spellcheck="false">
          <small v-if="api.filtered" role="status" class="match-count">{{ api.matched }} 项</small>
        </label>
        <label v-if="api.missing || missingOnly" class="check-control">
          <input v-model="missingOnly" type="checkbox" aria-label="只看缺少说明">
          <span><span class="filter-prefix">只看</span>缺少说明</span>
          <span class="counter">{{ api.missing }}</span>
        </label>
        <button class="button layout-action" type="button" :aria-label="layoutAction" :title="layoutAction" @click="mobileTable = !mobileTable">
          <List v-if="mobileTable" :size="16" aria-hidden="true" />
          <Table2 v-else :size="16" aria-hidden="true" />
          <span>{{ mobileTable ? '列表' : '表格' }}</span>
        </button>
      </div>
      <StatusPane v-if="api.filtered && !api.matched" title="没有匹配的 API" message="可以搜索属性、事件、插槽或公开方法的名称和说明。">
        <button type="button" class="button" @click="resetSearch">
          清除筛选
        </button>
      </StatusPane>
      <section v-for="section in api.groups" :id="section.id" :key="section.id" class="reading-section" :aria-labelledby="`${section.id}-title`">
        <div class="reading-section-head">
          <h2 :id="`${section.id}-title`" tabindex="-1">
            {{ section.label }}
          </h2>
          <span>{{ section.title }}</span>
          <span v-if="section.members.length" class="counter">{{ section.members.length }}</span>
          <small v-if="mobileTable && section.members.length" class="table-hint"><MoveHorizontal :size="14" aria-hidden="true" /> 左右滑动</small>
        </div>
        <ComponentApiTable :section="section.id" :members="section.members" :missing="item.extraction.missing.includes(section.id)" :mobile-table="mobileTable" />
      </section>

      <section id="exports" class="reading-section" aria-labelledby="exports-title">
        <div class="reading-section-head">
          <h2 id="exports-title" tabindex="-1">
            文档交付
          </h2>
        </div>
        <div class="reading-section-actions">
          <label class="check-control control-wrap" :title="deliveryHint">
            <input type="checkbox" :checked="provided" :disabled="Boolean(deliveryHint)" @change="changeDelivery"> 提供给组件库文档
          </label>
          <small>{{ overview.value.value?.delivery.connected ? '在页头选择「导出」并同步到文档后生效。' : '当前服务尚未连接组件库文档，连接后可在页头导出并同步。' }}</small>
        </div>
        <div v-if="provided" class="documentation-versions">
          <template v-if="value?.selectedVersions.length">
            <span>同步时使用以下版本</span>
            <RouterLink v-for="selected in value.selectedVersions" :key="selected.id" :to="{ name: 'assets', params: { project, asset: selected.id }, query: { version: selected.version } }">
              {{ selected.name }} · v{{ selected.number }} <ArrowUpRight :size="13" aria-hidden="true" />
            </RouterLink>
          </template>
          <template v-else>
            <span>尚未为文档选择示例。同步时只提供组件说明和 API。</span>
            <RouterLink v-if="value?.savedExamples" :to="{ name: 'assets', params: { project }, query: { component: item.id } }">
              从示例库选择版本 <ArrowUpRight :size="13" aria-hidden="true" />
            </RouterLink>
          </template>
        </div>
        <p v-if="deliveryError" class="inline-error" role="alert">
          {{ deliveryError }}
        </p>
      </section>

      <section v-if="hasDiagnostics" id="diagnostics" class="reading-section" aria-labelledby="diagnostics-title">
        <div class="reading-section-head reading-section-actions">
          <h2 id="diagnostics-title" tabindex="-1">
            分析诊断
          </h2>
          <ScanActions compact />
        </div>
        <p v-if="item.extraction.missing.length" class="diagnostic-missing">
          {{ item.extraction.missing.map(field => extractionLabels[field]).join('、') }}未能完整解析。已保留可以从源码确认的信息。
        </p>
        <ul v-if="diagnostics.length" class="panel line-list">
          <li v-for="(diagnostic, index) in diagnostics" :key="index">
            <div>
              <div class="chips">
                <span class="pill" :class="diagnostic.severity">{{ diagnosticSeverityNames[diagnostic.severity] }}</span><code>{{ diagnostic.code }}</code>
              </div>
              <DiagnosticMessage :issue="diagnostic" />
              <RouterLink v-if="diagnostic.code === 'TYPE_STRUCTURE_LIMIT'" class="reading-link" :to="{ name: 'relations', params: { project }, query: { root: `c:${item.id}`, kind: 'type' } }">
                在图谱查看相关类型 <ArrowUpRight :size="13" aria-hidden="true" />
              </RouterLink>
              <Evidence v-if="diagnostic.source" :source="diagnostic.source" />
            </div>
          </li>
        </ul>
        <StatusPane v-else title="索引暂无具体错误位置" message="可在关系图谱里查看组件定义，修改后刷新索引。" />
      </section>
    </article>
  </div>
</template>

<style scoped>
.reading-back { color: var(--muted); gap: 7px; margin-bottom: 16px; }
.reading-back:hover { color: var(--accent); }
.component-reading { --outline-height: 49px; display: grid; gap: 0; align-items: start; min-width: 0; }
.reading-head { min-width: 0; overflow-wrap: anywhere; margin-bottom: 20px; }
.reading-title { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.reading-head h1 { margin-inline-end: 6px; font-size: clamp(30px, 3.3vw, 40px); font-weight: 700; letter-spacing: -.035em; }
.reading-title .pill { padding: 4px 9px; border-radius: 6px; font-size: 12px; }
.diagnostic-link { color: var(--amber); background: var(--amber-bg); }
.diagnostic-link:hover { color: var(--amber); text-decoration: underline; text-underline-offset: 3px; }
.reading-description { max-width: 56em; margin-top: 10px; color: var(--muted); font-size: 15px; line-height: 1.7; text-wrap: pretty; }
.reading-import { display: flex; align-items: center; justify-content: space-between; gap: 18px; width: fit-content; max-width: 100%; min-height: 42px; margin-top: 14px; padding: 4px 6px 4px 14px; border: 1px solid var(--line); border-radius: var(--control-radius); background: var(--canvas); }
.reading-import code { font-size: 13px; line-height: 1.65; }
.reading-import code span { color: var(--type); }
.reading-import code b { font-weight: 500; color: var(--accent-strong); }
.reading-import .icon-button { flex: none; }
.reading-import .icon-button:hover { color: var(--accent); background: var(--accent-bg); }
.reading-source { display: block; margin-top: 12px; color: var(--muted); }
.reading-status { display: flex; align-items: center; flex-wrap: wrap; gap: 9px 22px; margin-top: 14px; color: var(--muted); font-size: 13px; }
.reading-status:empty { display: none; }
.reading-status strong { font-variant-numeric: tabular-nums; color: var(--text); }
.reading-link, .api-coverage { display: inline-flex; align-items: center; gap: 5px; }
.reading-status a:hover { text-decoration: underline; text-underline-offset: 3px; }
.diagnostic-missing { margin-bottom: 12px; color: var(--muted); }
.reading-content { min-width: 0; overflow-wrap: anywhere; scroll-margin-top: max(0px, var(--outline-height) - var(--reading-inset)); }
.api-tools { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; padding-block: 12px; background: var(--surface); }
.api-tools .search-box { min-width: 0; max-width: none; min-height: 40px; padding-inline: 12px; gap: 9px; border-color: var(--line); }
.api-tools .search-box:hover { border-color: var(--line-strong); }
.api-tools .search-box:focus-within { border-color: var(--accent); }
.api-tools .check-control { color: var(--muted); font-size: 13px; cursor: pointer; white-space: nowrap; }
.api-tools .check-control:has(:checked) { color: var(--accent-strong); }
.api-tools .check-control:has(:checked) .counter { background: var(--accent-bg); color: var(--accent-strong); }
.api-tools input[type='checkbox'] { margin: 0; }
.layout-action { display: none; }
.match-count { white-space: nowrap; }
.reading-section { scroll-margin-top: calc(var(--outline-height) + var(--tools-height, 0px)); min-width: 0; }
.reading-section + .reading-section, .status-pane + .reading-section { margin-top: 30px; padding-top: 22px; border-top: 1px solid var(--line); }
.reading-section-head { display: flex; align-items: center; gap: 9px; margin-bottom: 16px; color: var(--muted); font-size: 14px; }
.reading-section-head .counter { padding: 2px 7px; font: 550 12px/1.4 var(--sans); color: var(--accent-strong); background: var(--accent-bg); border-radius: 6px; }
.table-hint { display: none; margin-inline-start: auto; align-items: center; gap: 4px; }
@container (width < 640px) {
  #props .table-hint { display: inline-flex; }
}
@container (width < 520px) {
  .table-hint { display: inline-flex; }
}
.reading-section-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.documentation-versions { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 16px; margin-top: 14px; color: var(--muted); font-size: 13px; }
.documentation-versions a:hover { text-decoration: underline; }
.reading-section-head h2 { width: fit-content; color: var(--text); font-size: 22px; font-weight: 660; }
.reading-rail { position: sticky; top: 0; z-index: 5; display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; padding-block: 6px; border-block: 1px solid var(--line); background: var(--surface); }
.reading-outline { min-width: 0; }
.reading-outline-menu { max-width: 100%; }
.reading-outline > :is(strong, ul) { display: none; }
.reading-outline-trigger { max-width: 100%; gap: 6px; padding-inline: 5px; border-color: transparent; }
.reading-outline-trigger span { min-width: 0; margin-inline-start: 3px; padding-inline-start: 8px; border-inline-start: 1px solid var(--line); color: var(--soft); font-size: 12px; overflow: hidden; text-overflow: ellipsis; }
.reading-graph { flex: none; gap: 7px; padding-inline: 10px; border-color: transparent; color: var(--accent-strong); background: var(--accent-bg); }
.reading-graph:hover { border-color: var(--accent); background: var(--accent-bg); color: var(--accent-strong); }
.reading-graph span { display: inline-flex; align-items: center; gap: 4px; }
.reading-graph small, .reading-graph span svg { display: none; }
:global(.ci-reading-menu .el-dropdown-menu__item) { min-width: 160px; justify-content: space-between; }
:global(.ci-reading-menu .el-dropdown-menu__item[aria-current='location']) { color: var(--accent-strong); background: var(--accent-bg); font-weight: 650; }
@container (height >= 280px) {
  .reading-content:has(.api-tools) { --tools-height: 64px; }
  .api-tools { position: sticky; top: var(--outline-height); z-index: 3; }
}
@container (280px <= height < 430px) {
  .reading-content:has(.api-tools) { --tools-height: 49px; }
  .api-tools { padding-block: 7px; margin-bottom: 8px; }
  .api-tools .search-box { min-height: 35px; }
  .api-tools .search-box input { min-height: 0; }
}
@container (height < 280px) {
  .component-reading { --outline-height: 0px; }
  .reading-rail { position: static; }
}
@media (max-width: 680px) {
  .layout-action { display: inline-flex; flex: none; padding-inline: 8px; }
}
@media (max-width: 540px) {
  .api-tools:has(.check-control) .layout-action span { display: none; }
  .api-tools { gap: 10px; }
  .api-tools .check-control { padding-inline: 0; }
  .filter-prefix { display: none; }
  .reading-title .pill { padding: 3px 6px; font-size: 11px; }
  .reading-title { gap: 7px; }
  .reading-description { font-size: 14px; }
  .reading-head h1 { font-size: clamp(26px, 7.5vw, 30px); }
  .reading-import { gap: 6px; padding-inline-start: 10px; }
  .reading-import code { font-size: 12px; word-break: normal; }
  .reading-status { gap: 8px 12px; font-size: 12px; }
}
@media (max-width: 380px) {
  .api-tools .counter, .diagnostic-status, .layout-action span { display: none; }
  .reading-import { gap: 2px; padding-inline: 8px 3px; }
  .reading-import code { font-size: 11px; }
  .reading-title { gap: 5px; }
  .reading-title .pill { padding-inline: 5px; }
  .reading-head h1 { margin-inline-end: 0; }
}
@media (min-width: 1040px) {
  .component-reading { --outline-height: 0px; grid-template-columns: minmax(0, 1fr) 214px; gap: 24px clamp(32px, 4vw, 56px); }
  .reading-head { grid-area: 1 / 1; margin-bottom: 0; }
  .reading-content { grid-area: 2 / 1; border-top: 1px solid var(--line); padding-top: 4px; }
  .reading-content > .reading-section:first-child { padding-top: 14px; }
  .reading-rail { grid-area: 1 / 2 / span 2; top: 28px; display: grid; justify-content: stretch; gap: 28px; padding: 0; border: 0; max-height: calc(100cqh - 12px); overflow: auto; }
  .reading-outline { grid-row: 2; }
  .reading-outline > strong { display: block; margin: 0 0 10px 15px; color: var(--text); font-size: 13px; font-weight: 650; }
  .reading-outline ul { display: grid; padding: 0; margin: 0; list-style: none; border-inline-start: 1px solid var(--line); }
  .reading-outline a { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-inline-start: -1px; padding: 8px 12px 8px 14px; border-inline-start: 2px solid transparent; border-radius: 0 7px 7px 0; color: var(--muted); font-size: 14px; outline-offset: -2px; }
  .reading-outline a:hover { color: var(--accent-strong); background: var(--canvas); }
  .reading-outline a[aria-current='location'] { border-color: var(--accent); color: var(--accent-strong); font-weight: 620; background: var(--accent-bg); }
  .reading-outline a span { color: var(--soft); font-size: 12px; font-variant-numeric: tabular-nums; }
  .reading-outline a[aria-current] span { color: inherit; }
  .reading-outline .reading-outline-menu, .reading-graph .graph-icon { display: none; }
  .reading-graph { grid-row: 1; display: grid; align-content: center; justify-content: start; min-height: 88px; gap: 5px; padding-inline: 16px; border-color: color-mix(in srgb, var(--accent) 22%, var(--surface)); border-radius: 12px; font-size: 15px; }
  .reading-graph, .reading-graph:hover { background: url('../../../styles/graph-illustration.svg') right center / auto 100% no-repeat, linear-gradient(105deg, var(--canvas), var(--accent-bg)); }
  .reading-graph small, .reading-graph span svg { display: block; }
  .reading-graph small { font-weight: 450; }
}
</style>
