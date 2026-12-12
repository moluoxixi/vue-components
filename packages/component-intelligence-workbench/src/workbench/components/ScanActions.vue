<script setup lang="ts">
import { RefreshCw, ScanLine } from '@lucide/vue'
import { computed } from 'vue'
import { useWorkbench } from '../composables/workbench'

const props = defineProps<{ compact?: boolean }>()
const { activeScan, scanBusy, indexed, scanPending, scan, scanError } = useWorkbench()
const block = computed(() => activeScan.value?.status === 'queued' ? '此项目已排队，扫描完成后可以再次执行。' : scanPending.value || scanBusy.value ? '正在扫描，完成后可以再次执行。' : '')
</script>

<template>
  <div class="scan-actions">
    <span v-if="indexed" class="control-wrap" :title="block || undefined">
      <button class="button" type="button" :disabled="Boolean(block)" @click="scan(false)"><RefreshCw :size="15" /> 刷新索引</button>
    </span>
    <span v-if="!props.compact || !indexed" class="control-wrap" :title="block || undefined">
      <button class="button primary" type="button" :disabled="Boolean(block)" @click="scan(true)"><ScanLine :size="16" /> 全量扫描</button>
    </span>
    <p v-if="scanError" class="inline-error" role="alert">
      {{ scanError }}
    </p>
  </div>
</template>
