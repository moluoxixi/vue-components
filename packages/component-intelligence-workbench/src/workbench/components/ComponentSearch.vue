<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'
import type { ComponentPage } from '../../shared'
import { ArrowRight, LoaderCircle, Search, X } from '@lucide/vue'
import { ElDialog } from 'element-plus'
import { computed, nextTick, ref, useId, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { useResource } from '../composables/resource'
import { useWorkbench } from '../composables/workbench'
import { params, sourceLabel } from '../services/api'
import 'element-plus/es/components/dialog/style/css'
import 'element-plus/es/components/overlay/style/css'

const props = defineProps<{ projectName?: string }>()
const opened = defineModel<boolean>({ required: true })
const { indexed, overview, project, query, revision } = useWorkbench()
const router = useRouter()
const source = ref('')
const keyword = computed(() => source.value.trim())
const ready = ref('')
const input = ref<HTMLInputElement>()
const active = ref('')
const resultsId = `${useId()}-knowledge-results`
const limit = 8
interface Hit {
  id: string
  title: string
  source?: string
  to: RouteLocationRaw
}

watch(keyword, (value, _, cleanup) => {
  active.value = ''
  const timer = setTimeout(() => {
    ready.value = value
  }, value ? 150 : 0)
  cleanup(() => clearTimeout(timer))
})
watch(opened, (value) => {
  if (!value) {
    source.value = ''
    ready.value = ''
  }
})
watch(input, () => {
  if (opened.value)
    focusSearch()
}, { flush: 'post' })

const search = useResource((signal) => {
  void revision.value
  const term = ready.value
  if (!opened.value || !indexed.value || !term || term !== keyword.value)
    return
  return query<ComponentPage>(`components?${params({ q: term, limit })}`, signal)
})

const loading = computed(() => Boolean(opened.value && indexed.value && keyword.value && (ready.value !== keyword.value || search.loading.value)))
const results = computed(() => keyword.value && !loading.value && !search.error.value ? search.value.value : undefined)
const rows = computed<Hit[]>(() => {
  if (!results.value)
    return []
  const routeParams = { project: project.value }
  const filters = { q: ready.value }
  const hits: Hit[] = results.value.items.map(item => ({
    id: `component-${item.id}`,
    title: item.name,
    source: sourceLabel(item.source),
    to: { name: 'components', params: { ...routeParams, component: item.id }, query: filters },
  }))
  if (results.value.total > hits.length)
    hits.push({ id: 'more', title: `查看全部 ${results.value.total} 个组件`, to: { name: 'overview', params: routeParams, query: filters } })
  return hits
})
const optionId = (id: string) => `${resultsId}-${encodeURIComponent(id)}`
watch(rows, (items) => {
  if (!items.some(hit => hit.id === active.value))
    active.value = items[0]?.id ?? ''
})

function openHit(hit?: Hit) {
  if (!hit)
    return
  opened.value = false
  void router.push(hit.to)
}

function navigate(event: KeyboardEvent) {
  if (event.isComposing) {
    if (event.key === 'Escape')
      event.stopPropagation()
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    openHit(rows.value.find(hit => hit.id === active.value))
  }
  else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    const items = rows.value
    if (!items.length)
      return
    const current = items.findIndex(hit => hit.id === active.value)
    const next = current < 0
      ? event.key === 'ArrowDown' ? 0 : items.length - 1
      : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
    active.value = items[next].id
    void nextTick(() => {
      document.getElementById(optionId(active.value))?.scrollIntoView({ block: 'nearest' })
    })
  }
}

function focusSearch() {
  input.value?.focus()
}

function clearInput() {
  source.value = ''
  focusSearch()
}
</script>

