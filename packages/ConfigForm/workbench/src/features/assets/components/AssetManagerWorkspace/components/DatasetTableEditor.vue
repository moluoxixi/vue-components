<script setup lang="ts">
import type { ModelJsonObject, ModelJsonValue } from '@moluoxixi/config-form-model'
import type { DatasetCellAddress, DatasetTableSort } from '../../../types'
import { ArrowDown, ArrowUp, ArrowUpDown, Check, ChevronLeft, ChevronRight, CircleHelp, Columns3, Copy, List, Pencil, Pin, RotateCcw, Rows3, Search, SlidersHorizontal, Table2, Trash2, WrapText, X } from '@lucide/vue'
import { createDatasetFromRows } from '@moluoxixi/config-form-model'
import { computed, nextTick, onBeforeUnmount, ref, useId, useTemplateRef, watch } from 'vue'
import WorkbenchCommandHint from '../../../../../components/WorkbenchCommandHint/index.vue'
import { useDatasetColumnLayout } from '../../../composables/use-dataset-column-layout'
import { compareDatasetCells, datasetCellKind, describeDatasetColumns, formatDatasetCell, parseDatasetCell } from '../../../services'

const props = defineProps<{ json: string, locale: string, dirty?: boolean, saving?: boolean, datasetId?: string }>()
const emit = defineEmits<{ 'update:json': [value: string], 'save': [], 'import': [] }>()
const chinese = computed(() => props.locale === 'zh-CN')
const query = ref('')
const columnName = ref('')
const addingColumn = ref(false)
const columnError = ref('')
const columnForm = useTemplateRef<HTMLFormElement>('column-form')
let columnTrigger: HTMLElement | undefined
const wrap = ref(false)
const page = ref(1)
const size = ref(25)
const error = ref('')
const selected = ref<DatasetCellAddress>()
const editing = ref(false)
const copied = ref(false)
const sort = ref<DatasetTableSort>()
const cellId = useId()
const cellInput = useTemplateRef<{ focus: () => void }>('cell-input')
const tableScroll = useTemplateRef<HTMLDivElement>('table-scroll')
const workspace = useTemplateRef<HTMLDivElement>('workspace')
const closeDetailButton = useTemplateRef<HTMLButtonElement>('close-detail')
const overlayDetail = ref(false)
const compact = ref(false)
const browsing = ref<'auto' | 'table' | 'records'>('auto')
const records = computed(() => browsing.value === 'records' || (browsing.value === 'auto' && compact.value))
const cellDrafts = defineModel<Record<string, string>>('cells', { default: () => ({}) })
let lastCommitted = ''
let selectionTimer: ReturnType<typeof setTimeout> | undefined
let resizeObserver: ResizeObserver | undefined

watch(workspace, (element) => {
  resizeObserver?.disconnect()
  if (element) {
    overlayDetail.value = element.clientWidth < 840
    compact.value = element.clientWidth > 0 && element.clientWidth < 560
    resizeObserver = new ResizeObserver(([entry]) => {
      overlayDetail.value = (entry?.contentRect.width ?? 0) < 840
      if (entry?.contentRect.width)
        compact.value = entry.contentRect.width < 560
    })
    resizeObserver.observe(element)
  }
}, { flush: 'post' })
onBeforeUnmount(() => {
  clearTimeout(selectionTimer)
  resizeObserver?.disconnect()
})

watch(overlayDetail, async (overlay) => {
  if (overlay && selected.value) {
    await nextTick()
    if (editing.value)
      cellInput.value?.focus()
    else
      closeDetailButton.value?.focus()
  }
})

const parsed = computed(() => {
  try {
    const result = createDatasetFromRows({ id: 'table-draft', name: 'Table draft', rows: JSON.parse(props.json) })
    if (!result.success)
      throw new TypeError(result.diagnostics[0]?.message ?? 'Invalid rows')
    return { rows: result.data.rows, error: '' }
  }
  catch (value) {
    return { rows: [] as ModelJsonObject[], error: value instanceof Error ? value.message : String(value) }
  }
})
const rows = computed(() => parsed.value.rows)
const columns = computed(() => describeDatasetColumns(rows.value))
const columnLayout = useDatasetColumnLayout(columns, () => props.datasetId ?? 'table')
const displayedColumns = columnLayout.displayed
const hiddenColumns = columnLayout.hidden
const pinnedColumn = columnLayout.pinned
const tableWidth = computed(() => displayedColumns.value.reduce((width, column) => width + column.width, 96))
const modified = computed(() => Object.keys(cellDrafts.value).length)
const typeLabels = computed(() => chinese.value
  ? { text: '文本', number: '数字', boolean: '布尔', object: '对象', array: '数组', null: '空值', missing: '未设置', mixed: '混合类型' }
  : { text: 'Text', number: 'Number', boolean: 'Boolean', object: 'Object', array: 'Array', null: 'Null', missing: 'Not set', mixed: 'Mixed' })

