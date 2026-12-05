<script setup lang="ts">
import type { TypeUse } from '@moluoxixi/ai-doc-assistant'
import { computed } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { useWorkbench } from '../composables/workbench'
import TypeTree from './TypeExpression/components/TypeTree.vue'

const props = defineProps<{ type: TypeUse, open?: boolean, structureOnly?: boolean }>()
const { project } = useWorkbench()
const route = useRoute()
const origin = computed(() => route.params.component ?? route.query.component)
const optionalInline = computed(() => {
  const { kind, members, text } = props.type.shape
  return props.structureOnly && kind === 'union' && text.length <= 52
    && members?.length === 2 && members.some(member => member.text === 'undefined')
    && members.every(member => ['primitive', 'literal', 'reference', 'array'].includes(member.kind))
})
</script>

<template>
  <div class="type-expression">
    <code v-if="optionalInline" class="type-str">{{ props.type.shape.text }}</code>
    <TypeTree v-else :shape="props.type.shape" :open="props.open" />
    <div v-if="!props.structureOnly && props.type.references.length" class="chips">
      <template v-for="ref in props.type.references" :key="ref.id ?? ref.name">
        <RouterLink v-if="ref.id" class="chip type-chip" :to="{ name: 'types', params: { project, type: ref.id }, query: { component: origin } }" :title="ref.source?.path">
          {{ ref.name }}
        </RouterLink>
        <span v-else class="chip" :title="ref.kind === 'external' ? '外部类型' : '未解析类型'">{{ ref.name }} · {{ ref.kind === 'external' ? '外部' : '未解析' }}</span>
      </template>
    </div>
    <details v-if="!props.structureOnly && props.type.raw && props.type.raw !== props.type.shape.text" class="raw-type">
      <summary>原始类型</summary><code>{{ props.type.raw }}</code>
    </details>
  </div>
</template>
