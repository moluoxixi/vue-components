<script setup lang="ts">
import type { TypeShape } from '@moluoxixi/ai-doc-assistant'
import { ref } from 'vue'

const props = defineProps<{ shape: TypeShape, label?: string, open?: boolean }>()
const visited = ref(false)
const kinds: Record<TypeShape['kind'], string> = {
  object: '对象',
  union: '联合',
  intersection: '交叉',
  array: '数组',
  tuple: '元组',
  function: '函数',
  parameter: '类型参数',
  reference: '类型引用',
  literal: '字面量',
  primitive: '基础类型',
  any: 'any',
  unknown: 'unknown',
  other: '类型',
}
</script>

<template>
  <details v-if="props.shape.members?.length || props.shape.fields?.length" class="type-node" :open="props.open" @toggle="visited ||= ($event.currentTarget as HTMLDetailsElement).open">
    <summary><b v-if="props.label"><code>{{ props.label }}</code></b><span class="type-kind">{{ kinds[props.shape.kind] }}</span><code class="type-str">{{ props.shape.text }}</code></summary>
    <div v-if="props.open || visited" class="tree-children">
      <TypeTree v-for="(member, index) in props.shape.members" :key="index" :shape="member" />
      <TypeTree v-for="field in props.shape.fields" :key="field.name" :label="field.name + (field.optional ? '?' : '')" :shape="field.type" />
    </div>
  </details>
  <div v-else class="type-leaf">
    <b v-if="props.label"><code>{{ props.label }}</code></b><code class="type-str">{{ props.shape.text }}</code>
  </div>
</template>
