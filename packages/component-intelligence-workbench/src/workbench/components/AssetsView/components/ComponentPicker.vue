<script setup lang="ts">
import type { ComponentPage } from '../../../../shared'
import { Boxes, ChevronLeft, ChevronRight, Search } from '@lucide/vue'
import { ElOption, ElSelect } from 'element-plus'
import { computed, ref } from 'vue'
import { useResource } from '../../../composables/resource'
import { useWorkbench } from '../../../composables/workbench'
import { params } from '../../../services/api'
import 'element-plus/es/components/select/style/css'

const props = defineProps<{ label: string, emptyLabel: string }>()
const model = defineModel<string>({ required: true })
const { indexed, query, revision } = useWorkbench()
const opened = ref(false)
const keyword = ref('')
const offset = ref(0)
const pageSize = 20
const results = useResource((signal) => {
  void revision.value
  return opened.value && indexed.value
    ? query<ComponentPage>(`components?${params({ q: keyword.value, offset: offset.value, limit: pageSize })}`, signal)
    : undefined
})
const selected = useResource((signal) => {
  void revision.value
  return indexed.value && model.value
    ? query<ComponentPage>(`components?${params({ id: model.value, limit: 1 })}`, signal)
    : undefined
})
const page = computed(() => results.error.value ? undefined : results.value.value)
const selection = computed(() => page.value?.items.find(item => item.id === model.value)
  ?? selected.value.value?.items.find(item => item.id === model.value))
const selectionLabel = computed(() => selection.value?.name ?? (selected.loading.value ? '正在读取已选组件…' : model.value))
const nextOffset = computed(() => offset.value + pageSize)
const previousDisabled = computed(() => results.loading.value || offset.value === 0)
const nextDisabled = computed(() => results.loading.value || nextOffset.value >= (page.value?.total ?? 0))

function search(value: string) {
  const term = value.trim()
  if (keyword.value !== term) {
    keyword.value = term
    offset.value = 0
  }
}

function toggle(value: boolean) {
  opened.value = value
  if (!value) {
    keyword.value = ''
    offset.value = 0
  }
}
</script>

<template>
  <span class="ci-component-picker control-wrap" :title="!indexed ? '扫描项目后可以选择组件。' : undefined">
    <ElSelect
      v-model="model"
      class="ci-select"
      popper-class="ci-select-menu ci-component-menu"
      placement="bottom-start"
      :aria-label="props.label"
      :placeholder="opened ? '搜索组件' : props.emptyLabel"
      :disabled="!indexed"
      :loading="results.loading.value"
      :remote-method="search"
      :debounce="170"
      :offset="6"
      :show-arrow="false"
      value-on-clear=""
      filterable
      remote
      remote-show-suffix
      clearable
      fit-input-width
      default-first-option
      @visible-change="toggle"
    >
      <template #prefix>
        <Search v-if="opened" :size="15" aria-hidden="true" />
        <Boxes v-else :size="15" aria-hidden="true" />
      </template>
      <template #label>
        {{ opened ? '搜索组件' : selectionLabel }}
      </template>
      <template v-if="model" #header>
        <div class="ci-component-selected" :title="selection?.source.path ?? model">
          <span>已选组件</span><strong>{{ selectionLabel }}</strong>
          <button type="button" class="subtle" aria-label="清除组件筛选" @click="model = ''">
            清除
          </button>
        </div>
      </template>

      <ElOption v-for="item in page?.items" :key="item.id" :value="item.id" :label="item.name">
        <span class="ci-component-option" :title="item.source.path">
          <strong>{{ item.name }}</strong><code>{{ item.source.path }}</code>
        </span>
      </ElOption>

      <template #empty>
        <div v-if="results.error.value" class="ci-component-empty" role="alert">
          <span>{{ results.error.value }}</span><button type="button" class="subtle" @click="results.refresh">
            重试
          </button>
        </div>
        <p v-else class="ci-component-empty" role="status">
          {{ results.loading.value ? '正在查询组件…' : keyword ? '没有匹配的组件' : '当前索引中没有组件' }}
        </p>
      </template>
      <template v-if="page?.total && !results.error.value" #footer>
        <div class="ci-component-pages">
          <span role="status">{{ page.offset + 1 }}–{{ page.offset + page.items.length }} / {{ page.total }}</span>
          <div>
            <span class="control-wrap" :title="previousDisabled ? (results.loading.value ? '等待组件加载。' : '当前是第一页') : undefined">
              <button type="button" class="icon-button" aria-label="上一页组件" :disabled="previousDisabled" @click="offset -= pageSize">
                <ChevronLeft :size="16" aria-hidden="true" />
              </button>
            </span>
            <span class="control-wrap" :title="nextDisabled ? (results.loading.value ? '等待组件加载。' : '当前是最后一页') : undefined">
              <button type="button" class="icon-button" aria-label="下一页组件" :disabled="nextDisabled" @click="offset = nextOffset">
                <ChevronRight :size="16" aria-hidden="true" />
              </button>
            </span>
          </div>
        </div>
      </template>
    </ElSelect>
  </span>
</template>

<style>
.ci-component-picker { display: inline-block; width: 192px; max-width: 100%; }
.ci-component-picker .ci-select { width: 100%; }
.ci-component-menu.el-select-dropdown { min-width: min(308px, calc(100vw - 32px)); }
.ci-component-menu .el-select-dropdown__header, .ci-component-menu .el-select-dropdown__footer { padding: 5px 8px; border-color: var(--line); }
.ci-component-menu .el-select-dropdown__item { display: flex; align-items: center; min-height: 42px; height: auto; padding-block: 4px; line-height: 1.35; }
.ci-component-option { min-width: 0; }
.ci-component-option strong, .ci-component-selected strong { display: block; min-width: 0; white-space: normal; overflow-wrap: anywhere; }
.ci-component-option code { display: block; margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; color: var(--muted); }
.ci-component-selected, .ci-component-pages { display: flex; align-items: center; justify-content: space-between; gap: 6px; color: var(--muted); font-size: 11px; }
.ci-component-selected { justify-content: flex-start; min-height: 24px; }
.ci-component-selected > :is(span, button) { flex: none; }
.ci-component-selected strong { color: var(--accent-strong); }
.ci-component-selected button { margin-inline-start: auto; padding: 4px; }
.ci-component-pages > div { display: flex; }
.ci-component-pages .icon-button { min-width: 27px; min-height: 27px; padding: 3px; }
.ci-component-empty { padding: 8px; text-align: center; color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
.ci-component-empty .subtle { display: block; margin: 4px auto 0; }
</style>
