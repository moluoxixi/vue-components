<script setup lang="ts">
import type { DesignerSelectionMode } from '@moluoxixi/config-form-designer'
import type { StudioLibraryId } from '@moluoxixi/config-form-studio'
import type { StudioLayerAction, StudioLeftPanelEmits, StudioLeftPanelProps, StudioLeftView } from '../../../studio'
import {
  Blocks,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Database,
  Files,
  GripVertical,
  History,
  Image,
  IndentDecrease,
  IndentIncrease,
  Layers3,
  LibraryBig,
  MoreHorizontal,
  Paintbrush,
  PanelRight,
  PanelsTopLeft,
  Plus,
  RotateCcw,
  Search,
  Settings2,
  Star,
} from '@lucide/vue'
import { createDesignerLocale, DesignerPalette } from '@moluoxixi/config-form-designer'
import { enabledStudioLibraries, studioComponentLibrary, studioLibraries, studioLibraryIds } from '@moluoxixi/config-form-studio'
import { ElMessageBox } from 'element-plus'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import ControlHint from '../../../components/ControlHint.vue'
import WorkbenchCommandHint from '../../../components/WorkbenchCommandHint/index.vue'
import { useMaterialPreferences } from './services/preferences'
import './style/index.css'

const props = defineProps<StudioLeftPanelProps>()

const emit = defineEmits<StudioLeftPanelEmits>()

const internalActiveView = ref<StudioLeftView>('components')
const materialQuery = ref('')
const materialFilter = ref<'all' | 'recent' | 'favorite'>('all')
const layerQuery = ref('')
const collapsedLayers = ref(new Set<string>())
const { recent, favorites, remember, toggleFavorite } = useMaterialPreferences()
const surfaceQuery = ref('')
const dataQuery = ref('')
const activeView = computed(() => props.activeView ?? internalActiveView.value)
const layerTree = useTemplateRef<HTMLElement>('layerTree')
const pageList = useTemplateRef<HTMLElement>('pageList')
const materialSearch = useTemplateRef<{ focus: () => void, $el: HTMLElement }>('materialSearch')
const layerSearch = useTemplateRef<{ focus: () => void }>('layerSearch')
const locale = computed(() => createDesignerLocale(props.locale))
const studioProject = computed(() => props.project.registryLock.adapter === 'studio')
const libraryDialogOpen = ref(false)
const libraryScope = ref<'native' | StudioLibraryId>('native')
const libraryName = computed(() => locale.value.locale === 'zh-CN' ? '组件库' : 'Component libraries')
const activeSurface = computed(() => props.project.surfacesById[props.currentSurfaceId])
const pageActionReason = computed(() => props.readonly ? locale.value.t('action.busyUnavailable', 'Wait for the current operation to finish') : undefined)
const removePageReason = computed(() => pageActionReason.value || (props.project.surfaceOrder.length === 1
  ? locale.value.t('pageManager.onlyPage', 'Create another page before deleting this one.')
  : undefined))

async function handlePageAction(command: string): Promise<void> {
  const surface = activeSurface.value
  if (!surface || props.readonly)
    return
  if (command === 'duplicate') {
    emit('surfaceAction', { type: 'surface.duplicate', surfaceId: surface.id })
  }
  else if (command === 'delete' && !removePageReason.value) {
    try {
      await ElMessageBox.confirm(locale.value.t('pageManager.deleteDescription', 'This page and its design will be removed.'), locale.value.t('pageManager.deletePrompt', 'Delete {name}?', { name: surface.name }), {
        type: 'warning',
        confirmButtonText: locale.value.t('pageManager.delete', 'Delete page'),
        cancelButtonText: locale.value.t('action.cancel', 'Cancel'),
        appendTo: '#workbench-overlays',
        closeOnClickModal: false,
      })
      emit('surfaceAction', { type: 'surface.remove', surfaceId: surface.id })
    }
    catch {
      // A dismiss leaves the current page intact.
    }
  }
}
const enabledLibraries = computed(() => {
  const enabled = new Set(enabledStudioLibraries(props.project.settings))
  for (const surface of Object.values(props.project.surfacesById)) {
    for (const node of Object.values(surface.graph.nodesById)) {
      const library = studioComponentLibrary(node.component)
      if (library)
        enabled.add(library)
    }
  }
  return [...enabled]
})
const libraryChoices = computed(() => studioLibraryIds.map(id => ({
  id,
  ...studioLibraries[id],
  count: props.materials.filter(item => studioComponentLibrary(item.key) === id).length,
})))

function addLibrary(id: StudioLibraryId): void {
  emit('addLibrary', id, () => {
    libraryScope.value = id
    materialFilter.value = 'all'
    materialQuery.value = ''
    libraryDialogOpen.value = false
  })
}

