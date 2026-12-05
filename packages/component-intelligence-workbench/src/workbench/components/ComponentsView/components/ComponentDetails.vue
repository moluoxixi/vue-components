<script setup lang="ts">
import type { ComponentKnowledge } from '@moluoxixi/ai-doc-assistant'
import type { AssistantContext } from '../../../../shared'
import { ChevronDown, ChevronLeft, ChevronRight, Copy, GitFork, List } from '@lucide/vue'
import { ElDropdown, ElDropdownItem, ElDropdownMenu } from 'element-plus'
import documentationDescriptions from 'virtual:component-documentation'
import { computed, onMounted, onUnmounted, ref, watch, watchEffect } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useResource } from '../../../composables/resource'
import { useWorkbench } from '../../../composables/workbench'
import { copyText, diagnosticHint, diagnosticSeverityNames, errorMessage, preferredImportPath, statusNames, visibilityNames } from '../../../services/api'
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
  return query<ReturnType<ComponentKnowledge['getComponent']>>(`component/${encodeURIComponent(props.component)}`, signal)
})
const item = computed(() => value.value?.component)
const canProvide = computed(() => item.value?.visibility === 'public' && Boolean(item.value.packageName))
const provided = computed(() => Boolean(item.value && canProvide.value && !overview.value.value?.delivery.excludedComponents.includes(item.value.id)))
const deliveryPending = ref(false)
const deliveryError = ref('')
const deliveryHint = computed(() => deliveryPending.value ? '正在保存文档展示设置。' : !canProvide.value ? '索引确认组件有公开导出入口后可以提供给文档。' : undefined)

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
const importStatement = computed(() => {
  const component = item.value
  const path = importPath.value
  if (!component || !path || !/^[A-Z_$][\w$]*$/.test(component.name))
    return undefined
  const entries = component.exports.filter(entry => entry.importPath === path)
  if (entries.some(entry => entry.name === component.name))
    return `import { ${component.name} } from ${JSON.stringify(path)}`
  if (entries.some(entry => entry.name === 'default'))
    return `import ${component.name} from ${JSON.stringify(path)}`
  return undefined
})
const description = computed(() => (item.value?.visibility === 'public' && importPath.value && documentationDescriptions.get(importPath.value)) || item.value?.description)
const apiSections = [
  { id: 'props', label: 'Props' },
  { id: 'events', label: 'Events' },
  { id: 'slots', label: 'Slots' },
  { id: 'exposed', label: 'Expose' },
] as const
const extractionLabels = { description: '组件描述', props: 'Props', events: 'Events', slots: 'Slots', exposed: 'Expose', exports: '导出', examples: '项目用法', sources: '源码位置', types: '类型定义' }
const diagnostics = computed(() => value.value?.diagnostics ?? [])
const hasDiagnostics = computed(() => diagnostics.value.length > 0 || (item.value && item.value.extraction.status !== 'success'))
const sections = computed(() => [
  ...apiSections.map(section => ({ id: section.id, label: section.label, count: item.value?.[section.id].length })),
  { id: 'exports', label: '文档交付' },
  ...hasDiagnostics.value ? [{ id: 'diagnostics', label: '分析诊断', count: diagnostics.value.length || undefined }] : [],
])
const active = ref('props')
const activeLabel = computed(() => sections.value.find(section => section.id === active.value)?.label)
const sectionAnchor = computed(() => route.hash.slice(1) || route.query.tab)
const catalogQuery = computed(() => ({ ...route.query, tab: undefined }))
const inContext = computed<AssistantContext>(() => ({
  label: item.value?.name,
  component: item.value?.id ?? props.component,
  section: apiSections.find(section => section.id === active.value)?.id,
}))
watchEffect(() => {
  context.value = inContext.value
})

