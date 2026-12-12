<script setup lang="ts">
import type { TemplateCreationWorkspaceEmits, TemplateCreationWorkspaceProps } from '../../../features/templates'
import type {
  PreparedTemplatePreview,
  ProjectTemplateCatalogEntry,
  ProjectTemplateCategory,
  TemplateEligibilityResult,
} from '../../../project'
import type { TemplateEligibilityCacheEntry, TemplateEligibilityDisplayStatus } from './types'
import {
  AlertTriangle,
  ArrowLeft,
  File,
  Languages,
  LayoutGrid,
  LibraryBig,
  MoreHorizontal,
  PanelLeftOpen,
  Settings2,
  Sparkles,
} from '@lucide/vue'
import { createDesignerLocale } from '@moluoxixi/config-form-designer'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { loadWorkbenchAdapter } from '../../../adapters'
import ControlHint from '../../../components/ControlHint.vue'
import {
  analyzeTemplateEligibility,
  builtInTemplateCatalogProvider,
  createTemplateCatalogService,
  prepareTemplatePreview,
} from '../../../project'
import { useWorkbenchController, useWorkbenchUiStore } from '../../composables'
import { useWorkspaceTemplates } from '../../composables/use-workspace-templates'
import DesignRuntimeHostFrame from '../DesignRuntimeHostFrame/index.vue'
import SurfacePresentationFrame from '../SurfacePresentationFrame.vue'
import WorkbenchAppearancePopover from '../WorkbenchAppearancePopover.vue'
import { JsonImportPane, TemplateCatalogPanel } from './components'
import { useTemplateViewport } from './composables'

const props = defineProps<TemplateCreationWorkspaceProps>()
const emit = defineEmits<TemplateCreationWorkspaceEmits>()

const controller = useWorkbenchController()
const ui = useWorkbenchUiStore()
const locale = computed(() => createDesignerLocale(props.locale))
const templateStore = useWorkspaceTemplates()
const catalogService = createTemplateCatalogService([builtInTemplateCatalogProvider, templateStore.provider])
const catalogDrawerTrigger = useTemplateRef<{ $el?: HTMLButtonElement }>('catalogDrawerTrigger')
const drawerCatalog = useTemplateRef<{ focusSearch: () => void }>('drawerCatalog')
const inlineCatalog = useTemplateRef<{ focusSearch: () => void, focusTemplate: (id: string) => void }>('inlineCatalog')
const mobileActionsTrigger = useTemplateRef<{ $el?: HTMLButtonElement }>('mobileActionsTrigger')
const { isMedium: mediumViewport, isMobile } = useTemplateViewport()
const usesCatalogDrawer = computed(() => mediumViewport.value && !props.quickStart)
const templates = shallowRef<ProjectTemplateCatalogEntry[]>([])
const catalogDiagnostics = ref<string[]>([])
const catalogFatalError = ref('')
const catalogDrawerOpen = ref(false)
const selectedId = ref('')
const query = ref('')
const category = ref<ProjectTemplateCategory | 'all'>('all')
const providerId = ref('all')
const mobilePane = ref<'catalog' | 'details'>('catalog')
const creationMode = ref<'json' | 'template'>(props.initialMode ?? 'template')
const loadingCatalog = ref(true)
const loadingPreview = ref(false)
const submitting = ref(false)
const preview = ref<PreparedTemplatePreview>()
const previewError = ref('')
const eligibility = ref<TemplateEligibilityResult>()
const eligibilityCache = shallowRef<Record<string, TemplateEligibilityCacheEntry>>({})
let previewRequest = 0
let catalogRequest = 0
let disposed = false

const selectedTemplate = computed(() => templates.value.find(template => template.manifest.id === selectedId.value))
const previewBreakpoint = computed(() => {
  if (isMobile.value || (props.quickStart && mediumViewport.value))
    return 'mobile'
  const preferred = selectedTemplate.value?.manifest.preview.preferredViewport ?? 'desktop'
  return mediumViewport.value && preferred === 'desktop' ? 'tablet' : preferred
})
const creationSurfaceKind = computed(() => props.surfaceKind ?? selectedTemplate.value?.surface.kind ?? 'page')
const providerOptions = computed(() => [...new Set(templates.value.map(template => template.providerId))])
const mobilePaneOptions = computed(() => [
  { label: locale.value.t('template.catalog', 'Catalog'), value: 'catalog' },
  { label: locale.value.t('template.details', 'Details'), value: 'details', disabled: !selectedTemplate.value },
])
const registryContextFingerprint = computed(() => props.target === 'surface'
  ? controller.currentProject.value?.registryLock.fingerprint ?? 'missing-project-registry'
  : 'new-project')