watch(enabledLibraries, (ids) => {
  if (libraryScope.value !== 'native' && !ids.includes(libraryScope.value))
    libraryScope.value = 'native'
})
const views = computed(() => [
  { icon: Blocks, id: 'components' as const, label: locale.value.t('designer.view.components', 'Components'), shortLabel: locale.value.t('designer.rail.components', 'Add') },
  { icon: Layers3, id: 'layers' as const, label: locale.value.t('designer.view.layers', 'Layers'), shortLabel: locale.value.t('designer.rail.layers', 'Layers') },
  { icon: Files, id: 'pages' as const, label: locale.value.t('designer.view.pages', 'Surfaces'), shortLabel: locale.value.t('designer.rail.pages', 'Pages') },
  { icon: Database, id: 'data' as const, label: locale.value.t('designer.view.data', 'Data'), shortLabel: locale.value.t('designer.view.data', 'Data') },
  { icon: Paintbrush, id: 'theme' as const, label: locale.value.t('designer.view.theme', 'Theme'), shortLabel: locale.value.t('designer.rail.theme', 'Theme') },
  { icon: History, id: 'history' as const, label: locale.value.t('designer.view.history', 'History'), shortLabel: locale.value.t('designer.rail.history', 'History') },
])
const historyPositions = computed(() => {
  if (!props.history)
    return []
  return [
    {
      current: props.history.position === 0,
      label: locale.value.t('history.initial', 'Earliest retained state'),
      position: 0,
      timestamp: undefined,
    },
    ...props.history.entries.map((entry, index) => ({
      current: props.history?.position === index + 1,
      label: entry.label,
      position: index + 1,
      timestamp: entry.timestamp as number | undefined,
    })),
  ].reverse()
})
const filteredMaterials = computed(() => {
  const query = materialQuery.value.trim().toLocaleLowerCase()
  const available = studioProject.value
    ? props.materials.filter(item => (studioComponentLibrary(item.key) ?? 'native') === libraryScope.value)
    : props.materials
  const source
    = materialFilter.value === 'favorite'
      ? available.filter(item => favorites.value.includes(item.key))
      : materialFilter.value === 'recent'
        ? recent.value.flatMap(key => available.filter(item => item.key === key))
        : available
  if (!query)
    return source
  return source.filter(material =>
    `${locale.value.materialTitle(material)} ${locale.value.materialCategory(material)} ${material.key}`
      .toLocaleLowerCase()
      .includes(query),
  )
})
const materialEmptyState = computed(() => {
  if (materialQuery.value.trim()) {
    return {
      title: locale.value.t('palette.noResults', 'No matching components'),
      description: locale.value.t('palette.noResultsHint', 'Try another name or clear the search.'),
    }
  }
  if (materialFilter.value === 'favorite') {
    return {
      title: locale.value.t('palette.emptyFavorites', 'No favorites yet'),
      description: locale.value.t('palette.emptyFavoritesHint', 'Use the star next to a component to keep it here.'),
    }
  }
  if (materialFilter.value === 'recent') {
    return {
      title: locale.value.t('palette.emptyRecent', 'No recently used components'),
      description: locale.value.t('palette.emptyRecentHint', 'Components you add will appear here.'),
    }
  }
  return {
    title: locale.value.t('palette.empty', 'No materials'),
    description: locale.value.t('palette.unavailable', 'This project has no available components.'),
  }
})

function recoverMaterials(): void {
  if (materialQuery.value.trim())
    materialQuery.value = ''
  else
    materialFilter.value = 'all'
  void nextTick(() => materialSearch.value?.focus())
}

function recoverLayers(): void {
  if (layerQuery.value.trim()) {
    layerQuery.value = ''
    void nextTick(() => layerSearch.value?.focus())
  }
  else {
    selectView('components')
  }
}
const materialCategories = computed(() => [
  ...new Set(filteredMaterials.value.map(material => locale.value.materialCategory(material))),
])
const surfaceGroups = computed(() => {
  const query = surfaceQuery.value.trim().toLocaleLowerCase()
  const definitions = [
    { id: 'page' as const, icon: Files, label: locale.value.t('assets.pages', 'Pages') },
    { id: 'dialog' as const, icon: PanelsTopLeft, label: locale.value.t('assets.dialogs', 'Dialogs') },
    { id: 'drawer' as const, icon: PanelRight, label: locale.value.t('assets.drawers', 'Drawers') },
  ]
  return definitions.map(group => ({
    ...group,
    items: props.project.surfaceOrder
      .map(id => props.project.surfacesById[id])
      .flatMap(surface => (surface?.kind === group.id ? [surface] : []))
      .filter(
        surface =>
          !query
          || `${surface.name} ${surface.id} ${surface.kind === 'page' ? surface.route : surface.kind}`
            .toLocaleLowerCase()
            .includes(query),
      ),
  }))
})
const visibleSurfaceIds = computed(() => surfaceGroups.value.flatMap(group => group.items.map(surface => surface!.id)),
)
const filteredDatasets = computed(() => {
  const query = dataQuery.value.trim().toLocaleLowerCase()
  return props.project.datasetOrder
    .map(id => props.project.datasetsById[id])
    .flatMap(dataset => (dataset ? [dataset] : []))
    .filter(dataset => !query || `${dataset.name} ${dataset.id}`.toLocaleLowerCase().includes(query))
})
const filteredResources = computed(() => {
  const query = dataQuery.value.trim().toLocaleLowerCase()
  return Object.values(props.project.resources)
    .filter(
      resource => !query || `${resource.name} ${resource.id} ${resource.kind}`.toLocaleLowerCase().includes(query),
    )
})
const expandedMaterialCategories = ref<string[]>([])
const visibleLayers = computed(() => {
  const query = layerQuery.value.trim().toLocaleLowerCase()
  const included = new Set<string>()
  if (query) {
    props.layers.forEach((layer, index) => {
      if (!`${layer.label} ${layer.component} ${layer.id}`.toLocaleLowerCase().includes(query))
        return
      included.add(layer.id)
      let depth = layer.depth
      for (let parentIndex = index - 1; parentIndex >= 0; parentIndex--) {
        const parent = props.layers[parentIndex]!
        if (parent.depth < depth) {
          included.add(parent.id)
          depth = parent.depth
        }
      }
    })
    return props.layers.filter(layer => included.has(layer.id))
  }
  let collapsedDepth: number | undefined
  return props.layers.filter((layer) => {
    if (collapsedDepth !== undefined && layer.depth > collapsedDepth)
      return false
    collapsedDepth = collapsedLayers.value.has(layer.id) ? layer.depth : undefined
    return true
  })
})
function hasChildren(nodeId: string): boolean {
  const index = props.layers.findIndex(layer => layer.id === nodeId)
  return index >= 0 && (props.layers[index + 1]?.depth ?? -1) > props.layers[index]!.depth
}
function toggleLayer(nodeId: string): void {
  const next = new Set(collapsedLayers.value)
  if (next.has(nodeId))
    next.delete(nodeId)
  else next.add(nodeId)
  collapsedLayers.value = next
}
function insertMaterial(key: string): void {
  emit('addMaterial', key)
}
watch(
  () => [props.project.id, props.currentSurfaceId, props.layers] as const,
  ([projectId, surfaceId, layers], previous) => {
    if (!previous || previous[0] !== projectId || previous[1] !== surfaceId)
      return
    const existing = new Set(previous[2].map(layer => layer.id))
    for (const layer of layers) {
      if (!existing.has(layer.id) && props.materials.some(material => material.key === layer.component))
        remember(layer.component)
    }
  },
)
watch(
  () => props.selectedIds,
  (ids) => {
    const next = new Set(collapsedLayers.value)
    for (const id of ids) {
      const index = props.layers.findIndex(layer => layer.id === id)
      let depth = props.layers[index]?.depth ?? 0
      for (let i = index - 1; i >= 0; i--) {
        const parent = props.layers[i]!
        if (parent.depth < depth) {
          next.delete(parent.id)
          depth = parent.depth
        }
      }
    }
    collapsedLayers.value = next
    if (ids.length === 1 && activeView.value === 'layers') {
      void nextTick(() => Array.from(layerTree.value?.querySelectorAll<HTMLElement>('[data-layer-id]') ?? [])
        .find(row => row.dataset.layerId === ids[0])
        ?.scrollIntoView({ block: 'nearest' }))
    }
  },
  { deep: true },
)

