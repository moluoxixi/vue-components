<script setup lang="ts">
import { Copy } from '@lucide/vue'
import { copyText } from '../services/api'

const props = defineProps<{ code: string, label?: string, firstLine?: number, from?: number, to?: number }>()
</script>

<template>
  <div class="code-panel">
    <div class="code-tools">
      <span>{{ props.label ?? '源码' }}</span><button type="button" class="icon-button" title="复制源码" aria-label="复制源码" @click="copyText(props.code)">
        <Copy :size="15" />
      </button>
    </div>
    <pre tabindex="0"><code v-if="props.firstLine" class="numbered"><span v-for="(line, index) in props.code.split('\n')" :key="index" :class="{ hit: props.from !== undefined && props.firstLine + index >= props.from && props.firstLine + index <= (props.to ?? props.from) }"><i aria-hidden="true">{{ index + props.firstLine }}</i>{{ line || ' ' }}</span></code><code v-else>{{ props.code }}</code></pre>
  </div>
</template>
