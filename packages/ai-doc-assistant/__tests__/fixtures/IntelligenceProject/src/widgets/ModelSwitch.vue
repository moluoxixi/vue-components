<script setup lang="ts">
const state = defineModel<boolean>({ default: false })
</script>

<template>
  <button @click="state = !state">
    <slot />
  </button>
</template>