watch(
  materialCategories,
  (categories) => {
    expandedMaterialCategories.value = [...categories]
  },
  { immediate: true },
)

function historyTime(timestamp?: number): string {
  if (timestamp === undefined)
    return ''
  return new Intl.DateTimeFormat(locale.value.locale, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(timestamp))
}

function selectView(view: StudioLeftView): void {
  internalActiveView.value = view
  emit('update:activeView', view)
}

defineExpose({
  focusMaterials() {
    selectView('components')
    materialFilter.value = 'all'
    void nextTick(() => materialSearch.value?.focus())
  },
})

function handleSearchKeydown(event: Event): void {
  if (!(event instanceof KeyboardEvent) || event.isComposing || props.readonly)
    return
  if (event.key === 'Enter' && materialQuery.value.trim() && filteredMaterials.value.length === 1) {
    event.preventDefault()
    insertMaterial(filteredMaterials.value[0]!.key)
  }
  else if (event.key === 'ArrowDown') {
    const first = materialSearch.value?.$el.closest('.designer-components-panel')?.querySelector<HTMLButtonElement>('[data-material-row-key]:not([disabled])')
    if (first) {
      event.preventDefault()
      first.focus()
    }
  }
}

function openLayerContextMenu(event: MouseEvent, nodeId: string): void {
  const trigger = (event.currentTarget as HTMLElement).querySelector<HTMLButtonElement>('[data-layer-menu-trigger]')
  if (!trigger)
    return
  event.preventDefault()
  if (!props.selectedIds.includes(nodeId))
    emit('selectLayer', nodeId, 'replace')
  trigger.focus()
  trigger.click()
}

function selectViewName(view: string | number): void {
  const value = String(view) as StudioLeftView
  if (views.value.some(item => item.id === value))
    selectView(value)
}

function runLayerAction(action: StudioLayerAction, nodeId: string): void {
  const layer = props.layers.find(item => item.id === nodeId)
  const allowed = action === 'indent'
    ? layer?.canIndent
    : action === 'outdent'
      ? layer?.canOutdent
      : action === 'moveBefore' ? layer?.canMoveBefore : layer?.canMoveAfter
  if (props.readonly || !allowed)
    return
  emit('arrangeLayer', action, nodeId)
}

function hasLayerActions(layer: StudioLeftPanelProps['layers'][number]): boolean {
  return !props.readonly && (layer.canIndent || layer.canOutdent || layer.canMoveBefore || layer.canMoveAfter)
}

function focusLayerMenuTrigger(nodeId: string): void {
  void nextTick(() =>
    layerTree.value
      ?.querySelector<HTMLButtonElement>(`[data-layer-menu-trigger="${CSS.escape(nodeId)}"]`)
      ?.focus(),
  )
}

function restoreLayerMenuFocus(visible: boolean, nodeId: string): void {
  if (!visible)
    focusLayerMenuTrigger(nodeId)
}

function selectLayer(
  nodeId: string,
  event: Pick<MouseEvent | KeyboardEvent, 'ctrlKey' | 'metaKey' | 'shiftKey'>,
): void {
  const mode: DesignerSelectionMode = event.shiftKey
    ? 'range'
    : event.ctrlKey || event.metaKey ? 'toggle' : 'replace'
  emit('selectLayer', nodeId, mode)
}

