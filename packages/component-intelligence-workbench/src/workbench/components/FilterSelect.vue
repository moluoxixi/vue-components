<script setup lang="ts" generic="Value extends string">
import { ElOption, ElSelect } from 'element-plus'
import 'element-plus/es/components/select/style/css'

const props = defineProps<{
  label: string
  options: readonly (readonly [Value, string])[]
  all?: string
}>()
const model = defineModel<Value>({ required: true })
</script>

<template>
  <ElSelect
    v-model="model"
    class="ci-select ci-filter-select"
    popper-class="ci-select-menu"
    placement="bottom-start"
    :aria-label="props.label"
    :placeholder="props.all ?? props.label"
    :offset="6"
    :show-arrow="false"
    fit-input-width
  >
    <ElOption v-if="props.all" :label="props.all" value="" />
    <ElOption v-for="[value, text] in props.options" :key="value" :label="text" :value="value" :title="text" />
  </ElSelect>
</template>
