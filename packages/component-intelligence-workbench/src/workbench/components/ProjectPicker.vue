<script setup lang="ts">
import type { ProjectList } from '../../shared'
import { Boxes, Check, Search } from '@lucide/vue'
import { ElOption, ElSelect } from 'element-plus'
import { computed, ref } from 'vue'
import 'element-plus/es/components/select/style/css'

const props = defineProps<{
  current: string
  items: ProjectList['projects']
  loading: boolean
}>()
const emit = defineEmits<{ select: [id: string] }>()
const picker = ref<InstanceType<typeof ElSelect>>()
const expanded = ref(false)
const keyword = ref('')
const searchPrompt = '搜索名称或路径'

function normalize(value: string) {
  return value.normalize('NFKC').replaceAll('\\', '/').toLowerCase().trim()
}
const options = computed(() => {
  const terms = normalize(keyword.value).split(/\s+/)
  return props.items.filter((item) => {
    const text = normalize(`${item.name} ${item.directory}`)
    return terms.every(term => text.includes(term))
  })
})

function toggle(open: boolean) {
  expanded.value = open
  if (!open)
    keyword.value = ''
}

function confirmMatch(event: KeyboardEvent) {
  // ElSelect can lose its active option when results reappear after an empty filter.
  if (!expanded.value || !keyword.value.trim() || options.value.length !== 1 || event.isComposing)
    return
  event.preventDefault()
  event.stopPropagation()
  emit('select', options.value[0].id)
  picker.value?.blur()
}
</script>

<template>
  <ElSelect
    id="project-switch"
    ref="picker"
    class="ci-select ci-project-picker"
    popper-class="ci-select-menu ci-project-menu"
    placement="bottom-start"
    aria-label="切换项目"
    :model-value="props.current"
    :loading="props.loading"
    :offset="6"
    :filter-method="value => keyword = value"
    :placeholder="expanded ? searchPrompt : '选择项目'"
    :show-arrow="false"
    filterable
    fit-input-width
    default-first-option
    @visible-change="toggle"
    @keydown.enter.capture="confirmMatch"
    @change="emit('select', $event)"
  >
    <template #prefix>
      <Search v-if="expanded" :size="15" aria-hidden="true" />
      <Boxes v-else :size="16" aria-hidden="true" />
    </template>
    <template #label="{ label }">
      {{ expanded ? searchPrompt : label }}
    </template>
    <ElOption v-for="item in options" :key="item.id" :value="item.id" :label="item.name">
      <div class="ci-project-option" :title="`${item.name} · ${item.directory}`">
        <span>
          <strong>{{ item.name }}</strong><code>{{ item.directory }}</code>
        </span>
        <Check v-if="item.id === props.current" :size="15" aria-label="当前项目" />
        <small v-else :class="{ 'is-indexed': item.indexed }">{{ item.indexed ? '已索引' : '待扫描' }}</small>
      </div>
    </ElOption>
    <template #empty>
      <p class="ci-project-empty" role="status">
        {{ props.loading ? '正在读取项目…' : keyword.trim() ? '没有匹配的项目' : '还没有项目' }}
      </p>
    </template>
  </ElSelect>
</template>

<style>
.ci-project-picker { width: 100%; }
.ci-project-picker.ci-select .el-select__wrapper { min-height: 37px; }
.ci-project-menu .el-select-dropdown__item {
  height: auto;
  min-height: 43px;
  padding: 5px 7px;
  line-height: 1.3;
}
.ci-project-option {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 6px;
}
.ci-project-option strong, .ci-project-option code {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ci-project-option strong { font-size: 13px; font-weight: 630; }
.ci-project-option code { margin-top: 2px; color: var(--muted); font-size: 10px; }
.ci-project-option svg, .ci-project-option small.is-indexed { color: var(--accent); }
.ci-project-option small { white-space: nowrap; font-size: 10px; }
.ci-project-empty { padding: 12px; color: var(--muted); font-size: 12px; text-align: center; }
</style>
