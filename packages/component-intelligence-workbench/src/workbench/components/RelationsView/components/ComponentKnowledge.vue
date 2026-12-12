<script setup lang="ts">
import type { ComponentKnowledge } from '@moluoxixi/ai-doc-assistant'
import type { ApiMember } from '../../../services/api-members'
import { computed, nextTick, reactive } from 'vue'
import { RouterLink } from 'vue-router'
import { useWorkbench } from '../../../composables/workbench'
import { exampleKinds, sourceLabel } from '../../../services/api'
import { apiMemberLabel, apiSections } from '../../../services/api-members'
import { groupExportPaths } from '../../../services/relation-links'
import Evidence from '../../Evidence.vue'
import TypeExpression from '../../TypeExpression.vue'

const props = defineProps<{ knowledge: ReturnType<ComponentKnowledge['getComponent']>, reveal?: string }>()
const { project } = useWorkbench()
const component = computed(() => props.knowledge.component)
const exportsByPath = computed(() => groupExportPaths(component.value.exports))
const types = computed(() => new Map(props.knowledge.types.map(type => [type.id, type])))
const expanded = reactive(new Set<string>())

async function toggle(event: Event, id: string) {
  const group = event.currentTarget
  if (!(group instanceof HTMLDetailsElement && group.open)) {
    expanded.delete(id)
    return
  }
  expanded.add(id)
  if (id === props.reveal) {
    await nextTick()
    group.scrollIntoView({ block: 'start' })
  }
}
function references(member: ApiMember) {
  const parameters = 'signatures' in member ? member.signatures.flat() : 'parameters' in member ? member.parameters : []
  const all = [member.type, ...parameters.map(parameter => parameter.type)].flatMap(type => type.references)
  return [...new Map(all.map(reference => [reference.id ?? `${reference.kind}:${reference.name}`, reference])).values()]
}
function typeLink(type: string) {
  return { name: 'types', params: { project: project.value, type }, query: { component: component.value.id } }
}
</script>

