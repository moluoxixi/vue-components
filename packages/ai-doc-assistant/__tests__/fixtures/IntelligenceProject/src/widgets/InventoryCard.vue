<script setup lang="ts" generic="T extends Item = Item">
import type { CardProps, Item, Selection } from '@/model'

/** Display an inventory item and let the user select it. */
defineOptions({ name: 'InventoryCard' })

const props = withDefaults(defineProps<CardProps<T>>(), { mode: 'compact' })
const emit = defineEmits<{
  /** A selection made by the user. */
  select: [selection: Selection<T>, count: number]
}>()
defineSlots<{
  /** Show the item's status. */
  status: (scope: { item: T }) => unknown
}>()

function selectItem() {
  emit('select', { item: props.item, source: 'pointer' }, 1)
}

defineExpose({ selectItem })
</script>

<template>
  <button :data-mode="props.mode" @click="selectItem">
    <slot name="status" :item="props.item" />
  </button>
</template>