const eligibilityStatuses = computed<Readonly<Record<string, TemplateEligibilityDisplayStatus>>>(() => (
  Object.fromEntries(templates.value.map(template => [
    template.manifest.id,
    eligibilityCache.value[eligibilityCacheKey(template.manifest.id)]?.status ?? 'pending',
  ]))
))

function templateName(template: ProjectTemplateCatalogEntry): string {
  return locale.value.t(`template.catalog.${template.manifest.id}.name`, template.manifest.displayName)
}

function templateDescription(template: ProjectTemplateCatalogEntry): string {
  return locale.value.t(`template.catalog.${template.manifest.id}.description`, template.manifest.description)
}

const filteredTemplates = computed(() => {
  const normalized = query.value.trim().toLocaleLowerCase()
  return templates.value.filter((template) => {
    if (props.surfaceKind && template.surface.kind !== props.surfaceKind)
      return false
    if (category.value !== 'all' && template.manifest.category !== category.value)
      return false
    if (providerId.value !== 'all' && template.providerId !== providerId.value)
      return false
    return !normalized || [
      templateName(template),
      templateDescription(template),
      template.providerId,
      ...template.manifest.tags,
    ].join(' ').toLocaleLowerCase().includes(normalized)
  })
})

const creationTitle = computed(() => props.quickStart
  ? locale.value.t('projects.quickForm', 'Create a form')
  : props.target === 'project'
    ? locale.value.t('template.createProject', 'Create project')
    : locale.value.t('pages.fromTemplate', 'From template'))
const createLabel = computed(() => props.quickStart
  ? locale.value.t('projects.startDesigning', 'Start designing')
  : props.target === 'project'
    ? locale.value.t('template.createProjectAction', 'Create project')
    : creationSurfaceKind.value === 'dialog'
      ? locale.value.t('pages.createDialogAction', 'Create dialog')
      : creationSurfaceKind.value === 'drawer'
        ? locale.value.t('pages.createDrawerAction', 'Create drawer')
        : locale.value.t('pages.createFormAction', 'Create page'))
const createUnavailableReason = computed(() => {
  if (loadingPreview.value || loadingCatalog.value)
    return locale.value.t('template.checkingEligibility', 'Preparing template')
  if (!selectedTemplate.value)
    return locale.value.t('template.selectRequired', 'Select a template first')
  if (previewError.value)
    return previewError.value
  if (!eligibility.value)
    return locale.value.t('template.checkingEligibility', 'Preparing template')
  return eligibility.value?.diagnostics[0]?.message
})

function selectTemplate(id: string): void {
  selectedId.value = id
}

function activateTemplate(id = selectedId.value): void {
  if (!id)
    return
  selectedId.value = id
  if (isMobile.value)
    mobilePane.value = 'details'
  else if (usesCatalogDrawer.value)
    closeCatalogDrawer()
}

function eligibilityCacheKey(templateId: string): string {
  return `${templateId}:${props.target}:${registryContextFingerprint.value}`
}

function setEligibilityStatus(
  cacheKey: string,
  request: number,
  status: TemplateEligibilityCacheEntry['status'],
): void {
  eligibilityCache.value = {
    ...eligibilityCache.value,
    [cacheKey]: { request, status },
  }
}

function clearCheckingEligibility(cacheKey: string, request: number): void {
  if (eligibilityCache.value[cacheKey]?.request !== request
    || eligibilityCache.value[cacheKey]?.status !== 'checking') {
    return
  }
  const next = { ...eligibilityCache.value }
  delete next[cacheKey]
  eligibilityCache.value = next
}

function clearFilters(): void {
  query.value = ''
  category.value = 'all'
  providerId.value = 'all'
}

