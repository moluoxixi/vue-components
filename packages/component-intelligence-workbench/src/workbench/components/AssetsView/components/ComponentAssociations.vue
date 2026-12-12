<script setup lang="ts">
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { EXAMPLE_COMPONENT_LIMIT } from '../../../../shared'
import { useResource } from '../../../composables/resource'
import { useWorkbench } from '../../../composables/workbench'
import { post } from '../../../services/api'
import ComponentPicker from './ComponentPicker.vue'

const props = defineProps<{ ids: string[], editable?: boolean }>()
const emit = defineEmits<{ 'update:ids': [ids: string[]] }>()
const { prefix, project, indexed, revision } = useWorkbench()
const selected = ref('')
const { value: names, error } = useResource((signal) => {
  void revision.value
  return indexed.value && props.ids.length
    ? post<Record<string, string>>(`${prefix.value}/components/names`, props.ids, signal)
    : undefined
})
const addHint = computed(() => {
  if (props.ids.length >= EXAMPLE_COMPONENT_LIMIT)
    return `最多关联 ${EXAMPLE_COMPONENT_LIMIT} 个组件，请先移除一个。`
  if (!selected.value)
    return '选择组件后可以添加。'
  return props.ids.includes(selected.value) ? '该组件已关联，请选择其他组件。' : undefined
})

function add() {
  emit('update:ids', [...props.ids, selected.value])
  selected.value = ''
}
</script>

<template>
  <p v-if="error" class="inline-error" role="alert">
    {{ error }}
  </p>
  <ul v-if="props.ids.length" class="line-list">
    <li v-for="id in props.ids" :key="id">
      <RouterLink v-if="!props.editable && names?.[id]" :to="{ name: 'components', params: { project, component: id } }">
        <code>{{ names[id] }}</code>
      </RouterLink>
      <code v-else :title="id">{{ names?.[id] ?? id }}</code>
      <button v-if="props.editable" type="button" class="subtle" :aria-label="`移除关联组件 ${names?.[id] ?? id}`" @click="emit('update:ids', props.ids.filter(key => key !== id))">
        移除
      </button>
    </li>
  </ul>
  <p v-else class="empty-line">
    尚未关联组件
  </p>
  <div v-if="props.editable && indexed" class="actions">
    <ComponentPicker v-model="selected" label="选择要添加的组件" empty-label="选择组件" />
    <span class="control-wrap" :title="addHint">
      <button type="button" class="button" :disabled="Boolean(addHint)" @click="add">添加关联</button>
    </span>
  </div>
</template>
