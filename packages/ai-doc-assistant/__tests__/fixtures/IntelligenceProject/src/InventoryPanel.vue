<script setup lang="ts">
import { InventoryCard as ItemCard } from './index'
import { InlineTag } from './presentation'
</script>

<template>
  <ItemCard :item="{ id: 42 }" mode="full" @select="() => undefined">
    <template #status="scope">
      <InlineTag :text="String(scope.item.id)" />
    </template>
  </ItemCard>
</template>
