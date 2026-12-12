<script setup lang="ts">
import { ChevronDown, Search, SlidersHorizontal } from '@lucide/vue'
import { computed, ref } from 'vue'
import { useFilters } from '../composables/resource'
import FilterSelect from './FilterSelect.vue'

interface FilterField {
  key: string
  label: string
  all: string
  options: readonly (readonly [string, string])[]
}

const props = defineProps<{ subject: string, placeholder: string, advanced: FilterField[] }>()
const filters = useFilters()
const keyword = filters.model('q')
const activeCount = computed(() => props.advanced.filter(field => filters.value(field.key)).length)
const expanded = ref(activeCount.value > 0)
</script>

<template>
  <div class="list-filters" role="search" :aria-label="`筛选${props.subject}`">
    <div class="filter-controls">
      <label class="search-box">
        <Search :size="17" aria-hidden="true" />
        <input v-model="keyword" type="search" :placeholder="props.placeholder" :aria-label="`搜索${props.subject}`" autocomplete="off" spellcheck="false">
      </label>
      <slot />
      <button type="button" class="button more-filters" :aria-expanded="expanded" aria-controls="advanced-filters" @click="expanded = !expanded">
        <SlidersHorizontal :size="15" aria-hidden="true" /> 更多筛选
        <span v-if="activeCount" class="counter">{{ activeCount }}</span>
        <ChevronDown :size="14" aria-hidden="true" />
      </button>
    </div>
    <div v-if="expanded" id="advanced-filters" class="advanced">
      <FilterSelect v-for="field in props.advanced" :key="field.key" :label="field.label" :all="field.all" :options="field.options" :model-value="filters.value(field.key)" @update:model-value="filters.set(field.key, $event)" />
    </div>
  </div>
</template>

<style scoped>
.list-filters { --filter-width: 100%; margin-bottom: 18px; }
.filter-controls, .advanced { display: grid; align-items: center; gap: 10px; }
.filter-controls { grid-template-columns: minmax(230px, 1fr) var(--primary-filters) auto; }
.search-box { max-width: none; }
.advanced { grid-template-columns: repeat(auto-fit, minmax(144px, 1fr)); margin-top: 10px; }
.more-filters[aria-expanded='true'] { background: var(--accent-bg); color: var(--accent-strong); border-color: var(--accent); }
.more-filters[aria-expanded='true'] svg:last-child { transform: rotate(180deg); }
@media (max-width: 920px) {
  .filter-controls { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .search-box { grid-column: 1 / -1; }
}
@media (max-width: 680px) {
  .filter-controls, .advanced { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .more-filters { padding-inline: 6px; gap: 5px; }
}
</style>
