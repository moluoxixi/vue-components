<script setup lang="ts">
import type { ComponentRecord } from '@moluoxixi/ai-doc-assistant'
import StatusPane from '../../../../StatusPane.vue'
import TypeExpression from '../../../../TypeExpression.vue'

type Member = ComponentRecord['exposed'][number] & Partial<
  Pick<ComponentRecord['props'][number], 'default' | 'required'>
  & Pick<ComponentRecord['events'][number], 'signatures'>
  & Pick<ComponentRecord['slots'][number], 'parameters'>
>
const props = defineProps<{
  section: 'props' | 'events' | 'slots' | 'exposed'
  members: Member[]
  missing: boolean
}>()
const typeHeading = { props: '类型', events: '参数', slots: '作用域', exposed: '类型' }

function parameterText(parameter: NonNullable<Member['parameters']>[number], index: number) {
  return `${parameter.rest ? '...' : ''}${parameter.name ?? `参数 ${index + 1}`}${parameter.optional ? '?' : ''}: ${parameter.type.shape.text}`
}
</script>

<template>
  <div v-if="props.members.length" class="panel table-scroll api-panel" role="region" tabindex="0" :aria-labelledby="`${props.section}-title`">
    <table class="api-table" :class="{ 'props-table': props.section === 'props' }" :aria-labelledby="`${props.section}-title`">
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
            <code class="api-name">{{ member.name }}</code>
          </td><td>
            <TypeExpression :type="member.type" structure-only />
            <code v-for="(signature, index) in member.signatures?.slice(1)" :key="index" class="api-signature">[{{ signature.map(parameterText).join(', ') }}]</code>
            <code v-for="(parameter, index) in member.parameters?.slice(1)" :key="index" class="api-signature">{{ parameterText(parameter, index + 1) }}</code>
          </td>
          <td v-if="props.section === 'props'">
            <code :class="{ muted: member.default == null }">{{ member.default ?? '—' }}</code>
          </td>
          <td v-if="props.section === 'props'">
            <span v-if="member.required" class="api-required">是</span><span v-else class="muted">—</span>
          </td>
          <td>
            <p>
              {{ member.description || '—' }}
            </p>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
  <StatusPane v-else :title="props.missing ? '此项暂未解析' : '暂无相关 API'" />
</template>

<style scoped>
.api-panel { border-radius: 7px; overscroll-behavior-inline: contain; }
.api-table { min-width: 520px; table-layout: fixed; overflow-wrap: anywhere; }
.api-table th:first-child { width: 20%; }
.api-table th:nth-child(2) { width: 35%; }
.api-table :is(th, td) { padding: 11px 14px; }
.api-table th { font-size: 13px; color: var(--text); }
.api-table td { font-size: 14px; }
.api-table td p { font-size: 13px; line-height: 1.65; }
.props-table { min-width: 640px; }
.props-table th:nth-child(2) { width: 32%; }
.props-table th:nth-child(3) { width: 13%; }
.props-table th:nth-child(4) { width: 62px; }
.api-name { color: var(--accent-strong); font-weight: 600; }
.api-required { color: var(--accent-strong); font-weight: 650; }
.api-signature { display: block; margin-top: 4px; font-size: 13px; }
.api-table :deep(.type-str) { font-size: 13px; }
.api-table :deep(.type-kind) { display: none; }
.api-table :deep(.type-node > summary:hover .type-str) { color: var(--accent); }
.api-table :deep(.type-expression > .type-node:not([open]) > summary) { display: flex; align-items: baseline; gap: 4px; }
.api-table :deep(.type-expression > .type-node:not([open]) > summary)::before { content: '▸'; flex: none; }
.api-table :deep(.type-expression > .type-node:not([open]) > summary > .type-str) { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; min-width: 0; }
@media (max-width: 680px) {
  .api-table :is(th, td) { padding-inline: 10px; }
  .api-table th:first-child { width: 112px; }
  .api-table :is(th, td):first-child { position: sticky; inset-inline-start: 0; z-index: 1; border-inline-end: 1px solid var(--line); }
  .api-table td:first-child { background: var(--surface); }
}
</style>
