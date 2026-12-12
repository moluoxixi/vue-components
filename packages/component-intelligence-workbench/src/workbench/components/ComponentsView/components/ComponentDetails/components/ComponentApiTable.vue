<script setup lang="ts">
import type { ComponentRecord } from '@moluoxixi/ai-doc-assistant'
import type { ApiSection } from '../../../../../services/api-members'
import { apiMemberLabel } from '../../../../../services/api-members'
import TypeExpression from '../../../../TypeExpression.vue'

type Member = ComponentRecord['exposed'][number] & Partial<
  Pick<ComponentRecord['props'][number], 'default' | 'required'>
  & Pick<ComponentRecord['events'][number], 'signatures'>
  & Pick<ComponentRecord['slots'][number], 'parameters' | 'dynamic'>
>
const props = defineProps<{
  section: ApiSection
  members: Member[]
  missing: boolean
  mobileTable: boolean
}>()
const typeHeading = { props: '类型', events: '参数', slots: '作用域', exposed: '类型' }
const emptyLabels = { props: '未发现可配置的属性。', events: '未发现组件发出的事件。', slots: '未发现可用插槽。', exposed: '未发现组件对外公开的方法或属性。' }

function parameterText(parameter: NonNullable<Member['parameters']>[number], index: number) {
  return `${parameter.rest ? '...' : ''}${parameter.name ?? `参数 ${index + 1}`}${parameter.optional ? '?' : ''}: ${parameter.type.shape.text}`
}
</script>

<template>
  <div v-if="props.members.length" class="panel table-scroll api-panel" role="region" tabindex="0" :aria-labelledby="`${props.section}-title`">
    <table class="api-table" :class="{ 'props-table': props.section === 'props', 'compact-list': !props.mobileTable }" :aria-labelledby="`${props.section}-title`">
      <thead>
        <tr>
          <th scope="col">
            名称
          </th><th scope="col">
            {{ typeHeading[props.section] }}
          </th><th v-if="props.section === 'props'" scope="col">
            默认值
          </th><th v-if="props.section === 'props'" scope="col">
            必填
          </th><th scope="col">
            说明
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="member in props.members" :key="member.name">
          <td>
            <code class="api-name"><template v-for="(part, index) in apiMemberLabel(member).split(/(?=[A-Z][a-z])/)" :key="index"><wbr v-if="index">{{ part }}</template></code>
          </td><td class="api-value" :data-label="typeHeading[props.section]">
            <TypeExpression :type="member.type" structure-only />
            <code v-for="(signature, index) in member.signatures?.slice(1)" :key="index" class="api-signature">[{{ signature.map(parameterText).join(', ') }}]</code>
            <code v-for="(parameter, index) in member.parameters?.slice(1)" :key="index" class="api-signature">{{ parameterText(parameter, index + 1) }}</code>
          </td>
          <td v-if="props.section === 'props'" class="api-value" data-label="默认值">
            <code :class="{ muted: member.default == null }" :title="member.default == null ? '未识别到默认值' : undefined">{{ member.default ?? '—' }}</code>
          </td>
          <td v-if="props.section === 'props'" class="api-presence">
            <span v-if="member.required" class="api-required">是</span><span v-else class="muted">否</span>
          </td>
          <td>
            <p v-if="member.description?.trim()">
              {{ member.description }}
            </p>
            <span v-else class="missing-description">暂无说明</span>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
  <p v-else class="empty-api">
    {{ props.missing ? '扫描未能解析此项，请查看分析诊断。' : emptyLabels[props.section] }}
  </p>
</template>

<style scoped>
.api-panel { border-radius: 11px; overscroll-behavior-inline: contain; }
.api-table { min-width: 520px; table-layout: fixed; overflow-wrap: anywhere; }
.api-table th:first-child { width: 25%; }
.api-table th:nth-child(2) { width: 35%; }
.api-table :is(th, td) { padding: 13px 16px; }
.api-table th { padding-block: 11px; font-size: 13px; color: var(--muted); font-weight: 600; background: var(--editor); }
.api-table td { font-size: 14px; }
.api-table td p { color: var(--muted); font-size: 14px; line-height: 1.7; white-space: pre-line; }
.props-table { min-width: 640px; }
.props-table th:first-child { width: 20%; }
.props-table th:nth-child(2) { width: 31%; }
.props-table th:nth-child(3) { width: 13%; }
.props-table th:nth-child(4) { width: 64px; }
.api-name { color: var(--accent-strong); font-weight: 600; font-size: 13px; }
.api-required { color: var(--red); font-weight: 600; }
.api-presence { font-size: 13px; }
.api-presence .muted { color: var(--soft); }
.missing-description { color: var(--soft); font-size: 13px; }
.empty-api { color: var(--muted); }
.api-signature { display: block; margin-top: 4px; font-size: 13px; }
.api-table :deep(.type-str) { font-size: 13px; line-height: 1.65; color: var(--type); }
.api-table :deep(.type-kind) { display: none; }
.api-table :deep(.type-node > summary:hover .type-str) { color: var(--accent); }
.api-table :deep(.type-expression > .type-node > summary) { display: flex; align-items: baseline; gap: 8px; list-style: none; }
.api-table :deep(.type-expression > .type-node > summary)::-webkit-details-marker { display: none; }
.api-table :deep(.type-expression > .type-node > summary)::before { content: ''; width: 5px; height: 5px; flex: none; border: solid var(--soft); border-width: 1.5px 1.5px 0 0; transform: translateY(-2px) rotate(45deg); }
.api-table :deep(.type-expression > .type-node[open] > summary)::before { transform: translateY(-3px) rotate(135deg); }
.api-table :deep(.type-expression > .type-node:not([open]) > summary > .type-str) { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; min-width: 0; }
@media (max-width: 1240px) {
  .api-table :is(th, td) { padding-inline: 10px; }
  .props-table th:first-child { width: 156px; }
  .props-table th:nth-child(4) { width: 54px; }
}
@media (max-width: 680px) {
  .api-table:not(.compact-list) :is(th, td):first-child { position: sticky; inset-inline-start: 0; z-index: 1; border-inline-end: 1px solid var(--line); }
  .api-table:not(.compact-list) td:first-child { background: var(--surface); }
  .compact-list, .compact-list tbody { display: block; min-width: 0; }
  .compact-list thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .compact-list tbody tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px 12px; padding: 16px; }
  .compact-list tbody tr + tr { border-top: 1px solid var(--line); }
  .compact-list td { padding: 0; border: 0; }
  .compact-list .api-name { font-size: 14px; }
  .compact-list td:first-child { grid-area: 1 / 1; }
  .compact-list td:last-child { grid-area: 2 / 1 / auto / -1; }
  .compact-list .api-presence { grid-area: 1 / 2; font-size: 12px; }
  .compact-list .api-presence::before { content: '必填 '; color: var(--muted); }
  .compact-list .api-value { grid-column: 1 / -1; display: grid; grid-template-columns: 46px minmax(0, 1fr); align-items: baseline; color: var(--muted); font-size: 13px; }
  .compact-list .api-value::before { content: attr(data-label); font-size: 12px; }
  .compact-list .api-signature { grid-column: 2; }
}
</style>