// Native drag reordering for the layer tree: the drop half of the hovered
// row decides whether the node lands before or after it.
const dragLayerId = ref<string>()
const dropIndicator = ref<{ id: string, position: 'after' | 'before' }>()

function handleLayerDragStart(event: DragEvent, nodeId: string): void {
  if (props.readonly) {
    event.preventDefault()
    return
  }
  dragLayerId.value = nodeId
  event.dataTransfer?.setData('text/plain', nodeId)
  if (event.dataTransfer)
    event.dataTransfer.effectAllowed = 'move'
}

function handleLayerDragOver(event: DragEvent, nodeId: string): void {
  if (!dragLayerId.value || dragLayerId.value === nodeId)
    return
  event.preventDefault()
  if (event.dataTransfer)
    event.dataTransfer.dropEffect = 'move'
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  dropIndicator.value = {
    id: nodeId,
    position: event.clientY < rect.top + rect.height / 2 ? 'before' : 'after',
  }
}

function handleLayerDrop(event: DragEvent, nodeId: string): void {
  event.preventDefault()
  const source = dragLayerId.value
  const indicator = dropIndicator.value
  dragLayerId.value = undefined
  dropIndicator.value = undefined
  if (!source || source === nodeId || !indicator || indicator.id !== nodeId)
    return
  emit('moveLayer', source, nodeId, indicator.position)
}

function handleLayerDragEnd(): void {
  dragLayerId.value = undefined
  dropIndicator.value = undefined
}

function navigationIndex(event: KeyboardEvent, current: number, length: number): number | undefined {
  if (event.key === 'ArrowDown')
    return Math.min(length - 1, current + 1)
  if (event.key === 'ArrowUp')
    return Math.max(0, current - 1)
  if (event.key === 'Home')
    return 0
  if (event.key === 'End')
    return length - 1
  return undefined
}

function handleMaterialScrollKeydown(event: KeyboardEvent): void {
  const target = event.target
  if (!(target instanceof HTMLElement) || !target.classList.contains('el-scrollbar__wrap'))
    return
  if (event.key !== 'Home' && event.key !== 'End')
    return
  event.preventDefault()
  target.scrollTop = event.key === 'Home' ? 0 : target.scrollHeight
}

function focusItem(root: HTMLElement | null, attribute: 'layerId' | 'surfaceId', id: string): void {
  void nextTick(() => [...(root?.querySelectorAll<HTMLElement>('[tabindex]') ?? [])]
    .find(element => element.dataset[attribute] === id)
    ?.focus(),
  )
}

function handleLayerKeydown(event: KeyboardEvent, nodeId: string): void {
  if (event.currentTarget !== event.target)
    return
  if (event.altKey) {
    const action = event.key === 'ArrowUp'
      ? 'moveBefore'
      : event.key === 'ArrowDown'
        ? 'moveAfter'
        : event.key === 'ArrowRight'
          ? 'indent'
          : event.key === 'ArrowLeft' ? 'outdent' : undefined
    if (!action)
      return
    event.preventDefault()
    runLayerAction(action, nodeId)
    return
  }
  if (event.key === 'ArrowRight' && hasChildren(nodeId) && collapsedLayers.value.has(nodeId)) {
    event.preventDefault()
    toggleLayer(nodeId)
    return
  }
  if (event.key === 'ArrowLeft' && hasChildren(nodeId) && !collapsedLayers.value.has(nodeId)) {
    event.preventDefault()
    toggleLayer(nodeId)
    return
  }
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    selectLayer(nodeId, event)
    return
  }
  const current = visibleLayers.value.findIndex(layer => layer.id === nodeId)
  const next = navigationIndex(event, current, visibleLayers.value.length)
  if (next === undefined || next === current)
    return
  event.preventDefault()
  const nextId = visibleLayers.value[next]!.id
  emit('selectLayer', nextId, 'replace')
  focusItem(layerTree.value, 'layerId', nextId)
}

function handleSurfaceKeydown(event: KeyboardEvent, surfaceId: string): void {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    emit('selectSurface', surfaceId)
    return
  }
  const current = visibleSurfaceIds.value.indexOf(surfaceId)
  const next = navigationIndex(event, current, visibleSurfaceIds.value.length)
  if (next === undefined || next === current)
    return
  event.preventDefault()
  const nextId = visibleSurfaceIds.value[next]!
  emit('selectSurface', nextId)
  focusItem(pageList.value, 'surfaceId', nextId)
}
</script>