<template>
  <ElDialog
    v-model="opened"
    class="ci-knowledge-dialog"
    title="搜索组件"
    width="min(620px, calc(100vw - 28px))"
    top="min(13vh, 104px)"
    append-to-body
    @opened="focusSearch"
  >
    <template #header="{ titleId }">
      <div class="ci-knowledge-heading">
        <h2 :id="titleId">
          搜索组件
        </h2>
        <code v-if="props.projectName" :title="props.projectName">{{ props.projectName }}</code>
      </div>
    </template>

    <template v-if="indexed">
      <div class="ci-knowledge-field">
        <Search :size="18" aria-hidden="true" />
        <input
          ref="input"
          v-model="source"
          type="text"
          role="combobox"
          aria-label="搜索组件名称或属性"
          :aria-controls="resultsId"
          :aria-expanded="Boolean(rows.length)"
          :aria-activedescendant="active && rows.length ? optionId(active) : undefined"
          aria-autocomplete="list"
          placeholder="按组件名称、说明或 Props 搜索…"
          autocomplete="off"
          spellcheck="false"
          @keydown="navigate"
        >
        <button v-if="source" type="button" class="icon-button" aria-label="清除搜索" title="清除搜索" @click="clearInput">
          <X :size="15" />
        </button>
      </div>

      <p v-if="loading" class="ci-knowledge-message" role="status">
        <LoaderCircle :size="15" class="spin" aria-hidden="true" /> 正在搜索…
      </p>
      <div v-else-if="search.error.value" class="ci-knowledge-message" role="alert">
        <span>{{ search.error.value }}</span>
        <button type="button" class="subtle" @click="search.refresh">
          重试
        </button>
      </div>
      <p v-else-if="!keyword" class="ci-knowledge-message">
        试试组件名称、说明或属性名。
      </p>
      <p v-else-if="!rows.length" class="ci-knowledge-message" role="status">
        没有找到匹配结果。试试更短的关键词。
      </p>

      <div v-show="Boolean(rows.length)" :id="resultsId" class="ci-knowledge-results" role="listbox" aria-label="组件搜索结果">
        <button
          v-for="hit in rows"
          :id="optionId(hit.id)"
          :key="hit.id"
          class="ci-knowledge-hit"
          type="button"
          role="option"
          tabindex="-1"
          :aria-selected="hit.id === active"
          @pointermove="active = hit.id"
          @mousedown.prevent
          @click="openHit(hit)"
        >
          <span><strong>{{ hit.title }}</strong><code v-if="hit.source" :title="hit.source">{{ hit.source }}</code></span>
          <ArrowRight :size="15" aria-hidden="true" />
        </button>
      </div>
      <div v-if="results?.total" class="ci-knowledge-footer">
        <span role="status">{{ results.total }} 个匹配组件</span><span><kbd>↑</kbd> <kbd>↓</kbd> 选择 <kbd>↵</kbd> 打开</span>
      </div>
    </template>

    <p v-else-if="project && overview.loading.value" class="ci-knowledge-message" role="status">
      <LoaderCircle :size="15" class="spin" aria-hidden="true" /> 正在读取项目索引…
    </p>
    <div v-else class="ci-knowledge-message">
      <span>{{ project ? '扫描当前项目后即可搜索组件。' : '先选择一个项目。' }}</span>
      <RouterLink :to="project ? { name: 'scan', params: { project } } : { name: 'projects' }" @click="opened = false">
        {{ project ? '打开扫描' : '查看项目' }} <ArrowRight :size="14" />
      </RouterLink>
    </div>
  </ElDialog>
</template>

<style>
.ci-knowledge-dialog.el-dialog {
  --el-dialog-bg-color: var(--surface);
  --el-dialog-border-radius: 10px;
  padding: 16px;
  border: 1px solid var(--line-strong);
  color: var(--text);
}
.ci-knowledge-dialog .el-dialog__header { padding: 0 26px 16px 0; }
.ci-knowledge-heading { display: flex; align-items: baseline; gap: 8px 13px; flex-wrap: wrap; }
.ci-knowledge-heading code { overflow: hidden; text-overflow: ellipsis; color: var(--muted); }
.ci-knowledge-field {
  display: flex;
  align-items: center;
  gap: 8px;
  border: 1px solid var(--line-strong);
  border-radius: 6px;
  background: var(--canvas);
  padding-inline: 10px 5px;
  color: var(--muted);
}
.ci-knowledge-field:focus-within { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-bg); }
.ci-knowledge-field input[type='text'] {
  flex: 1;
  min-height: 42px;
  padding: 5px 0;
  border: 0;
  outline: none;
  background: transparent;
  font-size: 14px;
}
.ci-knowledge-message {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 13px 2px 2px;
  color: var(--muted);
  font-size: 13px;
}
.ci-knowledge-message a { display: inline-flex; align-items: center; gap: 4px; }
.ci-knowledge-results { max-height: min(52dvh, 445px); overflow: auto; margin-top: 10px; }
.ci-knowledge-hit {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  width: 100%;
  border: 0;
  border-radius: 5px;
  padding: 5px 8px;
  text-align: start;
  background: transparent;
  color: var(--text);
}
.ci-knowledge-hit > span { min-width: 0; }
.ci-knowledge-hit strong, .ci-knowledge-hit code { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ci-knowledge-hit strong { font-size: 13px; }
.ci-knowledge-hit code { font-size: 11px; color: var(--muted); }
.ci-knowledge-hit svg { color: var(--accent); }
.ci-knowledge-hit[aria-selected='true'] { background: var(--accent-bg); }
.ci-knowledge-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  border-top: 1px solid var(--line);
  margin-top: 10px;
  padding: 9px 2px 0;
  color: var(--muted);
  font-size: 11px;
}
.ci-knowledge-footer kbd { color: var(--text); }
</style>
