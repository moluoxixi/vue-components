<script setup lang="ts">
import { CircleAlert, Layers3, LoaderCircle } from '@lucide/vue'

const props = defineProps<{ title: string, message?: string, error?: boolean, busy?: boolean }>()
</script>

<template>
  <div class="status-pane" :role="props.error ? 'alert' : 'status'" :aria-busy="props.busy">
    <div class="status-icon">
      <LoaderCircle v-if="props.busy" class="spin" :size="21" /><CircleAlert v-else-if="props.error" :size="21" /><Layers3 v-else :size="21" />
    </div>
    <div>
      <strong>{{ props.title }}</strong><p v-if="props.message">
        {{ props.message }}
      </p>
    </div>
    <slot />
  </div>
</template>
