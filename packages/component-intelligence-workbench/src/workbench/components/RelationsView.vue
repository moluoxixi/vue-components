<script setup lang="ts">
import type { ComponentKnowledge } from '@moluoxixi/ai-doc-assistant'
import type { GraphData } from '../../shared'
import { ArrowLeft, ArrowRight, GitFork } from '@lucide/vue'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { useFilters, useResource } from '../composables/resource'
import { useWorkbench } from '../composables/workbench'
import { params } from '../services/api'
import { componentRelationKinds, groupRelations, isDirected, relationLabels } from '../services/relation-links'
import Evidence from './Evidence.vue'
import FilterSelect from './FilterSelect.vue'
import ComponentGraph from './RelationsView/components/ComponentGraph.vue'
import ComponentKnowledgeDetails from './RelationsView/components/ComponentKnowledge.vue'
import StatusPane from './StatusPane.vue'

const { query, project, revision } = useWorkbench()
const filters = useFilters()
const root = computed(() => filters.value('root'))
const kindOptions = componentRelationKinds.map(kind => [kind, relationLabels[kind]] as const)
const kind = computed(() => componentRelationKinds.find(kind => kind === filters.value('kind')) ?? '')
const reveal = computed(() => ['type', 'usage', 'exports'].find(kind => kind === filters.value('kind')))
const selected = ref('')
const inspector = useTemplateRef<HTMLElement>('inspector')
const graph = useResource((signal) => {
  void revision.value
  return query<GraphData>(`graph?${params({ root: root.value, scope: 'components', kind: kind.value, depth: filters.value('depth', '1') })}`, signal)
})
const data = computed(() => {
  const result = graph.value.value
  return result?.nodes[0]?.id === root.value ? result : undefined
})
const center = computed(() => data.value?.nodes[0])
const nodes = computed(() => new Map(data.value?.nodes.map(node => [node.id, node])))
const active = computed(() => nodes.value.get(selected.value) ?? center.value)
const links = computed(() => groupRelations(data.value?.edges ?? []))
const activeLinks = computed(() => links.value.filter(link => link.from === active.value?.id || link.to === active.value?.id))
const componentId = computed(() => active.value?.id.slice(2))
const details = useResource((signal) => {
  void revision.value
  return componentId.value ? query<ReturnType<ComponentKnowledge['getComponent']>>(`component/${encodeURIComponent(componentId.value)}`, signal) : undefined
})
const knowledge = computed(() => details.value.value?.component.id === componentId.value ? details.value.value : undefined)
watch(root, () => selected.value = '')

async function select(id: string) {
  selected.value = id
  if (matchMedia('(max-width: 980px)').matches) {
    await nextTick()
    inspector.value?.scrollIntoView({ block: 'start' })
    inspector.value?.focus({ preventScroll: true })
  }
}
</script>