function cellKey(index: number, key: string): string {
  return JSON.stringify([index, key])
}
function cell(index: number, key: string): { value: ModelJsonValue | undefined, error: string } {
  const previous = rows.value[index]?.[key]
  const draft = cellDrafts.value[cellKey(index, key)]
  if (draft === undefined)
    return { value: previous, error: '' }
  try {
    return { value: parseDatasetCell(draft, previous), error: '' }
  }
  catch {
    const message = typeof previous === 'number'
      ? (chinese.value ? '请输入有效数字' : 'Enter a finite number')
      : typeof previous === 'boolean'
        ? (chinese.value ? '请输入 true 或 false' : 'Enter true or false')
        : (chinese.value ? '请输入有效 JSON' : 'Enter valid JSON')
    return { value: draft, error: message }
  }
}
function cellLabel(index: number, key: string): string {
  const value = cell(index, key).value
  if (value === undefined)
    return chinese.value ? '未设置' : 'Not set'
  if (value === '')
    return chinese.value ? '空字符串' : 'Empty string'
  return formatDatasetCell(value)
}
function hasDraft(index: number, key: string): boolean {
  return Object.hasOwn(cellDrafts.value, cellKey(index, key))
}

const filtered = computed(() => {
  const term = query.value.trim().toLocaleLowerCase()
  const entries = rows.value.map((row, index) => ({ row, index })).filter(entry => !term || columns.value.some(column =>
    formatDatasetCell(cell(entry.index, column.key).value).toLocaleLowerCase().includes(term),
  ))
  const order = sort.value
  return order
    ? entries.sort((left, right) => compareDatasetCells(cell(left.index, order.key).value, cell(right.index, order.key).value, order.direction, props.locale) || left.index - right.index)
    : entries
})
const pages = computed(() => Math.max(1, Math.ceil(filtered.value.length / size.value)))
const visible = computed(() => filtered.value.slice((page.value - 1) * size.value, page.value * size.value))
const rangeStart = computed(() => filtered.value.length ? (page.value - 1) * size.value + 1 : 0)
const rangeEnd = computed(() => Math.min(page.value * size.value, filtered.value.length))
const selectedCell = computed(() => selected.value ? cell(selected.value.index, selected.value.key) : undefined)
const selectedKind = computed(() => datasetCellKind(selectedCell.value?.value))
const selectedContent = computed(() => selectedCell.value ? formatDatasetCell(selectedCell.value.value, true) : '')
const editContent = computed(() => selected.value
  ? cellDrafts.value[cellKey(selected.value.index, selected.value.key)] ?? formatDatasetCell(rows.value[selected.value.index]?.[selected.value.key], true)
  : '')

watch([query, size, sort], () => {
  page.value = 1
})
watch(pages, () => {
  page.value = Math.min(page.value, pages.value)
})
watch(page, () => {
  tableScroll.value?.scrollTo({ top: 0 })
})
watch(() => props.json, (value) => {
  if (value !== lastCommitted) {
    clearTimeout(selectionTimer)
    cellDrafts.value = {}
    selected.value = undefined
    editing.value = false
  }
})
watch(columns, (value) => {
  if (sort.value && !value.some(column => column.key === sort.value?.key))
    sort.value = undefined
})

function commit(next: ModelJsonObject[]): void {
  lastCommitted = JSON.stringify(next, null, 2)
  emit('update:json', lastCommitted)
  error.value = ''
}
function draftCell(input: string | number): void {
  if (!selected.value)
    return
  const { index, key } = selected.value
  const address = cellKey(index, key)
  const previous = rows.value[index]?.[key]
  const text = String(input)
  let unchanged = text === formatDatasetCell(previous)
  try {
    unchanged ||= JSON.stringify(parseDatasetCell(text, previous)) === JSON.stringify(previous)
  }
  catch { /* Keep invalid input in the draft so it can be corrected. */ }
  if (unchanged)
    delete cellDrafts.value[address]
  else
    cellDrafts.value[address] = text
  copied.value = false
  error.value = ''
}
function applyDrafts(): ModelJsonObject[] | undefined {
  const next = structuredClone(rows.value)
  try {
    for (const [address, input] of Object.entries(cellDrafts.value)) {
      const [index, key] = JSON.parse(address) as [number, string]
      const resolved = cell(index, key)
      if (resolved.error)
        throw new TypeError(`${index + 1} / ${key}: ${resolved.error}`)
      next[index]![key] = parseDatasetCell(input, rows.value[index]?.[key])
    }
    const checked = createDatasetFromRows({ id: 'table-draft', name: 'Table draft', rows: next })
    if (!checked.success)
      throw new TypeError(checked.diagnostics[0]?.message ?? 'Invalid rows')
    cellDrafts.value = {}
    return checked.data.rows
  }
  catch (value) {
    error.value = value instanceof Error ? value.message : String(value)
  }
}
async function save(): Promise<void> {
  if (props.saving)
    return
  const next = applyDrafts()
  if (!next)
    return
  editing.value = false
  commit(next)
  await nextTick()
  emit('save')
}
function flushDrafts(): boolean {
  const next = applyDrafts()
  if (!next)
    return false
  commit(next)
  return true
}
defineExpose({ flushDrafts })

