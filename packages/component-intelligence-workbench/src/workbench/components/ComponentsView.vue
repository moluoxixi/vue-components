<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import ComponentDetails from './ComponentsView/components/ComponentDetails.vue'

const route = useRoute()
const component = computed(() => String(route.params.component))
</script>

<template>
  <ComponentDetails :key="component" :component="component" />
</template>
