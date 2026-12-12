<script setup lang="ts">
import type { RequestSelectV2Emits, RequestSelectV2Expose, RequestSelectV2ModelValue, RequestSelectV2Props } from '../types'
import { ElSelectV2 } from 'element-plus'
import { useAttrs } from 'vue'
import { useRequestOptionsComponent } from '#components/request/composables'

/** 基于 ElSelectV2 的远程下拉选择器，支持虚拟列表、加载状态和错误反馈。 */
defineOptions({
  name: 'RequestSelectV2',
})

const props = withDefaults(defineProps<RequestSelectV2Props>(), {
  params: () => ({}),
  enabled: true,
})
const emit = defineEmits<RequestSelectV2Emits>()
/** 当前选中的值，多选时为选中值列表。 */
const modelValue = defineModel<RequestSelectV2ModelValue>()
const attrs = useAttrs()

const { loading, options, refetch } = useRequestOptionsComponent(props, emit, 'RequestSelectV2')

defineExpose<RequestSelectV2Expose>({
  refetch,
})
</script>

<template>
  <ElSelectV2
    v-bind="attrs"
    v-model="modelValue"
    :options="options"
    :loading="loading"
  />
</template>