function focusColumnInput(): void {
  const input = columnForm.value?.querySelector('input')
  input?.focus()
  input?.scrollIntoView({ block: 'center', inline: 'nearest' })
}
async function openColumnForm(event: MouseEvent): Promise<void> {
  columnTrigger = event.currentTarget as HTMLElement
  addingColumn.value = true
  await nextTick()
  focusColumnInput()
}
async function closeColumnForm(): Promise<void> {
  addingColumn.value = false
  columnName.value = ''
  columnError.value = ''
  await nextTick()
  columnTrigger?.focus()
}
async function addRow(): Promise<void> {
  const next = applyDrafts()
  if (!next)
    return
  next.push(Object.fromEntries(columns.value.map(column => [column.key, ''])))
  commit(next)
  query.value = ''
  sort.value = undefined
  await nextTick()
  page.value = Math.ceil(next.length / size.value)
}
function removeRow(index: number): void {
  const next = applyDrafts()
  if (next) {
    selected.value = undefined
    editing.value = false
    commit(next.filter((_, rowIndex) => rowIndex !== index))
  }
}
function removeColumn(key: string): void {
  const next = applyDrafts()
  if (next) {
    if (selected.value?.key === key)
      selected.value = undefined
    commit(next.map((row) => {
      delete row[key]
      return row
    }))
  }
}
function addColumn(): void {
  const key = columnName.value.trim()
  if (!key || columns.value.some(column => column.key === key) || ['__proto__', 'constructor', 'prototype'].includes(key)) {
    columnError.value = !key
      ? (chinese.value ? '请输入列名' : 'Enter a column name')
      : columns.value.some(column => column.key === key)
        ? (chinese.value ? '此列已存在，请使用其他名称' : 'This column already exists; choose another name')
        : (chinese.value ? '此名称为保留字段，请使用其他名称' : 'This name is reserved; choose another name')
    focusColumnInput()
    return
  }
  const next = applyDrafts()
  if (!next)
    return
  commit((next.length ? next : [{}]).map(row => ({ ...row, [key]: '' })))
  columnName.value = ''
  columnError.value = ''
  addingColumn.value = false
}
function toggleSort(key: string): void {
  sort.value = sort.value?.key !== key
    ? { key, direction: 'ascending' }
    : sort.value.direction === 'ascending' ? { key, direction: 'descending' } : undefined
}
function handleCellClick(event: MouseEvent, index: number, key: string): void {
  clearTimeout(selectionTimer)
  // Wait for a possible double-click before the inspector changes the table width.
  if (event.detail === 0 || ('pointerType' in event && event.pointerType === 'touch')) {
    void selectCell(index, key)
  }
  else {
    selectionTimer = setTimeout(() => {
      void selectCell(index, key)
    }, 250)
  }
}
async function selectCell(index: number, key: string, edit = false): Promise<void> {
  clearTimeout(selectionTimer)
  selected.value = { index, key }
  editing.value = edit
  copied.value = false
  await nextTick()
  const viewport = tableScroll.value
  const button = Array.from(viewport?.querySelectorAll<HTMLButtonElement>('[data-dataset-cell]') ?? [])
    .find(button => button.dataset.datasetCell === cellKey(index, key))
  if (viewport && button) {
    const bounds = viewport.getBoundingClientRect()
    const target = button.getBoundingClientRect()
    if (target.right > bounds.right - 44)
      viewport.scrollLeft += target.right - bounds.right + 44
    else if (target.left < bounds.left + 52)
      viewport.scrollLeft -= bounds.left + 52 - target.left
  }
  if (edit) {
    cellInput.value?.focus()
  }
  else if (overlayDetail.value) {
    closeDetailButton.value?.focus()
  }
}
async function closeDetail(): Promise<void> {
  const address = selected.value ? cellKey(selected.value.index, selected.value.key) : ''
  selected.value = undefined
  editing.value = false
  await nextTick()
  Array.from(tableScroll.value?.querySelectorAll<HTMLButtonElement>('[data-dataset-cell]') ?? [])
    .find(button => button.dataset.datasetCell === address)
    ?.focus({ preventScroll: true })
}
function resetCell(): void {
  if (selected.value)
    delete cellDrafts.value[cellKey(selected.value.index, selected.value.key)]
  error.value = ''
}
async function copyCell(): Promise<void> {
  try {
    await navigator.clipboard.writeText(selectedContent.value)
    copied.value = true
  }
  catch {
    error.value = chinese.value ? '无法复制，请选中完整内容后手动复制。' : 'Select the full value and copy it manually.'
  }
}
function handleCellKeydown(event: KeyboardEvent, index: number, key: string): void {
  if (event.key === 'F2') {
    event.preventDefault()
    void selectCell(index, key, true)
    return
  }
  const deltas: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }
  const delta = deltas[event.key]
  if (!delta)
    return
  event.preventDefault()
  const row = visible.value[visible.value.findIndex(entry => entry.index === index) + delta[0]]
  const column = displayedColumns.value[displayedColumns.value.findIndex(column => column.key === key) + delta[1]]
  if (!row || !column)
    return
  const address = cellKey(row.index, column.key)
  Array.from(tableScroll.value?.querySelectorAll<HTMLButtonElement>('[data-dataset-cell]') ?? [])
    .find(button => button.dataset.datasetCell === address)
    ?.focus()
}
</script>