function closeCatalogDrawer(): void {
  catalogDrawerOpen.value = false
}

function restoreCatalogDrawerFocus(): void {
  if (usesCatalogDrawer.value)
    void nextTick(() => catalogDrawerTrigger.value?.$el?.focus())
}

function openCatalogDrawer(): void {
  ui.closeAppearanceDrawer()
  catalogDrawerOpen.value = true
}

function showCatalog(): void {
  if (usesCatalogDrawer.value) {
    openCatalogDrawer()
    return
  }
  mobilePane.value = 'catalog'
  if (selectedId.value)
    void nextTick(() => inlineCatalog.value?.focusTemplate(selectedId.value))
  else
    void nextTick(() => inlineCatalog.value?.focusSearch())
}

function handleCatalogDrawerOpened(): void {
  drawerCatalog.value?.focusSearch()
}

function visibleCatalogDrawer(): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>('.template-catalog-drawer.el-drawer, .template-catalog-drawer .el-drawer')]
    .filter((drawer) => {
      const style = getComputedStyle(drawer)
      return style.display !== 'none'
        && style.visibility !== 'hidden'
        && drawer.getClientRects().length > 0
    })
    .at(-1)
}

function handleCatalogDrawerKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey)
    return
  const drawer = visibleCatalogDrawer()
  if (!drawer)
    return
  const focusable = [...drawer.querySelectorAll<HTMLElement>(
    'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
  )].filter((element) => {
    const style = getComputedStyle(element)
    return style.display !== 'none'
      && style.visibility !== 'hidden'
      && element.getClientRects().length > 0
      && !element.closest('[inert], [aria-hidden="true"]')
  })
  if (focusable.length === 0)
    return
  const current = document.activeElement instanceof HTMLElement
    ? document.activeElement
    : undefined
  const currentIndex = current ? focusable.indexOf(current) : -1
  const nextIndex = event.shiftKey
    ? currentIndex <= 0 ? focusable.length - 1 : currentIndex - 1
    : currentIndex < 0 || currentIndex >= focusable.length - 1 ? 0 : currentIndex + 1
  event.preventDefault()
  event.stopImmediatePropagation()
  focusable[nextIndex]?.focus()
}

function chooseMobileAction(action: 'openAppearance' | 'toggleLocale'): void {
  void nextTick(() => {
    mobileActionsTrigger.value?.$el?.focus()
    if (action === 'openAppearance') {
      catalogDrawerOpen.value = false
      ui.openAppearanceDrawer()
    }
    else {
      emit('toggleLocale')
    }
  })
}

function handleEscape(event: KeyboardEvent): void {
  if (event.key !== 'Escape')
    return
  if (submitting.value || controller.busy.value)
    return
  if (catalogDrawerOpen.value) {
    event.preventDefault()
    event.stopPropagation()
    closeCatalogDrawer()
    return
  }
  if (event.target instanceof Element && event.target.closest('#workbench-overlays'))
    return
  if (mobilePane.value === 'details' && isMobile.value) {
    event.preventDefault()
    showCatalog()
    return
  }
  if (props.canClose) {
    event.preventDefault()
    emit('close')
  }
}

function resolvePreviewCompilation() {
  return preview.value?.compilation
}

async function prepareSelectedTemplate(): Promise<void> {
  const template = selectedTemplate.value
  const request = ++previewRequest
  const cacheKey = template ? eligibilityCacheKey(template.manifest.id) : ''
  preview.value = undefined
  previewError.value = ''
  eligibility.value = undefined
  if (!template)
    return
  setEligibilityStatus(cacheKey, request, 'checking')
  loadingPreview.value = true
  try {
    const adapter = await loadWorkbenchAdapter(template.manifest.adapter)
    if (disposed || request !== previewRequest || selectedId.value !== template.manifest.id) {
      clearCheckingEligibility(cacheKey, request)
      return
    }
    eligibility.value = analyzeTemplateEligibility(template, {
      registry: adapter.registrySnapshot,
      target: props.target,
      ...(props.target === 'surface' && controller.currentProject.value
        ? { targetLock: structuredClone(controller.currentProject.value.registryLock) }
        : {}),
    })
    setEligibilityStatus(
      cacheKey,
      request,
      eligibility.value.eligible ? 'eligible' : 'ineligible',
    )
    const prepared = prepareTemplatePreview(template, adapter, props.target)
    if (disposed || request !== previewRequest || selectedId.value !== template.manifest.id)
      return
    preview.value = prepared
  }
  catch (error) {
    if (disposed || request !== previewRequest)
      return
    clearCheckingEligibility(cacheKey, request)
    previewError.value = error instanceof Error ? error.message : String(error)
  }
  finally {
    if (!disposed && request === previewRequest)
      loadingPreview.value = false
  }
}