function markReadingSection() {
  const first = document.getElementById('props')
  if (!first)
    return
  const padding = Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0
  const margin = Number.parseFloat(getComputedStyle(first).scrollMarginTop) || 0
  const readingTop = padding + margin + 6
  if (active.value === sectionAnchor.value) {
    const selected = document.getElementById(active.value)?.getBoundingClientRect()
    if (selected && selected.top > readingTop && selected.top < window.innerHeight)
      return
  }
  let current = 'props'
  for (const section of sections.value) {
    const marker = document.getElementById(section.id)
    if (marker && marker.getBoundingClientRect().top <= readingTop)
      current = section.id
  }
  active.value = current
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

watch([() => item.value?.id, sectionAnchor], ([id, anchor]) => {
  if (!id || route.name !== 'components')
    return
  if (typeof anchor === 'string' && sections.value.some(section => section.id === anchor))
    jumpTo(anchor)
  else
    markReadingSection()
}, { flush: 'post' })
onMounted(() => {
  window.addEventListener('scroll', markReadingSection, { passive: true })
  window.addEventListener('resize', markReadingSection)
})
onUnmounted(() => {
  window.removeEventListener('scroll', markReadingSection)
  window.removeEventListener('resize', markReadingSection)
})
</script>

<template>
  <RouterLink class="back-link reading-back" :to="{ name: 'overview', params: { project }, query: catalogQuery }">
    <ChevronLeft :size="15" aria-hidden="true" /> 组件概览
  </RouterLink>
  <StatusPane v-if="error" title="无法读取组件" :message="error" error>
    <button type="button" class="button" @click="refresh">
      重试
    </button>
  </StatusPane>
  <StatusPane v-else-if="!item && loading" title="正在读取组件" busy />
  <div v-else-if="item" class="component-reading">
    <header class="reading-head">
      <h1>{{ item.name }}</h1>
      <p v-if="description" class="reading-description">
        {{ description }}
      </p>
      <div v-if="importPath" class="reading-import">
        <code>{{ importStatement || importPath }}</code>
        <button class="icon-button" type="button" :title="importStatement ? '复制导入语句' : '复制导入路径'" :aria-label="`${importStatement ? '复制导入语句' : '复制公开导入路径'} ${importPath}`" @click="copyText(importStatement || importPath)">
          <Copy :size="16" aria-hidden="true" />
        </button>
      </div>
      <div class="reading-status">
        <span>{{ visibilityNames[item.visibility] }}</span>
        <RouterLink v-if="hasDiagnostics" class="diagnostic-link" :to="sectionLink('diagnostics')" @click.exact="route.hash === '#diagnostics' && jumpTo('diagnostics')">
          {{ item.extraction.status === 'success' ? '查看诊断' : `${statusNames[item.extraction.status]} · 查看诊断` }}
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
      <RouterLink class="button reading-graph" :to="{ name: 'relations', params: { project }, query: { root: `c:${item.id}` } }">
        <GitFork :size="15" aria-hidden="true" /> 关系图谱 <ChevronRight class="graph-chevron" :size="14" aria-hidden="true" />
      </RouterLink>
    </div>

    <article class="reading-content" :aria-label="`${item.name} 组件说明`">
      <section v-for="section in apiSections" :id="section.id" :key="section.id" class="reading-section" :aria-labelledby="`${section.id}-title`">
        <div class="reading-section-head">
          <h2 :id="`${section.id}-title`" tabindex="-1">
            {{ section.label }}
          </h2>
        </div>
        <ComponentApiTable :section="section.id" :members="item[section.id]" :missing="item.extraction.missing.includes(section.id)" />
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
          <small>在页头的「导出」中同步后生效。</small>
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
          本次索引尚未提取 {{ item.extraction.missing.map(field => extractionLabels[field]).join('、') }}。
        </p>
        <ul v-if="diagnostics.length" class="panel line-list">
          <li v-for="(diagnostic, index) in diagnostics" :key="index">
            <div>
              <div class="chips">
                <span class="pill" :class="diagnostic.severity">{{ diagnosticSeverityNames[diagnostic.severity] }}</span><code>{{ diagnostic.code }}</code>
              </div>
              <p>{{ diagnostic.message }}</p>
              <p class="muted">
                {{ diagnosticHint(diagnostic.code) }}
              </p>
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
.reading-back { color: var(--muted); margin-bottom: 18px; }
.component-reading { display: grid; gap: 22px; align-items: start; min-width: 0; }
.reading-head { min-width: 0; }
.reading-head h1 { font-size: clamp(32px, 4vw, 46px); font-weight: 730; }
.reading-description { max-width: 68ch; margin-top: 12px; color: var(--muted); font-size: 16px; line-height: 1.75; }
.reading-import { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: fit-content; max-width: 100%; min-height: 44px; margin-top: 19px; padding: 4px 6px 4px 13px; border: 1px solid var(--line); border-radius: 7px; background: var(--editor); }
.reading-import code { color: var(--accent-strong); font-size: 13px; overflow-wrap: anywhere; }
.reading-import .icon-button { flex: none; }
.reading-status { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin-top: 14px; color: var(--muted); font-size: 12px; }
.diagnostic-link { padding-inline-start: 10px; border-inline-start: 1px solid var(--line); color: var(--amber); }
.diagnostic-link:hover { color: var(--amber); text-decoration: underline; }
.diagnostic-missing { margin-bottom: 12px; color: var(--muted); }
.reading-content { min-width: 0; overflow-wrap: anywhere; }
.reading-section { scroll-margin-top: 50px; min-width: 0; }
.reading-section + .reading-section { margin-top: 39px; padding-top: 26px; border-top: 1px solid var(--line); }
.reading-section-head { margin-bottom: 18px; }
.reading-section-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.reading-section-head h2 { width: fit-content; font-size: 24px; }
.reading-rail { position: sticky; top: calc(var(--doc-header-height) + 1px); z-index: 5; display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; padding-block: 6px; border-block: 1px solid var(--line); background: var(--surface); }
.reading-outline { min-width: 0; }
.reading-outline > :is(strong, ul) { display: none; }
.reading-outline-trigger { gap: 6px; padding-inline: 5px; border-color: transparent; }
.reading-outline-trigger span { min-width: 0; margin-inline-start: 3px; padding-inline-start: 8px; border-inline-start: 1px solid var(--line); color: var(--soft); font-size: 12px; }
.reading-graph { flex: none; gap: 7px; padding-inline: 10px; border-color: var(--line); color: var(--accent-strong); }
.reading-graph:hover { border-color: var(--line-strong); background: var(--accent-bg); color: var(--accent-strong); }
.graph-chevron { display: none; }
:global(.ci-reading-menu .el-dropdown-menu__item) { min-width: 160px; justify-content: space-between; }
:global(.ci-reading-menu .el-dropdown-menu__item[aria-current='location']) { color: var(--accent-strong); background: var(--accent-bg); font-weight: 650; }
@media (min-width: 1040px) {
  .component-reading { grid-template-columns: minmax(0, 1fr) 168px; gap: 30px clamp(32px, 4vw, 56px); }
  .reading-head { grid-area: 1 / 1; }
  .reading-content { grid-area: 2 / 1; padding-top: 22px; border-top: 1px solid var(--line); }
  .reading-rail { grid-area: 1 / 2 / span 2; top: calc(var(--doc-header-height) + 24px); display: grid; justify-content: stretch; gap: 20px; padding: 0; border: 0; }
  .reading-outline { grid-row: 2; }
  .reading-outline > strong { display: block; margin: 0 0 8px 13px; font-size: 13px; font-weight: 650; }
  .reading-outline ul { display: grid; padding: 0; margin: 0; list-style: none; border-inline-start: 1px solid var(--line); }
  .reading-outline a { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-inline-start: -1px; padding: 6px 8px 6px 12px; border-inline-start: 2px solid transparent; color: var(--muted); font-size: 13px; outline-offset: -2px; }
  .reading-outline a:hover { color: var(--accent-strong); }
  .reading-outline a[aria-current='location'] { border-color: var(--accent); color: var(--accent-strong); font-weight: 650; background: var(--accent-bg); }
  .reading-outline a span { color: var(--soft); font: 11px var(--mono); }
  .reading-outline .reading-outline-menu { display: none; }
  .reading-graph { grid-row: 1; justify-content: flex-start; min-height: 40px; padding-inline: 12px; }
  .graph-chevron { display: block; margin-inline-start: auto; }
  .reading-section { scroll-margin-top: 0; }
}
</style>
