<script lang="ts">
import { defineComponent, ref } from 'vue'
import { InventoryCard } from './index'

export default defineComponent({
  name: 'OptionsBridge',
  components: { CardAlias: InventoryCard },
  props: {
    enabled: { type: Boolean, required: true },
  },
  emits: ['close'],
  setup(_, { expose }) {
    const flag = ref(false)
    expose({ flag })
    return { flag, listener: 'select', attribute: 'mode', mode: 'full' }
  },
})
</script>

<template>
  <CardAlias v-bind="$attrs" :item="{ id: 8 }" :[attribute]="mode" @[listener]="() => undefined">
    <template #status="scope">
      <!-- The wrapper delegates the status display. -->
      {{ scope.item.id }}
    </template>
  </CardAlias>
  <slot />
</template>