async function createSelected(): Promise<void> {
  const template = selectedTemplate.value
  if (!template || createUnavailableReason.value || submitting.value || controller.busy.value)
    return
  submitting.value = true
  ui.clearMessage()
  try {
    const name = templateName(template)
    const created = props.target === 'project'
      ? await controller.createProjectFromTemplate(template, name)
      : await controller.createSurfaceFromTemplate(template, name)
    if (created)
      emit('created')
  }
  finally {
    submitting.value = false
  }
}

async function loadCatalog(): Promise<void> {
  const request = ++catalogRequest
  loadingCatalog.value = true
  catalogDiagnostics.value = []
  catalogFatalError.value = ''
  try {
    const result = await catalogService.load()
    if (disposed || request !== catalogRequest)
      return
    const candidates = result.templates.filter(template => !template.relatedSurfaces?.length && (props.target === 'project'
      ? template.surface.kind === 'page'
      : template.manifest.adapter === controller.currentProject.value?.registryLock.adapter))
    const adapters = await Promise.all([...new Set(candidates.map(template => template.manifest.adapter))]
      .map(async id => [id, await loadWorkbenchAdapter(id)] as const))
    if (disposed || request !== catalogRequest)
      return
    const registryByAdapter = new Map(adapters)
    templates.value = candidates.filter(template => analyzeTemplateEligibility(template, {
      registry: registryByAdapter.get(template.manifest.adapter)!.registrySnapshot,
      target: props.target,
      ...(props.target === 'surface' && controller.currentProject.value
        ? { targetLock: structuredClone(controller.currentProject.value.registryLock) }
        : {}),
    }).eligible)
    eligibilityCache.value = Object.fromEntries(templates.value.map(template => [
      eligibilityCacheKey(template.manifest.id),
      { request: 0, status: 'eligible' as const },
    ]))
    catalogDiagnostics.value = result.diagnostics.map(diagnostic => diagnostic.message)
    if (!templates.value.some(template => template.manifest.id === selectedId.value)) {
      const preferredAdapter = props.target === 'surface'
        ? controller.currentProject.value?.registryLock.adapter
        : undefined
      const starter = props.quickStart
        ? templates.value.find(template => template.providerId === 'built-in' && template.surface.graph.root.length > 0)
        : undefined
      selectedId.value = (starter
        ?? templates.value.find(template => template.manifest.adapter === preferredAdapter)
        ?? templates.value[0])?.manifest.id ?? ''
    }
  }
  catch (error) {
    if (!disposed && request === catalogRequest) {
      templates.value = []
      eligibilityCache.value = {}
      catalogFatalError.value = error instanceof Error ? error.message : String(error)
    }
  }
  finally {
    if (!disposed && request === catalogRequest)
      loadingCatalog.value = false
  }
}

watch(
  () => [selectedTemplate.value, props.surfaceKind],
  () => void prepareSelectedTemplate(),
)

watch(() => [props.target, controller.currentProject.value?.registryLock.fingerprint], () => void loadCatalog())

watch(filteredTemplates, (available) => {
  if (available.some(template => template.manifest.id === selectedId.value))
    return
  selectedId.value = available[0]?.manifest.id ?? ''
})

watch(mobilePane, (pane) => {
  if (pane === 'catalog' && isMobile.value)
    void nextTick(() => inlineCatalog.value?.focusSearch())
})

watch(creationMode, (mode) => {
  if (mode !== 'template')
    catalogDrawerOpen.value = false
})

watch(ui.appearanceDrawerOpen, (open) => {
  if (open)
    catalogDrawerOpen.value = false
})

