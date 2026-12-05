<script setup lang="ts">
import { ChevronLeft, ChevronRight } from '@lucide/vue'

const props = defineProps<{ total: number, offset: number, limit: number }>()
const emit = defineEmits<{ page: [number] }>()
</script>

<template>
  <div v-if="props.total > 0" class="page-footer">
    <span>第 {{ props.offset + 1 }}–{{ Math.min(props.offset + props.limit, props.total) }} 条，共 {{ props.total }} 条</span>
    <div class="actions" aria-label="分页">
      <span class="control-wrap" :title="props.offset === 0 ? '当前是第一页' : undefined"><button type="button" class="icon-button" aria-label="上一页" :disabled="props.offset === 0" @click="emit('page', Math.floor(props.offset / props.limit))"><ChevronLeft :size="17" /></button></span>
      <span class="control-wrap" :title="props.offset + props.limit >= props.total ? '当前是最后一页' : undefined"><button type="button" class="icon-button" aria-label="下一页" :disabled="props.offset + props.limit >= props.total" @click="emit('page', Math.floor(props.offset / props.limit) + 2)"><ChevronRight :size="17" /></button></span>
    </div>
  </div>
</template>
