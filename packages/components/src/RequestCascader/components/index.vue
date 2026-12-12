<script setup lang="ts">
import type { RequestCascaderEmits, RequestCascaderExpose, RequestCascaderModelValue, RequestCascaderProps } from '../types'
import { ElCascader } from 'element-plus'
import { useAttrs } from 'vue'
import { useRequestOptionsComponent } from '#components/request/composables'

/** 基于 ElCascader 的远程级联选择器，自动加载选项并反馈请求状态。 */
defineOptions({
  name: 'RequestCascader',
})

const props = withDefaults(defineProps<RequestCascaderProps>(), {
  params: () => ({}),
  enabled: true,
})
const emit = defineEmits<RequestCascaderEmits>()
/** 当前选择的节点值或路径，格式由级联选择器的配置决定。 */
const modelValue = defineModel<RequestCascaderModelValue>()
const attrs = useAttrs()

const { loading, options, refetch } = useRequestOptionsComponent(props, emit, 'RequestCascader')

defineExpose<RequestCascaderExpose>({
  refetch,
})
</script>

<template>
  <ElCascader
    v-bind="attrs"
    v-model="modelValue"
    :options="options"
    :loading="loading"
  />
</template>