watch(usesCatalogDrawer, (enabled) => {
  if (!enabled)
    catalogDrawerOpen.value = false
})

onMounted(async () => {
  document.addEventListener('keydown', handleEscape)
  document.addEventListener('keydown', handleCatalogDrawerKeydown, true)
  await loadCatalog()
  if (disposed)
    return
  await nextTick()
  if (!usesCatalogDrawer.value)
    inlineCatalog.value?.focusSearch()
})

onBeforeUnmount(() => {
  disposed = true
  catalogRequest += 1
  previewRequest += 1
  document.removeEventListener('keydown', handleEscape)
  document.removeEventListener('keydown', handleCatalogDrawerKeydown, true)
})
</script>

<template>
  <main
    class="template-creation-workspace"
    :class="[`is-mobile-${mobilePane}`, { 'is-json-mode': creationMode === 'json', 'is-quick-start': props.quickStart }]"
    :data-theme="ui.resolvedTheme.value"
    :data-palette="ui.paletteFamily.value"
    :aria-label="creationTitle"
  >
    <header class="template-workspace-header">
      <div class="template-workspace-heading">
        <ElButton
          v-if="props.canClose"
          native-type="button"
          text
          circle
          :disabled="submitting || controller.busy.value"
          :title="locale.t('template.backToDesigner', 'Back to Designer')"
          :aria-label="locale.t('template.backToDesigner', 'Back to Designer')"
          @click="emit('close')"
        >
          <ArrowLeft :size="18" aria-hidden="true" />
        </ElButton>
        <div>
          <h1>{{ creationTitle }}</h1>
        </div>
      </div>
      <ElSegmented
        v-model="creationMode"
        class="creation-mode-switch"
        :aria-label="locale.t('import.creationMode', 'Creation source')"
        :options="[
          { label: locale.t('template.catalog', 'Templates'), value: 'template' },
          { label: locale.t('import.title', 'JSON import'), value: 'json' },
        ]"
      />
      <div class="template-workspace-actions">
        <ElButton
          class="template-desktop-action"
          native-type="button"
          text
          circle
          :title="locale.t('locale.switch', 'Switch language')"
          :aria-label="locale.t('locale.switch', 'Switch language')"
          @click="emit('toggleLocale')"
        >
          <Languages :size="17" aria-hidden="true" />
        </ElButton>
        <WorkbenchAppearancePopover
          trigger-class="template-appearance-trigger template-desktop-action"
          :locale="locale"
          :palette-family="ui.paletteFamily.value"
          :theme-preference="ui.themePreference.value"
          @set-palette-family="ui.setPaletteFamily"
          @set-theme-preference="ui.setThemePreference"
        />
        <ElDropdown
          class="template-mobile-action-menu"
          trigger="click"
          placement="bottom-end"
          :show-timeout="0"
          :hide-timeout="0"
          append-to="#workbench-overlays"
          @command="chooseMobileAction"
        >
          <ElButton
            ref="mobileActionsTrigger"
            native-type="button"
            text
            circle
            :title="locale.t('workbench.moreActions', 'More actions')"
            :aria-label="locale.t('workbench.moreActions', 'More actions')"
          >
            <MoreHorizontal :size="18" aria-hidden="true" />
          </ElButton>
          <template #dropdown>
            <ElDropdownMenu class="template-mobile-action-popover" data-template-mobile-action-menu>
              <ElDropdownItem command="toggleLocale">
                <Languages :size="15" aria-hidden="true" />
                <span>{{ locale.t('locale.switch', 'Switch language') }}</span>
              </ElDropdownItem>
              <ElDropdownItem command="openAppearance">
                <Settings2 :size="15" aria-hidden="true" />
                <span>{{ locale.t('appearance.open', 'Open appearance settings') }}</span>
              </ElDropdownItem>
            </ElDropdownMenu>
          </template>
        </ElDropdown>
      </div>
    </header>

    <ElSegmented
      v-if="creationMode === 'template' && isMobile"
      v-model="mobilePane"
      class="template-mobile-panes"
      block
      :aria-label="locale.t('template.mobileView', 'Template workspace view')"
      :options="mobilePaneOptions"
    />

    <section v-if="creationMode === 'template'" class="template-workspace-layout">
      <nav v-if="!props.quickStart" class="template-category-rail" :aria-label="locale.t('template.categoryRail', 'Template categories')">
        <ElButton
          native-type="button"
          text
          :class="{ 'is-active': category === 'all' }"
          :aria-pressed="category === 'all'"
          @click="category = 'all'"
        >
          <LayoutGrid :size="17" aria-hidden="true" />
          <span>{{ locale.t('template.categoryAllShort', 'All') }}</span>
        </ElButton>
        <ElButton
          native-type="button"
          text
          :class="{ 'is-active': category === 'blank' }"
          :aria-pressed="category === 'blank'"
          @click="category = 'blank'"
        >
          <File :size="17" aria-hidden="true" />
          <span>{{ locale.t('template.categoryBlank', 'Blank') }}</span>
        </ElButton>
        <ElButton
          native-type="button"
          text
          :class="{ 'is-active': category === 'starter' }"
          :aria-pressed="category === 'starter'"
          @click="category = 'starter'"
        >
          <Sparkles :size="17" aria-hidden="true" />
          <span>{{ locale.t('template.categoryStarter', 'Starter') }}</span>
        </ElButton>
        <ElButton
          ref="catalogDrawerTrigger"
          data-template-catalog-open
          class="template-category-browse"
          native-type="button"
          text
          :title="locale.t('template.browse', 'Browse templates')"
          :aria-label="locale.t('template.browse', 'Browse templates')"
          @click="openCatalogDrawer"
        >
          <PanelLeftOpen :size="17" aria-hidden="true" />
          <span>{{ locale.t('template.browseShort', 'Browse') }}</span>
        </ElButton>
      </nav>

      <aside class="template-catalog-pane" :aria-label="locale.t('template.catalog', 'Catalog')">
        <TemplateCatalogPanel
          ref="inlineCatalog"
          :catalog-diagnostics="catalogDiagnostics"
          :category="category"
          :eligibility-statuses="eligibilityStatuses"
          :fatal-error="catalogFatalError"
          :filtered-templates="filteredTemplates"
          :loading="loadingCatalog"
          :locale="locale"
          :provider-id="providerId"
          :provider-options="providerOptions"
          :query="query"
          :selected-id="selectedId"
          :templates="templates"
          @clear-filters="clearFilters"
          @retry="loadCatalog"
          @select="selectTemplate"
          @show-details="activateTemplate()"
          @update:category="category = $event"
          @update:provider-id="providerId = $event"
          @update:query="query = $event"
        />
      </aside>

      <section class="template-detail-pane" :aria-label="locale.t('template.details', 'Details')">
        <template v-if="selectedTemplate">
          <header class="template-detail-header">
            <div>
              <button type="button" class="template-mobile-back" @click="showCatalog">
                <ArrowLeft :size="16" aria-hidden="true" />
                {{ locale.t('template.catalog', 'Catalog') }}
              </button>
              <h2 :title="templateName(selectedTemplate)">
                {{ templateName(selectedTemplate) }}
              </h2>
              <p :title="templateDescription(selectedTemplate)">
                {{ templateDescription(selectedTemplate) }}
              </p>
            </div>
          </header>

          <div
            v-if="eligibility && !eligibility.eligible"
            class="template-eligibility"
            :class="{ 'is-blocked': eligibility && !eligibility.eligible }"
          >
            <template v-if="eligibility">
              <AlertTriangle :size="16" aria-hidden="true" />
              <div role="alert">
                <strong>{{ locale.t('template.ineligible', 'Cannot create with this Registry') }}</strong>
                <ul>
                  <li v-for="diagnostic in eligibility.diagnostics" :key="`${diagnostic.code}:${diagnostic.path}`">
                    {{ diagnostic.message }}
                  </li>
                </ul>
                <ElButton native-type="button" text size="small" @click="showCatalog">
                  <PanelLeftOpen :size="14" aria-hidden="true" />
                  {{ locale.t('template.browse', 'Browse templates') }}
                </ElButton>
              </div>
            </template>
          </div>

          <div class="template-runtime-preview">
            <p v-if="loadingPreview" class="template-state" role="status">
              {{ locale.t('template.preparingPreview', 'Loading design') }}
            </p>
            <div v-else-if="previewError" class="template-preview-error" role="alert">
              <strong>{{ locale.t('template.previewFailed', 'Preview failed') }}</strong>
              <span>{{ previewError }}</span>
              <ElButton native-type="button" @click="prepareSelectedTemplate">
                {{ locale.t('template.retryPreview', 'Retry preview') }}
              </ElButton>
            </div>
            <SurfacePresentationFrame
              v-else-if="preview"
              :surface="selectedTemplate.surface"
              :breakpoint="previewBreakpoint"
            >
              <DesignRuntimeHostFrame
                :adapter="preview.adapter"
                :breakpoint="previewBreakpoint"
                :camera-scale="1"
                :locale="locale.locale"
                :model-value="preview.values"
                :namespace="preview.namespace"
                :resolve-compilation="resolvePreviewCompilation"
                :title="locale.t('template.previewTitle', '{name} Runtime preview', { name: templateName(selectedTemplate) })"
                variant="canvas"
                @error="previewError = $event.message"
              />
            </SurfacePresentationFrame>
          </div>

          <footer class="template-create-footer">
            <p v-if="ui.message.value" role="alert">
              {{ ui.message.value }}
            </p>
            <p v-else-if="createUnavailableReason" role="status">
              {{ createUnavailableReason }}
            </p>
            <span v-else>{{ locale.t('template.ready', 'Create a copy and continue in the designer.') }}</span>
            <ControlHint
              :reason="
                submitting || controller.busy.value
                  ? locale.t('action.busyUnavailable', 'Wait for the current operation to finish')
                  : createUnavailableReason
              "
            >
              <ElButton
                native-type="button"
                type="primary"
                :loading="submitting"
                :disabled="Boolean(createUnavailableReason) || controller.busy.value"
                @click="createSelected"
              >
                {{ createLabel }}
              </ElButton>
            </ControlHint>
          </footer>
        </template>
        <div v-else class="template-no-selection" role="status">
          <LibraryBig :size="22" aria-hidden="true" />
          <strong>{{ locale.t('template.noSelection', 'No template selected') }}</strong>
          <span>
            {{
              locale.t(
                'template.noSelectionHint',
                'Browse the catalog and choose a template to inspect its Registry requirements and Runtime preview.',
              )
            }}
          </span>
          <ElButton native-type="button" @click="showCatalog">
            <PanelLeftOpen :size="16" aria-hidden="true" />
            {{ locale.t('template.browse', 'Browse templates') }}
          </ElButton>
        </div>
      </section>
    </section>

    <ElDrawer
      v-model="catalogDrawerOpen"
      class="template-catalog-drawer"
      modal-class="template-catalog-drawer-overlay"
      direction="ltr"
      size="min(88vw, 340px)"
      append-to="#workbench-overlays"
      destroy-on-close
      :lock-scroll="true"
      :trap-focus="true"
      :close-on-click-modal="true"
      :close-on-press-escape="true"
      :show-close="true"
      :title="locale.t('template.catalog', 'Catalog')"
      :aria-label="locale.t('template.catalog', 'Catalog')"
      @closed="restoreCatalogDrawerFocus"
      @keydown.esc.capture.stop.prevent="closeCatalogDrawer"
      @opened="handleCatalogDrawerOpened"
    >
      <TemplateCatalogPanel
        ref="drawerCatalog"
        :catalog-diagnostics="catalogDiagnostics"
        :category="category"
        :eligibility-statuses="eligibilityStatuses"
        :fatal-error="catalogFatalError"
        :filtered-templates="filteredTemplates"
        :loading="loadingCatalog"
        :locale="locale"
        :provider-id="providerId"
        :provider-options="providerOptions"
        :query="query"
        :selected-id="selectedId"
        :templates="templates"
        @clear-filters="clearFilters"
        @retry="loadCatalog"
        @select="selectTemplate"
        @show-details="activateTemplate()"
        @update:category="category = $event"
        @update:provider-id="providerId = $event"
        @update:query="query = $event"
      />
    </ElDrawer>
    <JsonImportPane v-if="creationMode === 'json'" :locale="props.locale" :target="props.target" @created="emit('created')" />
  </main>
</template>