<template>
  <section class="dataset-table-editor">
    <p v-if="parsed.error" class="dataset-editor-error" role="alert">
      {{ parsed.error }} · {{ chinese ? '请在 JSON 页修正草稿。' : 'Correct the draft in the JSON tab.' }}
    </p>
    <template v-else>
      <div class="dataset-table-content">
        <div v-if="columns.length" class="dataset-table-toolbar" :inert="selected && overlayDetail ? true : undefined">
          <div class="dataset-table-search">
            <ElInput v-model="query" clearable :aria-label="chinese ? '筛选数据行' : 'Filter rows'" :placeholder="chinese ? '搜索数据…' : 'Search rows…'">
              <template #prefix>
                <Search :size="15" aria-hidden="true" />
              </template>
            </ElInput>
          </div>
          <ElButton :title="chinese ? '文本换行' : 'Wrap text'" :aria-label="chinese ? '文本换行' : 'Wrap text'" :aria-pressed="wrap" :class="{ 'is-active': wrap }" @click="wrap = !wrap">
            <WrapText :size="15" aria-hidden="true" /><span class="dataset-table-toolbar-label">{{ chinese ? '文本换行' : 'Wrap text' }}</span>
          </ElButton>
          <WorkbenchCommandHint detached anchor-class="dataset-table-control" :label="chinese ? '添加行' : 'Add row'" :disabled-reason="!columns.length ? (chinese ? '先添加列或导入数据，再添加行' : 'Add a column or import data before adding rows') : undefined">
            <ElButton :disabled="!columns.length" :aria-label="chinese ? '添加行' : 'Add row'" @click="addRow">
              <Rows3 :size="15" aria-hidden="true" /><span class="dataset-table-toolbar-label">{{ chinese ? '添加行' : 'Add row' }}</span>
            </ElButton>
          </WorkbenchCommandHint>
          <ElButton :title="chinese ? '添加列' : 'Add column'" :aria-label="chinese ? '添加列' : 'Add column'" :aria-expanded="addingColumn" @click="openColumnForm">
            <Columns3 :size="15" aria-hidden="true" /><span class="dataset-table-toolbar-label">{{ chinese ? '添加列' : 'Add column' }}</span>
          </ElButton>
          <ElButton :aria-label="chinese ? (records ? '表格视图' : '记录视图') : (records ? 'Table view' : 'Record view')" :title="chinese ? (records ? '表格视图' : '记录视图') : (records ? 'Table view' : 'Record view')" @click="browsing = records ? 'table' : 'records'">
            <Table2 v-if="records" :size="15" aria-hidden="true" /><List v-else :size="15" aria-hidden="true" /><span class="dataset-table-toolbar-label">{{ chinese ? (records ? '表格' : '记录') : (records ? 'Table' : 'Records') }}</span>
          </ElButton>
          <ElPopover :width="280" trigger="click" append-to="#workbench-overlays" popper-class="dataset-column-settings">
            <template #reference>
              <ElButton :aria-label="chinese ? '列设置' : 'Column settings'" :title="chinese ? '列设置' : 'Column settings'">
                <SlidersHorizontal :size="15" aria-hidden="true" /><span class="dataset-table-toolbar-label">{{ chinese ? '列设置' : 'Columns' }}</span>
              </ElButton>
            </template>
            <div class="dataset-column-settings-heading">
              <strong>{{ chinese ? '显示与固定列' : 'Visible and pinned columns' }}</strong>
            </div>
            <div class="dataset-column-settings-list">
              <div v-for="column in columns" :key="column.key" class="dataset-column-setting">
                <WorkbenchCommandHint detached :label="column.key" :disabled-reason="!hiddenColumns.includes(column.key) && displayedColumns.length === 1 ? (chinese ? '至少保留一列；显示其他列后可以隐藏此列' : 'Keep at least one column visible; show another column first') : undefined">
                  <ElCheckbox :model-value="!hiddenColumns.includes(column.key)" :disabled="!hiddenColumns.includes(column.key) && displayedColumns.length === 1" @change="columnLayout.toggleVisible(column.key)">
                    {{ column.key }}
                  </ElCheckbox>
                </WorkbenchCommandHint>
                <WorkbenchCommandHint detached :label="chinese ? `固定列 ${column.key}` : `Pin column ${column.key}`" :disabled-reason="hiddenColumns.includes(column.key) ? (chinese ? '先显示此列，再固定它' : 'Show this column before pinning it') : undefined">
                  <ElButton text circle :aria-pressed="pinnedColumn === column.key" :aria-label="chinese ? `固定列 ${column.key}` : `Pin column ${column.key}`" :disabled="hiddenColumns.includes(column.key)" @click="pinnedColumn = pinnedColumn === column.key ? '' : column.key">
                    <Pin :size="14" aria-hidden="true" />
                  </ElButton>
                </WorkbenchCommandHint>
              </div>
            </div>
            <div class="dataset-column-settings-actions">
              <ElButton size="small" @click="columnLayout.fit()">
                {{ chinese ? '适应内容' : 'Fit contents' }}
              </ElButton><ElButton size="small" @click="columnLayout.reset()">
                {{ chinese ? '恢复默认' : 'Reset columns' }}
              </ElButton>
            </div>
          </ElPopover>
          <ElTooltip :content="chinese ? '单击查看完整内容 · 双击或 F2 编辑 · 点击列名排序 · 拖动列边界调整宽度' : 'Click to read the full value · Double-click or F2 to edit · Click a column name to sort · Drag column edges to resize'" :trigger="['hover', 'focus']">
            <ElButton text circle class="dataset-table-help" :aria-label="chinese ? '表格操作帮助' : 'Table help'">
              <CircleHelp :size="15" aria-hidden="true" />
            </ElButton>
          </ElTooltip>
        </div>
        <form v-if="addingColumn" ref="column-form" class="dataset-column-form" :inert="selected && overlayDetail ? true : undefined" @submit.prevent="addColumn" @keydown.esc.stop.prevent="closeColumnForm">
          <label class="dataset-column-field">
            <span>{{ chinese ? '新列名' : 'New column name' }}</span>
            <ElInput v-model="columnName" :aria-label="chinese ? '新列名' : 'New column name'" :aria-invalid="!!columnError" :aria-describedby="columnError ? `${cellId}-column-error` : undefined" :placeholder="chinese ? '例如 name、value' : 'e.g. name, value'" @input="columnError = ''" />
          </label>
          <WorkbenchCommandHint :label="chinese ? '确认添加' : 'Confirm column'" shortcut="Enter">
            <ElButton class="dataset-column-confirm" type="primary" native-type="submit" :aria-label="chinese ? '确认添加' : 'Confirm column'">
              <Check :size="15" aria-hidden="true" />
              <span class="dataset-column-confirm-label">{{ chinese ? '确认添加' : 'Confirm column' }}</span>
            </ElButton>
          </WorkbenchCommandHint>
          <WorkbenchCommandHint :label="chinese ? '取消添加列' : 'Cancel column'" shortcut="Esc">
            <ElButton :aria-label="chinese ? '取消添加列' : 'Cancel column'" @click="closeColumnForm">
              <X :size="14" aria-hidden="true" />
            </ElButton>
          </WorkbenchCommandHint>
          <p v-if="columnError" :id="`${cellId}-column-error`" class="dataset-column-error dataset-editor-error" role="alert">
            {{ columnError }}
          </p>
        </form>
        <p v-if="error" class="dataset-editor-error" role="alert">
          {{ error }}
        </p>
        <div ref="workspace" class="dataset-table-workspace" :class="{ 'has-detail': selected, 'is-overlay': overlayDetail }">
          <div ref="table-scroll" class="dataset-table-scroll" :class="{ 'is-wrapped': wrap }" :inert="selected && overlayDetail ? true : undefined" :aria-hidden="selected && overlayDetail ? true : undefined" :data-view="records ? 'records' : 'table'" data-asset-dataset-table tabindex="0" role="region" :aria-label="chinese ? '数据行' : 'Dataset rows'">
            <table v-if="!records && visible.length && columns.length" :style="{ width: `${tableWidth}px` }">
              <caption class="dataset-table-caption">
                {{ chinese ? '数据集内容' : 'Dataset contents' }}
              </caption>
              <colgroup><col style="width: 52px"><col v-for="column in displayedColumns" :key="column.key" :style="{ width: `${column.width}px` }"><col style="width: 44px"></colgroup>
              <thead>
                <tr>
                  <th class="dataset-row-number" scope="col" :aria-label="chinese ? '原始行号' : 'Original row number'">
                    #
                  </th>
                  <th v-for="column in displayedColumns" :key="column.key" scope="col" :aria-sort="sort?.key === column.key ? sort.direction : 'none'" :class="{ 'is-selected': selected?.key === column.key, 'is-pinned': pinnedColumn === column.key }">
                    <div class="dataset-column-heading">
                      <button type="button" class="dataset-column-sort" :aria-label="chinese ? `按 ${column.key} 排序` : `Sort by ${column.key}`" @click="toggleSort(column.key)">
                        <span :title="column.key">{{ column.key }}</span>
                        <ArrowUp v-if="sort?.key === column.key && sort.direction === 'ascending'" :size="14" aria-hidden="true" />
                        <ArrowDown v-else-if="sort?.key === column.key" :size="14" aria-hidden="true" />
                        <ArrowUpDown v-else :size="13" class="dataset-sort-idle" aria-hidden="true" />
                      </button>
                      <span class="dataset-column-type">{{ typeLabels[column.kind] }}</span>
                      <button type="button" class="dataset-column-delete" :aria-label="chinese ? `删除列 ${column.key}` : `Delete column ${column.key}`" @click="removeColumn(column.key)">
                        <Trash2 :size="13" aria-hidden="true" />
                      </button>
                    </div>
                    <span class="dataset-column-resizer" role="separator" tabindex="0" aria-orientation="vertical" :aria-label="chinese ? `调整列宽 ${column.key}` : `Resize column ${column.key}`" :aria-valuenow="column.width" :aria-valuemin="100" :aria-valuemax="800" :title="chinese ? '拖动调整列宽，双击适应内容' : 'Drag to resize, double-click to fit contents'" @pointerdown="columnLayout.resize($event, column)" @keydown="columnLayout.resizeWithKeyboard($event, column)" @dblclick="columnLayout.fit(column.key)" />
                  </th>
                  <th scope="col" class="dataset-row-actions">
                    <span class="dataset-table-caption">{{ chinese ? '行操作' : 'Row actions' }}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="entry in visible" :key="entry.index" :class="{ 'is-selected': selected?.index === entry.index }">
                  <th scope="row" class="dataset-row-number">
                    {{ entry.index + 1 }}
                  </th>
                  <td v-for="(column, columnIndex) in displayedColumns" :key="column.key" :class="{ 'is-pinned': pinnedColumn === column.key, 'is-edited': hasDraft(entry.index, column.key), 'has-error': cell(entry.index, column.key).error, 'is-selected': selected?.index === entry.index && selected.key === column.key }" :data-cell-kind="datasetCellKind(cell(entry.index, column.key).value)">
                    <button type="button" class="dataset-cell" :data-dataset-cell="cellKey(entry.index, column.key)" :aria-label="`${entry.index + 1} / ${column.key}`" :aria-describedby="`${cellId}-${entry.index}-${columnIndex}`" :aria-pressed="selected?.index === entry.index && selected.key === column.key" @click="handleCellClick($event, entry.index, column.key)" @dblclick="selectCell(entry.index, column.key, true)" @keydown="handleCellKeydown($event, entry.index, column.key)">
                      <span :id="`${cellId}-${entry.index}-${columnIndex}`" class="dataset-cell-value" :class="{ 'is-empty': cell(entry.index, column.key).value === '' }">{{ cellLabel(entry.index, column.key) }}</span>
                      <span v-if="hasDraft(entry.index, column.key)" class="dataset-cell-draft" :title="chinese ? '未保存修改' : 'Unsaved edit'" aria-hidden="true" />
                    </button>
                  </td>
                  <td class="dataset-row-actions">
                    <button type="button" :aria-label="chinese ? `删除第 ${entry.index + 1} 行` : `Delete row ${entry.index + 1}`" @click="removeRow(entry.index)">
                      <Trash2 :size="14" aria-hidden="true" />
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
            <div v-if="records && columns.length" class="dataset-records">
              <details v-for="entry in visible" :key="entry.index" class="dataset-record">
                <summary><span class="dataset-record-number">{{ entry.index + 1 }}</span><strong>{{ columns[0] ? cellLabel(entry.index, columns[0].key) : (chinese ? '空记录' : 'Empty record') }}</strong><span>{{ chinese ? '查看记录' : 'View record' }}</span></summary>
                <dl>
                  <div v-for="column in columns" :key="column.key">
                    <dt :title="column.key">
                      {{ column.key }}
                    </dt><dd>
                      <button type="button" :data-dataset-cell="cellKey(entry.index, column.key)" :aria-label="`${entry.index + 1} / ${column.key}`" @click="selectCell(entry.index, column.key)">
                        <pre>{{ cellLabel(entry.index, column.key) }}</pre><Pencil :size="13" aria-hidden="true" />
                      </button>
                    </dd>
                  </div>
                </dl>
                <ElButton size="small" text type="danger" @click="removeRow(entry.index)">
                  <Trash2 :size="14" aria-hidden="true" />{{ chinese ? '删除记录' : 'Delete record' }}
                </ElButton>
              </details>
            </div>
            <div v-if="!visible.length || !columns.length" class="dataset-table-empty">
              <Search v-if="query" :size="24" aria-hidden="true" />
              <strong>{{ query ? (chinese ? '没有匹配的数据' : 'No matching rows') : (chinese ? '还没有数据' : 'No rows yet') }}</strong>
              <span>{{ query ? (chinese ? '尝试其他关键词，或清除筛选。' : 'Try another term or clear the filter.') : (chinese ? '先添加列定义数据，或导入 CSV / JSON。' : 'Start with a column, or import CSV / JSON.') }}</span>
              <ElButton v-if="query" @click="query = ''">
                {{ chinese ? '清除筛选' : 'Clear filter' }}
              </ElButton>
              <div v-else class="dataset-table-empty-actions">
                <ElButton :aria-expanded="addingColumn" @click="openColumnForm">
                  {{ chinese ? '添加第一列' : 'Add first column' }}
                </ElButton>
                <ElButton type="primary" @click="emit('import')">
                  {{ chinese ? '导入数据' : 'Import data' }}
                </ElButton>
              </div>
            </div>
          </div>
          <aside v-if="selected" class="dataset-cell-detail" data-dataset-cell-detail :aria-label="chinese ? '单元格详情' : 'Cell details'" @keydown.esc.stop.prevent="closeDetail">
            <header>
              <div><span>{{ chinese ? `第 ${selected.index + 1} 行` : `Row ${selected.index + 1}` }}</span><strong :title="selected.key">{{ selected.key }}</strong></div>
              <button ref="close-detail" type="button" :aria-label="chinese ? '关闭单元格详情' : 'Close cell details'" @click="closeDetail">
                <X :size="16" aria-hidden="true" />
              </button>
            </header>
            <div class="dataset-cell-detail-meta">
              <span>{{ typeLabels[selectedKind] }}</span><span v-if="hasDraft(selected.index, selected.key)" class="dataset-table-changes">{{ chinese ? '未保存修改' : 'Unsaved edit' }}</span>
            </div>
            <div class="dataset-cell-detail-body" tabindex="0" role="region" :aria-label="chinese ? '完整内容' : 'Full value'">
              <template v-if="editing">
                <ElInput ref="cell-input" type="textarea" :rows="5" :model-value="editContent" :aria-label="`${selected.index + 1} / ${selected.key}`" :aria-invalid="!!selectedCell?.error" resize="none" @update:model-value="draftCell" />
                <p v-if="selectedCell?.error" class="dataset-editor-error" role="alert">
                  {{ selectedCell.error }}
                </p>
                <p class="dataset-cell-edit-hint">
                  {{ chinese ? '修改保留为草稿，点击「保存数据」后生效。数字、布尔和 JSON 按原类型解析。' : 'Edits remain in the draft until Save data. Numbers, booleans and JSON use their original type.' }}
                </p>
              </template>
              <pre v-else class="dataset-cell-full-value" data-dataset-full-value :class="{ 'is-json': selectedKind === 'object' || selectedKind === 'array' }">{{ selectedContent || (selectedKind === 'missing' ? (chinese ? '未设置' : 'Not set') : (chinese ? '空字符串' : 'Empty string')) }}</pre>
            </div>
            <div class="dataset-cell-detail-actions">
              <ElButton v-if="editing" @click="editing = false">
                <Check :size="14" aria-hidden="true" />{{ chinese ? '完成编辑' : 'Done editing' }}
              </ElButton>
              <ElButton v-else @click="selectCell(selected.index, selected.key, true)">
                <Pencil :size="14" aria-hidden="true" />{{ chinese ? '编辑内容' : 'Edit value' }}
              </ElButton>
              <WorkbenchCommandHint detached :label="chinese ? '复制内容' : 'Copy value'" :disabled-reason="selectedKind === 'missing' ? (chinese ? '此字段尚未设置；填写内容后即可复制' : 'This field is not set; enter a value before copying') : undefined">
                <ElButton class="dataset-cell-copy" :aria-label="copied ? (chinese ? '已复制' : 'Copied') : (chinese ? '复制' : 'Copy')" :disabled="selectedKind === 'missing'" @click="copyCell">
                  <Check v-if="copied" :size="14" aria-hidden="true" /><Copy v-else :size="14" aria-hidden="true" /><span class="dataset-cell-secondary-label">{{ copied ? (chinese ? '已复制' : 'Copied') : (chinese ? '复制' : 'Copy') }}</span>
                </ElButton>
              </WorkbenchCommandHint>
              <WorkbenchCommandHint v-if="hasDraft(selected.index, selected.key)" :label="chinese ? '撤销本格修改' : 'Revert cell'">
                <ElButton class="dataset-cell-revert" text :aria-label="chinese ? '撤销本格修改' : 'Revert cell'" @click="resetCell">
                  <RotateCcw :size="14" aria-hidden="true" /><span class="dataset-cell-secondary-label">{{ chinese ? '撤销本格修改' : 'Revert cell' }}</span>
                </ElButton>
              </WorkbenchCommandHint>
            </div>
          </aside>
        </div>
      </div>
      <div class="dataset-table-footer">
        <span class="dataset-table-range">{{ rangeStart }}–{{ rangeEnd }} / {{ filtered.length.toLocaleString() }} {{ chinese ? '行' : 'rows' }}<template v-if="query"> · {{ chinese ? `共 ${rows.length} 行` : `${rows.length} total` }}</template> · {{ columns.length }} {{ chinese ? '列' : 'columns' }}</span>
        <span v-if="modified || props.dirty" class="dataset-table-changes dataset-table-status" role="status" :title="chinese ? `${modified} 格已修改，尚未保存` : `${modified} edited cells · unsaved`">{{ chinese ? '未保存' : 'Unsaved' }}</span>
        <slot name="footer-actions" />
        <div v-if="rows.length" class="dataset-table-pagination">
          <ElSelect v-model="size" :aria-label="chinese ? '每页行数' : 'Page size'" append-to="#workbench-overlays">
            <ElOption v-for="value in [25, 50, 100]" :key="value" :value="value" :label="chinese ? `${value} 行 / 页` : `${value} / page`" />
          </ElSelect>
          <WorkbenchCommandHint detached :label="chinese ? '上一页' : 'Previous page'" :disabled-reason="page <= 1 ? (chinese ? '已是第一页' : 'Already on the first page') : undefined">
            <ElButton :disabled="page <= 1" :aria-label="chinese ? '上一页' : 'Previous page'" @click="page--">
              <ChevronLeft :size="15" aria-hidden="true" />
            </ElButton>
          </WorkbenchCommandHint>
          <span>{{ page }} / {{ pages }}</span>
          <WorkbenchCommandHint detached :label="chinese ? '下一页' : 'Next page'" :disabled-reason="page >= pages ? (chinese ? '已是最后一页；新增更多数据后可继续翻页' : 'Already on the last page; add more rows to continue') : undefined">
            <ElButton :disabled="page >= pages" :aria-label="chinese ? '下一页' : 'Next page'" @click="page++">
              <ChevronRight :size="15" aria-hidden="true" />
            </ElButton>
          </WorkbenchCommandHint>
        </div>
        <WorkbenchCommandHint detached anchor-class="dataset-table-save-hint" :label="chinese ? '保存数据' : 'Save data'" :disabled-reason="props.saving ? (chinese ? '正在保存，请稍候' : 'Saving changes; please wait') : !modified && !props.dirty ? (chinese ? '没有待保存的修改；编辑数据后即可保存' : 'No pending changes; edit the data to save') : undefined">
          <ElButton type="primary" :disabled="props.saving || (!modified && !props.dirty)" :loading="props.saving" data-dataset-table-save :aria-label="chinese ? '保存数据' : 'Save data'" @click="save">
            {{ props.saving ? (chinese ? '保存中' : 'Saving') : (chinese ? '保存数据' : 'Save data') }}<span v-if="modified" class="dataset-save-count" aria-hidden="true">{{ modified }}</span>
          </ElButton>
        </WorkbenchCommandHint>
      </div>
    </template>
  </section>
</template>