<template>
  <p v-if="component.description" class="component-description">
    {{ component.description }}
  </p>
  <Evidence :source="component.source" label="定义位置" />
  <section class="knowledge-tree" aria-label="组件 API 和类型">
    <details v-for="section in apiSections" :key="section.id" class="knowledge-group" @toggle="toggle($event, section.id)">
      <summary><strong>{{ section.label }}</strong><small>{{ component[section.id].length }}</small></summary>
      <div v-if="expanded.has(section.id)" class="knowledge-branch">
        <p v-if="!component[section.id].length" class="muted">
          {{ component.extraction.missing.includes(section.id) ? '此项暂未解析。' : '这个组件没有声明此项。' }}
        </p>
        <details v-for="member in component[section.id]" :key="member.name" class="knowledge-member" @toggle="toggle($event, `${section.id}:${member.name}`)">
          <summary>
            <span class="member-title"><code>{{ apiMemberLabel(member) }}</code><small v-if="'required' in member && member.required">必填</small></span>
            <span v-if="member.description" class="member-description">{{ member.description }}</span>
          </summary>
          <div v-if="expanded.has(`${section.id}:${member.name}`)" class="knowledge-branch member-branch">
            <p v-if="!member.description" class="muted">
              源码暂无说明。
            </p>
            <TypeExpression :type="member.type" structure-only />
            <p v-if="'default' in member && member.default != null" class="muted">
              默认值 <code>{{ member.default }}</code>
            </p>
            <dl v-if="references(member).length" class="knowledge-types" aria-label="此成员引用的类型">
              <div v-for="reference in references(member)" :key="reference.id ?? `${reference.kind}:${reference.name}`">
                <dt>
                  <RouterLink v-if="reference.id" :to="typeLink(reference.id)">
                    <code>{{ reference.name }}</code>
                  </RouterLink>
                  <code v-else>{{ reference.name }}</code>
                </dt>
                <dd>{{ reference.id ? types.get(reference.id)?.description || '源码暂无类型说明。' : reference.kind === 'external' ? '外部类型' : '类型定义暂未解析。' }}</dd>
              </div>
            </dl>
            <Evidence v-for="source in member.source" :key="`${source.path}:${source.start.offset}`" :source="source" />
          </div>
        </details>
      </div>
    </details>
    <details class="knowledge-group" :open="props.reveal === 'type'" @toggle="toggle($event, 'type')">
      <summary><strong>相关类型</strong><small>{{ props.knowledge.types.length }}</small></summary>
      <dl v-if="expanded.has('type') && props.knowledge.types.length" class="knowledge-branch knowledge-types">
        <div v-for="type in props.knowledge.types" :key="type.id">
          <dt>
            <RouterLink :to="typeLink(type.id)">
              <code>{{ type.name }}</code>
            </RouterLink>
          </dt>
          <dd>{{ type.description || '源码暂无类型说明。' }}</dd>
        </div>
      </dl>
      <p v-else-if="expanded.has('type')" class="knowledge-branch muted">
        暂无项目内类型定义。
      </p>
    </details>
  </section>
  <div class="knowledge-sources">
    <details v-for="group in exportsByPath" :key="group.id" :open="props.reveal === group.id" @toggle="toggle($event, group.id)">
      <summary>{{ group.label }} <small>{{ group.paths.length }}</small></summary>
      <ul v-if="expanded.has(group.id) && group.paths.length" class="line-list knowledge-branch">
        <li v-for="[path, entries] in group.paths" :key="path">
          <div class="export-path">
            <code>{{ path }}</code>
            <details v-for="entry in entries" :key="entry.id" @toggle="toggle($event, entry.id)">
              <summary>{{ entry.name === 'default' ? '默认导出' : entry.name }} <span v-if="entry.conditions.length" class="muted">· {{ entry.conditions.join(' / ') }}</span></summary>
              <template v-if="expanded.has(entry.id)">
                <Evidence v-for="source in entry.evidence" :key="`${source.path}:${source.start.offset}:${source.end.offset}`" :source="source" />
              </template>
            </details>
          </div>
        </li>
      </ul>
      <p v-else-if="expanded.has(group.id)" class="knowledge-branch muted">
        暂无已确认的{{ group.label }}。
      </p>
    </details>
    <details :open="props.reveal === 'usage'" @toggle="toggle($event, 'usage')">
      <summary>源码用例 <small>{{ component.examples.length }}</small></summary>
      <ul v-if="expanded.has('usage') && component.examples.length" class="line-list knowledge-branch">
        <li v-for="example in component.examples" :key="example.id">
          <RouterLink :to="{ name: 'examples', params: { project, component: component.id, example: example.id } }">
            {{ sourceLabel(example.source) }}
          </RouterLink>
          <span class="pill">{{ exampleKinds[example.kind] }}</span>
        </li>
      </ul>
      <p v-else-if="expanded.has('usage')" class="knowledge-branch muted">
        暂无已确认的源码用例。
      </p>
    </details>
  </div>
</template>

<style scoped>
.component-description { color: var(--muted); line-height: 1.6; }
.knowledge-tree { margin-top: 14px; border-top: 1px solid var(--line); }
.knowledge-group { border-bottom: 1px solid var(--line); }
.knowledge-group > summary, .knowledge-sources summary { padding: 9px 0; color: var(--text); }
.knowledge-group > summary:hover, .knowledge-member > summary:hover { color: var(--accent-strong); }
.knowledge-group summary > small, .knowledge-sources summary > small { margin-inline-start: 7px; font-family: var(--mono); }
.knowledge-branch { margin: 2px 0 10px 5px; padding-inline-start: 12px; border-inline-start: 1px solid var(--line); min-width: 0; }
.knowledge-member { padding: 6px 0; border-top: 1px solid var(--line); }
.knowledge-member:first-child { border-top: 0; }
.member-title { display: inline; color: var(--accent-strong); font-weight: 650; }
.member-title small { margin-inline-start: 7px; }
.member-description { display: block; margin-top: 3px; color: var(--muted); font-size: 12px; white-space: pre-line; }
.member-branch { margin: 7px 0 1px; }
.member-branch > * + * { margin-top: 6px; }
.knowledge-types { overflow-wrap: anywhere; }
.knowledge-types dt { font-weight: 650; }
.knowledge-types dd { margin: 2px 0 0; color: var(--muted); font-size: 12px; white-space: pre-line; }
.knowledge-types > div + div { margin-top: 8px; }
.knowledge-sources { margin-top: 10px; }
.export-path { overflow-wrap: anywhere; }
.export-path > code { color: var(--accent-strong); font-weight: 650; }
.knowledge-sources .line-list li { padding-inline: 0; align-items: start; font-size: 12px; }
</style>
