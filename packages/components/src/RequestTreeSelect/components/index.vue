<script setup lang="ts">
import type { RequestTreeSelectEmits, RequestTreeSelectExpose, RequestTreeSelectModelValue, RequestTreeSelectProps } from '../types'
import { ElTreeSelect } from 'element-plus'
import { useAttrs } from 'vue'
import { useRequestOptionsComponent } from '#components/request/composables'

/** 基于 ElTreeSelect 的远程树形选择器，自动加载树节点并反馈请求状态。 */
defineOptions({
  name: 'RequestTreeSelect',
})

const props = withDefaults(defineProps<RequestTreeSelectProps>(), {
  params: () => ({}),
  enabled: true,
})
const emit = defineEmits<RequestTreeSelectEmits>()
/** 当前选中的树节点值，勾选或切换节点时更新。 */
const modelValue = defineModel<RequestTreeSelectModelValue>()
const attrs = useAttrs()

const { loading, options, refetch } = useRequestOptionsComponent(props, emit, 'RequestTreeSelect')

defineExpose<RequestTreeSelectExpose>({
  refetch,
})
</script>

<template>
  <ElTreeSelect
    v-bind="attrs"
    v-model="modelValue"
    :data="options"
    :loading="loading"
  />
</template>