<template>
  <header class="page-head">
    <div>
      <div class="eyebrow">
        <GitFork :size="16" aria-hidden="true" /> 关系图谱
      </div>
      <h1>{{ center?.label ?? '组件关系' }}</h1>
      <p>查看组件之间的关联。选中组件可查看 Props、Events、Slots 和类型。</p>
    </div>
    <RouterLink v-if="center?.link" class="button" :to="`/p/${project}${center.link}`">
      <ArrowLeft :size="15" aria-hidden="true" /> 返回 {{ center.label }}
    </RouterLink>
  </header>
  <div class="actions relations-toolbar">
    <FilterSelect label="关系类型" all="所有关系" :model-value="kind" :options="kindOptions" @update:model-value="filters.set('kind', $event)" />
    <FilterSelect label="查看范围" :model-value="filters.value('depth', '1')" :options="[['1', '直接关系'], ['2', '两层关系']]" @update:model-value="filters.set('depth', $event)" />
  </div>
  <StatusPane v-if="graph.error.value" title="无法读取关系图谱" :message="graph.error.value" error />
  <StatusPane v-else-if="graph.loading.value && !data" title="正在读取组件关系" busy />
  <StatusPane v-else-if="!data || !active" title="索引中没有找到这个组件">
    <RouterLink class="button" :to="{ name: 'overview', params: { project } }">
      返回组件目录
    </RouterLink>
  </StatusPane>
  <div v-else class="graph-grid" :aria-busy="graph.loading.value">
    <div class="relations-main">
      <ComponentGraph :nodes="data.nodes" :links="links" :selected="active.id" @select="select" />
      <details class="panel relation-list">
        <summary class="relation-list-head">
          <strong>{{ active.label }} 的关联依据</strong>
          <small>{{ activeLinks.length ? `${activeLinks.length} 组关联` : '当前无可确认关联' }}</small>
        </summary>
        <p v-if="data.omitted" class="relation-note muted">
          还有 {{ data.omitted }} 个外围组件。可筛选关系或更换中心组件。
        </p>
        <p v-if="!activeLinks.length" class="relation-note muted">
          当前范围没有可确认的组件关联。仍可查看这个组件的 API 和类型。
        </p>
        <details v-for="link in activeLinks" :key="link.id" class="relation-pair">
          <summary>
            <span class="relation-pair-names"><code>{{ nodes.get(link.from)?.label }}</code><ArrowRight v-if="isDirected(link)" :size="15" aria-label="指向" /><span v-else aria-hidden="true">＋</span><code>{{ nodes.get(link.to)?.label }}</code></span>
            <span class="relation-pair-kinds"><span v-for="edge in link.edges" :key="edge.kind" class="pill">{{ relationLabels[edge.kind] }}</span></span>
          </summary>
          <div class="relation-evidence">
            <div class="actions">
              <button v-for="id in new Set([link.from, link.to])" :key="id" type="button" class="button" aria-controls="relation-knowledge" @click="select(id)">
                查看 {{ nodes.get(id)?.label }} 的 API
              </button>
            </div>
            <div v-for="edge in link.edges" :key="edge.kind" class="definition-row">
              <strong>{{ relationLabels[edge.kind] }}</strong>
              <Evidence :source="edge.source" />
              <details v-if="edge.otherEvidence?.length">
                <summary>另有 {{ edge.otherEvidence.length }} 处源码证据</summary>
                <Evidence v-for="source in edge.otherEvidence" :key="`${source.path}:${source.start.offset}`" :source="source" />
              </details>
            </div>
          </div>
        </details>
      </details>
    </div>
    <aside id="relation-knowledge" ref="inspector" class="panel section graph-inspector" tabindex="-1" aria-label="所选组件详情">
      <header class="knowledge-heading">
        <h2>{{ active.label }}</h2>
        <div class="actions">
          <RouterLink v-if="active.link" class="subtle" :to="`/p/${project}${active.link}`">
            打开组件文档
          </RouterLink>
          <button v-if="active.id !== center?.id" type="button" class="subtle" @click="filters.set('root', active.id)">
            以此为中心
          </button>
        </div>
      </header>
      <StatusPane v-if="details.error.value" title="无法读取组件 API" :message="details.error.value" error />
      <ComponentKnowledgeDetails v-else-if="knowledge" :key="knowledge.component.id" :knowledge="knowledge" :reveal="active.id === root ? reveal : undefined" />
      <StatusPane v-else title="正在读取组件 API" busy />
    </aside>
  </div>
</template>

<style scoped>
.relations-toolbar { margin-bottom: 16px; }
.relations-toolbar .ci-filter-select { --filter-width: 126px; }
.graph-grid { display: grid; grid-template-columns: minmax(0, 1.65fr) minmax(340px, 1fr); gap: 16px; align-items: start; }
.relations-main { display: grid; gap: 14px; min-width: 0; }
.graph-inspector { min-width: 0; }
.knowledge-heading { display: grid; gap: 5px; }
.knowledge-heading h2 { font-size: 21px; }
.knowledge-heading .actions > * { font-size: 12px; }
.relation-list { overflow: hidden; }
.relation-list-head { padding: 13px 15px; overflow-wrap: anywhere; }
.relation-list-head small { margin-inline-start: 8px; }
.relation-list-head:hover { background: var(--canvas); }
.relation-pair { border-top: 1px solid var(--line); }
.relation-pair > summary { padding: 10px 15px; }
.relation-pair > summary:hover { background: var(--canvas); }
.relation-pair-names { display: inline-flex; max-width: calc(100% - 21px); align-items: baseline; flex-wrap: wrap; gap: 5px 8px; vertical-align: top; }
.relation-pair-names svg { align-self: center; color: var(--accent); }
.relation-pair-names code { overflow-wrap: anywhere; font-weight: 630; }
.relation-pair-kinds { display: flex; flex-wrap: wrap; gap: 4px; margin: 4px 0 0 16px; }
.relation-evidence { padding: 0 15px 12px 31px; }
.relation-evidence strong { font-size: 12px; }
.relation-evidence .button { white-space: normal; text-align: left; overflow-wrap: anywhere; }
.relation-note { padding: 0 15px 13px; font-size: 13px; }
@media (max-width: 980px) {
  .graph-grid { grid-template-columns: minmax(0, 1fr); }
}
</style>