<template>
  <div class="designer-left-panel" :class="{ 'uses-external-navigation': props.externalNavigation }">
    <header class="designer-left-heading">
      <strong>{{ views.find((view) => view.id === activeView)?.label }}</strong>
      <span v-if="activeView === 'components'">{{ filteredMaterials.length }}</span>
      <span v-else-if="activeView === 'layers'">{{ visibleLayers.length }}</span>
      <span v-else-if="activeView === 'pages'">{{ props.project.surfaceOrder.length }}</span>
      <span v-else-if="activeView === 'data'">{{ props.project.datasetOrder.length + Object.keys(props.project.resources).length }}</span>
      <ControlHint v-if="activeView === 'pages'" class="studio-pages-add" :reason="props.readonly ? locale.t('action.busyUnavailable', 'Wait for the current operation to finish') : undefined">
        <button
          type="button"
          class="studio-chrome-icon"
          :aria-label="locale.t('pages.new', 'New page')"
          :title="locale.t('pages.new', 'New page')"
          :disabled="props.readonly"
          @click="emit('createPage')"
        >
          <Plus :size="17" aria-hidden="true" />
        </button>
      </ControlHint>
      <ElDropdown v-if="activeView === 'pages' && activeSurface" trigger="click" @command="handlePageAction">
        <button type="button" class="studio-chrome-icon" :aria-label="locale.t('pageManager.actions', 'Page actions')">
          <MoreHorizontal :size="17" aria-hidden="true" />
        </button>
        <template #dropdown>
          <ElDropdownMenu>
            <ElDropdownItem command="duplicate" :disabled="Boolean(pageActionReason)" :title="pageActionReason">
              <WorkbenchCommandHint :label="locale.t('pageManager.duplicate', 'Duplicate page')" :disabled-reason="pageActionReason">
                <span>{{ locale.t('pageManager.duplicate', 'Duplicate page') }}</span>
              </WorkbenchCommandHint>
            </ElDropdownItem>
            <ElDropdownItem command="delete" :disabled="Boolean(removePageReason)" :title="removePageReason">
              <WorkbenchCommandHint :label="locale.t('pageManager.delete', 'Delete page')" :disabled-reason="removePageReason">
                <span>{{ locale.t('pageManager.delete', 'Delete page') }}</span>
              </WorkbenchCommandHint>
            </ElDropdownItem>
          </ElDropdownMenu>
        </template>
      </ElDropdown>
    </header>
    <ElTabs v-if="!props.externalNavigation" class="designer-left-tabs" tab-position="left" :model-value="activeView" @tab-change="selectViewName">
      <ElTabPane v-for="view in views" :key="view.id" :name="view.id">
        <template #label>
          <span :data-designer-left-tab="view.id" :aria-label="view.label" :title="view.label">
            <component :is="view.icon" :size="18" aria-hidden="true" />
            <small aria-hidden="true">{{ view.shortLabel }}</small>
          </span>
        </template>
      </ElTabPane>
    </ElTabs>

    <div v-if="activeView === 'components'" class="designer-components-panel" :class="{ 'has-library-switcher': studioProject }">
      <ElInput
        ref="materialSearch"
        v-model="materialQuery"
        class="designer-material-search"
        clearable
        :placeholder="locale.t('palette.search', 'Search')"
        :aria-label="locale.t('palette.searchMaterials', 'Search materials')"
        @keydown="handleSearchKeydown"
      >
        <template #prefix>
          <Search :size="14" aria-hidden="true" />
        </template>
      </ElInput>
      <div v-if="studioProject" class="studio-library-switcher">
        <ElSelect v-model="libraryScope" :aria-label="locale.locale === 'zh-CN' ? '物料来源' : 'Material source'">
          <ElOption value="native" :label="locale.t('library.native', 'Built-in components')" />
          <ElOption v-for="id in enabledLibraries" :key="id" :value="id" :label="studioLibraries[id].label" />
        </ElSelect>
        <button type="button" :aria-label="libraryName" :title="libraryName" @click="libraryDialogOpen = true">
          <LibraryBig :size="16" aria-hidden="true" />
        </button>
      </div>
      <div
        class="studio-material-filters"
        role="group"
        :aria-label="locale.locale === 'zh-CN' ? '组件筛选' : 'Material filter'"
      >
        <button
          v-for="filter in ['all', 'recent', 'favorite'] as const"
          :key="filter"
          type="button"
          :aria-pressed="materialFilter === filter"
          @click="materialFilter = filter"
        >
          {{
            locale.locale === 'zh-CN'
              ? { all: '全部', recent: '最近', favorite: '收藏' }[filter]
              : { all: 'All', recent: 'Recent', favorite: 'Favorites' }[filter]
          }}
        </button>
      </div>
      <DesignerPalette
        v-if="filteredMaterials.length > 0"
        :materials="filteredMaterials"
        :form="props.form"
        :registry="props.registry"
        :readonly="props.readonly"
        :show-search="false"
        touch-grip
        @add-material="insertMaterial"
      >
        <template #content="{ getMaterialBindings, groups, materialTitle, prepareMaterialDrag }">
          <ElScrollbar class="designer-material-scrollbar" always :tabindex="0" :aria-label="locale.t('palette.browseAll', 'Browse all components')" @keydown="handleMaterialScrollKeydown">
            <ElCollapse v-model="expandedMaterialCategories" class="designer-material-groups">
              <ElCollapseItem v-for="[category, entries] in groups" :key="category" :name="category">
                <template #title>
                  <span class="designer-material-category">{{ category }}</span>
                </template>
                <div class="designer-material-list">
                  <div v-for="material in entries" :key="material.key" class="studio-material-row">
                    <ElButton
                      v-bind="getMaterialBindings(material)"
                      :data-material-row-key="material.key"
                      text
                      native-type="button"
                      class="designer-material-button"
                    >
                      <span class="mx-config-form-designer__palette-item-summary">
                        <component :is="material.icon" v-if="material.icon" :size="16" aria-hidden="true" />
                        <span v-else class="designer-material-kind" aria-hidden="true">{{
                          material.kind === 'field' ? 'F' : 'L'
                        }}</span>
                        <span class="mx-config-form-designer__palette-item-name">{{ materialTitle(material) }}</span>
                      </span>
                    </ElButton>
                    <span
                      v-if="!props.readonly"
                      class="studio-material-touch-grip"
                      :data-material-touch-grip="material.key"
                      :title="locale.locale === 'zh-CN' ? '拖到画布' : 'Drag to canvas'"
                      aria-hidden="true"
                      @pointerdown.stop="prepareMaterialDrag(material, $event)"
                    >
                      <GripVertical :size="17" />
                    </span>
                    <button
                      type="button"
                      class="studio-material-favorite"
                      :aria-pressed="favorites.includes(material.key)"
                      :aria-label="`${locale.locale === 'zh-CN' ? '收藏' : 'Favorite'} ${materialTitle(material)}`"
                      @click="toggleFavorite(material.key)"
                    >
                      <Star :size="16" :fill="favorites.includes(material.key) ? 'currentColor' : 'none'" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </ElCollapseItem>
            </ElCollapse>
          </ElScrollbar>
        </template>
      </DesignerPalette>
      <div v-else class="studio-panel-empty" role="status">
        <Search v-if="materialQuery.trim()" :size="26" aria-hidden="true" />
        <Star v-else-if="materialFilter === 'favorite'" :size="26" aria-hidden="true" />
        <History v-else-if="materialFilter === 'recent'" :size="26" aria-hidden="true" />
        <Blocks v-else :size="26" aria-hidden="true" />
        <strong>{{ materialEmptyState.title }}</strong>
        <p>{{ materialEmptyState.description }}</p>
        <ElButton v-if="materialQuery.trim() || materialFilter !== 'all'" native-type="button" @click="recoverMaterials">
          {{ materialQuery.trim() ? locale.t('palette.clearSearch', 'Clear search') : locale.t('palette.browseAll', 'Browse all components') }}
        </ElButton>
      </div>
      <p class="studio-material-hint">
        {{ locale.t('palette.insertHint', 'Click to add · Drag to place') }}
      </p>
    </div>

    <ElScrollbar v-else-if="activeView === 'layers'" class="designer-layers-scrollbar">
      <ElInput
        ref="layerSearch"
        v-model="layerQuery"
        class="designer-material-search"
        clearable
        :aria-label="locale.locale === 'zh-CN' ? '搜索图层' : 'Search layers'"
        :placeholder="locale.locale === 'zh-CN' ? '搜索图层…' : 'Search layers…'"
      >
        <template #prefix>
          <Search :size="14" />
        </template>
      </ElInput>
      <div ref="layerTree" class="designer-layers" role="tree" :aria-label="locale.t('layer.tree', 'Page layers')">
        <div
          v-for="(layer, index) in visibleLayers"
          :key="layer.id"
          role="treeitem"
          :aria-level="layer.depth + 1"
          :aria-selected="props.selectedIds.includes(layer.id)"
          :aria-expanded="hasChildren(layer.id) ? !collapsedLayers.has(layer.id) : undefined"
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight"
          :data-layer-id="layer.id"
          :tabindex="props.selectedIds[0] === layer.id || (props.selectedIds.length === 0 && index === 0) ? 0 : -1"
          :class="{
            'is-selected': props.selectedIds.includes(layer.id),
            'is-dragging': dragLayerId === layer.id,
            'is-drop-before': dropIndicator?.id === layer.id && dropIndicator.position === 'before',
            'is-drop-after': dropIndicator?.id === layer.id && dropIndicator.position === 'after',
          }"
          :draggable="!props.readonly"
          @keydown="handleLayerKeydown($event, layer.id)"
          @contextmenu="openLayerContextMenu($event, layer.id)"
          @dragstart="handleLayerDragStart($event, layer.id)"
          @dragover="handleLayerDragOver($event, layer.id)"
          @drop="handleLayerDrop($event, layer.id)"
          @dragend="handleLayerDragEnd"
        >
          <ElButton
            text
            native-type="button"
            tabindex="-1"
            class="designer-layer-select"
            :style="{ '--layer-depth': layer.depth }"
            :title="layer.label"
            @click="selectLayer(layer.id, $event)"
          >
            <span v-if="hasChildren(layer.id)" class="studio-layer-disclosure" @click.stop="toggleLayer(layer.id)"><ChevronRight v-if="collapsedLayers.has(layer.id)" :size="13" /><ChevronDown v-else :size="13" /></span><Layers3 v-else :size="13" aria-hidden="true" />
            <span>{{ layer.label }}</span>
          </ElButton>
          <div class="designer-layer-actions">
            <ElDropdown
              v-if="hasLayerActions(layer)"
              trigger="click"
              placement="bottom-end"
              :show-timeout="0"
              :hide-timeout="0"
              append-to="#workbench-overlays"
              @command="runLayerAction($event, layer.id)"
              @visible-change="restoreLayerMenuFocus($event, layer.id)"
            >
              <ElButton
                text
                native-type="button"
                class="designer-layer-menu-trigger"
                :data-layer-menu-trigger="layer.id"
                :tabindex="props.selectedIds.includes(layer.id) ? 0 : -1"
                :aria-label="locale.t('layer.arrange', 'Arrange {name}', { name: layer.label })"
                :title="locale.t('layer.arrange', 'Arrange {name}', { name: layer.label })"
              >
                <MoreHorizontal :size="14" aria-hidden="true" />
              </ElButton>
              <template #dropdown>
                <ElDropdownMenu
                  class="designer-layer-menu"
                  data-layer-action-menu
                  @keydown.capture.esc="focusLayerMenuTrigger(layer.id)"
                >
                  <ElDropdownItem v-if="layer.canMoveBefore" command="moveBefore">
                    <ChevronUp :size="14" aria-hidden="true" /><span>{{ locale.t('layer.moveUp', 'Move up') }}</span>
                  </ElDropdownItem>
                  <ElDropdownItem v-if="layer.canMoveAfter" command="moveAfter">
                    <ChevronDown :size="14" aria-hidden="true" /><span>{{
                      locale.t('layer.moveDown', 'Move down')
                    }}</span>
                  </ElDropdownItem>
                  <ElDropdownItem v-if="layer.canIndent" command="indent">
                    <IndentIncrease :size="14" aria-hidden="true" /><span>{{
                      locale.t('layer.indent', 'Indent')
                    }}</span>
                  </ElDropdownItem>
                  <ElDropdownItem v-if="layer.canOutdent" command="outdent">
                    <IndentDecrease :size="14" aria-hidden="true" /><span>{{
                      locale.t('layer.outdent', 'Outdent')
                    }}</span>
                  </ElDropdownItem>
                </ElDropdownMenu>
              </template>
            </ElDropdown>
          </div>
        </div>
      </div>
      <div v-if="!visibleLayers.length" class="studio-panel-empty" role="status">
        <Search v-if="layerQuery.trim()" :size="26" aria-hidden="true" />
        <Layers3 v-else :size="26" aria-hidden="true" />
        <strong>{{ layerQuery.trim() ? locale.t('layer.noResults', 'No matching layers') : locale.t('layer.empty', 'No layers yet') }}</strong>
        <p>{{ layerQuery.trim() ? locale.t('layer.noResultsHint', 'Try another name or clear the search.') : locale.t('layer.emptyHint', 'Add a component to start building this page.') }}</p>
        <ElButton native-type="button" @click="recoverLayers">
          {{ layerQuery.trim() ? locale.t('palette.clearSearch', 'Clear search') : locale.t('palette.browseAll', 'Browse all components') }}
        </ElButton>
      </div>
    </ElScrollbar>

    <div v-else-if="activeView === 'pages'" class="designer-pages-panel">
      <ElInput
        v-model="surfaceQuery"
        class="designer-asset-search"
        clearable
        :placeholder="locale.t('pageManager.search', 'Search pages')"
        :aria-label="locale.t('pageManager.search', 'Search pages')"
      >
        <template #prefix>
          <Search :size="14" aria-hidden="true" />
        </template>
      </ElInput>
      <ElScrollbar>
        <nav ref="pageList" class="designer-pages" :aria-label="locale.t('assets.project', 'Project assets')">
          <section
            v-for="group in surfaceGroups"
            :key="group.id"
            class="designer-asset-group"
            :aria-labelledby="`asset-group-${group.id}`"
          >
            <header :id="`asset-group-${group.id}`">
              <component :is="group.icon" :size="13" aria-hidden="true" />
              <strong>{{ group.label }}</strong>
              <span>{{ group.items.length }}</span>
            </header>
            <div role="listbox" :aria-label="group.label">
              <ElButton
                v-for="surface in group.items"
                :key="surface.id"
                text
                native-type="button"
                role="option"
                :aria-selected="surface.id === props.currentSurfaceId"
                :aria-current="surface.id === props.currentSurfaceId ? 'page' : undefined"
                :data-surface-id="surface.id"
                :tabindex="surface.id === props.currentSurfaceId ? 0 : -1"
                :class="{ 'is-current': surface.id === props.currentSurfaceId }"
                @click="emit('selectSurface', surface.id)"
                @keydown="handleSurfaceKeydown($event, surface.id)"
              >
                <component :is="group.icon" :size="14" aria-hidden="true" />
                <span>{{ surface.name }}</span>
                <small>{{ surface.kind === 'page' ? surface.route : surface.kind }}</small>
              </ElButton>
              <p v-if="group.items.length === 0">
                {{ locale.t('assets.emptyGroup', 'No matching assets') }}
              </p>
            </div>
          </section>
        </nav>
      </ElScrollbar>
      <ElButton native-type="button" class="manage-pages-button" @click="emit('manageSurfaces')">
        <Settings2 :size="14" aria-hidden="true" />
        {{ locale.t('pages.manage', 'Manage pages') }}
      </ElButton>
    </div>

    <div v-else-if="activeView === 'data'" class="designer-pages-panel designer-data-panel">
      <ElInput
        v-model="dataQuery"
        class="designer-asset-search"
        clearable
        :placeholder="locale.t('data.search', 'Search datasets and resources')"
        :aria-label="locale.t('data.search', 'Search datasets and resources')"
      >
        <template #prefix>
          <Search :size="14" aria-hidden="true" />
        </template>
      </ElInput>
      <ElScrollbar always>
        <nav class="designer-pages" :aria-label="locale.t('designer.view.data', 'Data')">
          <section class="designer-asset-group" aria-labelledby="asset-group-dataset">
            <header id="asset-group-dataset">
              <Database :size="13" aria-hidden="true" /><strong>{{ locale.t('assets.datasets', 'Datasets') }}</strong><span>{{ filteredDatasets.length }}</span>
            </header>
            <ul>
              <li v-for="dataset in filteredDatasets" :key="dataset.id">
                <ElButton
                  text
                  native-type="button"
                  :aria-label="locale.t('assets.openDataset', 'Open dataset {name}', { name: dataset.name })"
                  :title="dataset.name"
                  @click="emit('manageAssets', 'dataset', dataset.id)"
                >
                  <Database :size="13" aria-hidden="true" /><span>{{ dataset.name }}</span><small>{{ locale.t('data.rowCount', '{count} rows', { count: dataset.rows.length }) }}</small>
                </ElButton>
              </li>
            </ul>
            <p v-if="filteredDatasets.length === 0">
              {{ dataQuery.trim() ? locale.t('assets.emptyGroup', 'No matching assets') : locale.t('assets.emptyDatasets', 'No datasets yet') }}
            </p>
          </section>
          <section class="designer-asset-group" aria-labelledby="asset-group-resource">
            <header id="asset-group-resource">
              <Image :size="13" aria-hidden="true" /><strong>{{ locale.t('assets.resources', 'Resources') }}</strong><span>{{ filteredResources.length }}</span>
            </header>
            <ul>
              <li v-for="resource in filteredResources" :key="resource.id">
                <ElButton
                  text
                  native-type="button"
                  :aria-label="locale.t('assets.openResource', 'Open resource {name}', { name: resource.name })"
                  :title="resource.name"
                  @click="emit('manageAssets', 'resource', resource.id)"
                >
                  <Image :size="13" aria-hidden="true" /><span>{{ resource.name }}</span><small>{{ resource.kind === 'url' ? locale.t('assets.urlResourceType', 'URL') : locale.t('assets.fileResourceType', 'File') }}</small>
                </ElButton>
              </li>
            </ul>
            <p v-if="filteredResources.length === 0">
              {{ dataQuery.trim() ? locale.t('assets.emptyGroup', 'No matching assets') : locale.t('assets.emptyResources', 'No resources yet') }}
            </p>
          </section>
        </nav>
      </ElScrollbar>
      <div class="designer-data-actions">
        <ElButton native-type="button" class="manage-data-button" @click="emit('manageAssets')">
          <Plus :size="14" aria-hidden="true" />{{ locale.t('data.quickEdit', 'Quick edit') }}
        </ElButton>
        <ElButton native-type="button" type="primary" class="manage-data-button" @click="emit('openDataManagement')">
          <Database :size="14" aria-hidden="true" />{{ locale.t('assets.manage', 'Manage data') }}
        </ElButton>
      </div>
    </div>

    <div v-else-if="activeView === 'theme'" class="designer-theme-panel">
      <slot name="theme" />
    </div>

    <div v-else class="designer-history-panel">
      <div class="designer-history-header">
        <strong>{{ locale.t('history.title', 'Local history') }}</strong>
        <small>{{
          locale.t('history.position', '{current} of {total}', {
            current: props.history?.position ?? 0,
            total: props.history?.entries.length ?? 0,
          })
        }}</small>
      </div>
      <ElScrollbar v-if="historyPositions.length > 0">
        <ol class="designer-history-list" :aria-label="locale.t('history.timeline', 'Operation history')">
          <li v-for="item in historyPositions" :key="item.position" :class="{ 'is-current': item.current }">
            <ElButton
              text
              native-type="button"
              :aria-current="item.current ? 'step' : undefined"
              :disabled="item.current || props.readonly"
              @click="emit('jumpHistory', item.position)"
            >
              <span class="designer-history-marker">
                <Check v-if="item.current" :size="12" aria-hidden="true" />
                <RotateCcw v-else :size="12" aria-hidden="true" />
              </span>
              <span class="designer-history-copy">
                <strong>{{ item.label }}</strong>
                <small v-if="item.timestamp">{{ historyTime(item.timestamp) }}</small>
              </span>
            </ElButton>
          </li>
        </ol>
      </ElScrollbar>
      <ElEmpty
        v-else
        class="designer-history-empty"
        :description="locale.t('history.empty', 'No local operations yet.')"
        :image-size="42"
      />
      <p class="designer-history-limit">
        {{ locale.t('history.limit', 'Keeps the latest {count} operations', { count: props.history?.limit ?? 0 }) }}
      </p>
    </div>
    <ElDialog
      v-if="studioProject"
      v-model="libraryDialogOpen"
      :title="libraryName"
      width="min(500px, calc(var(--wb-viewport-width) - 32px))"
      append-to="#workbench-overlays"
    >
      <ul class="studio-library-list">
        <li v-for="library in libraryChoices" :key="library.id">
          <div>
            <strong>{{ library.label }}</strong>
            <p>{{ library.count }} {{ locale.locale === 'zh-CN' ? '个已识别组件' : 'recognized components' }}</p>
            <a :href="library.docs" target="_blank" rel="noopener">{{ locale.locale === 'zh-CN' ? '组件文档' : 'Component docs' }}</a>
          </div>
          <span v-if="enabledLibraries.includes(library.id)" class="studio-library-added"><Check :size="15" />{{ locale.locale === 'zh-CN' ? '已导入' : 'Imported' }}</span>
          <ControlHint v-else :reason="props.readonly ? locale.t('action.busyUnavailable', 'Wait for the current operation to finish') : undefined">
            <ElButton
              native-type="button"
              :disabled="props.readonly"
              :aria-label="`${locale.locale === 'zh-CN' ? '导入' : 'Import'} ${library.label}`"
              @click="addLibrary(library.id)"
            >
              {{ locale.locale === 'zh-CN' ? '导入' : 'Import' }}
            </ElButton>
          </ControlHint>
        </li>
      </ul>
    </ElDialog>
  </div>
</template>
