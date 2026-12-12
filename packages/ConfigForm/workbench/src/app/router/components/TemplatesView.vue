<script setup lang="ts">
import type { ProjectDocument } from '@moluoxixi/config-form-model'
import type { TemplateDetails } from '../../../features/templates'
import type { ProjectTemplateCatalogEntry } from '../../../project'
import type { PreviewViewport } from '../../../studio'
import { Monitor, RotateCcw, Smartphone, Tablet } from '@lucide/vue'
import { getStudioComponentRegistry } from '@moluoxixi/config-form-studio'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import { prepareRevisionPreview } from '../..'
import WorkbenchCommandHint from '../../../components/WorkbenchCommandHint/index.vue'
import { builtInTemplateCatalogProvider, copyTemplate, createBlankTemplate, createTemplateCatalogService, downloadSourceFile, instantiateTemplateSurfacePreviewProject, serializeTemplateArchive, TEMPLATE_ARCHIVE_MAX_BYTES } from '../../../project'
import { createWorkbenchPreviewSession } from '../../../session'
import { PreviewWorkspace } from '../../components'
import { useWorkbenchController, useWorkbenchUiStore, useWorkspaceTemplates } from '../../composables'
import { pageDesignPath, templateDesignPath } from '../../navigation'
import ManagementShell from './ManagementShell.vue'
import TemplateDetailsDialog from './TemplateDetailsDialog.vue'
import { TemplateManager } from './TemplatesView/components'

const controller = useWorkbenchController()
const ui = useWorkbenchUiStore()
const router = useRouter()
const store = useWorkspaceTemplates()
const templates = shallowRef<ProjectTemplateCatalogEntry[]>([])
const loading = ref(true)
const busy = ref(false)
const busyReason = computed(() => busy.value ? controller.workbenchLocale.value.t('action.processing', 'Wait for the current operation to finish.') : undefined)
const error = ref('')
const notice = ref('')
const creationOpen = ref(false)
const creationError = ref('')
const deleteTarget = shallowRef<ProjectTemplateCatalogEntry>()
const previewTarget = shallowRef<ProjectTemplateCatalogEntry>()
const preview = createWorkbenchPreviewSession()
const previewDocument = shallowRef<ProjectDocument>()
const previewSurfaceId = ref('')
const previewViewport = ref<PreviewViewport>('desktop')
const previewPages = computed(() => {
  const document = previewDocument.value
  return document?.surfaceOrder.map(id => document.surfacesById[id]!).filter(surface => surface.kind === 'page') ?? []
})
const activePreviewPage = computed(() => {
  const session = preview.session.value
  const page = session?.instancesById[session.pageHistory.at(-1) ?? '']?.surfaceId
  return page && previewPages.value.some(surface => surface.id === page) ? page : previewSurfaceId.value
})
const devices = computed(() => [
  { id: 'desktop' as const, icon: Monitor, label: controller.workbenchLocale.value.t('canvas.desktop', 'Desktop') },
  { id: 'tablet' as const, icon: Tablet, label: controller.workbenchLocale.value.t('canvas.tablet', 'Tablet') },
  { id: 'mobile' as const, icon: Smartphone, label: controller.workbenchLocale.value.t('canvas.mobile', 'Mobile') },
])
const useReason = computed(() => busyReason.value || (previewTarget.value?.surface.kind !== 'page'
  ? controller.workbenchLocale.value.t('library.useOverlayHint', 'Add this overlay from the page manager in an existing project.')
  : undefined))
const previewError = ref('')
let disposed = false
let previewRevision = 0

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const result = await createTemplateCatalogService([store.provider, builtInTemplateCatalogProvider]).load()
    if (disposed)
      return
    templates.value = result.templates
    if (result.diagnostics.length)
      error.value = controller.workbenchLocale.value.t('library.loadPartial', 'Some templates could not be loaded. Retry to refresh the library.')
  }
  catch (reason) {
    if (!disposed)
      error.value = String(reason)
  }
  finally {
    if (!disposed)
      loading.value = false
  }
}

function nameFor(entry: ProjectTemplateCatalogEntry): string {
  return controller.workbenchLocale.value.t(`template.catalog.${entry.manifest.id}.name`, entry.manifest.displayName)
}

async function importTemplates(file: File): Promise<void> {
  if (busy.value)
    return
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    if (file.size > TEMPLATE_ARCHIVE_MAX_BYTES)
      throw new Error(controller.workbenchLocale.value.t('library.fileTooLarge', 'Template archives are limited to 5 MB.'))
    const imported = await store.importArchive(JSON.parse(await file.text()))
    await load()
    notice.value = controller.workbenchLocale.value.t('library.imported', 'Imported {count} templates as new copies.', { count: imported.length })
  }
  catch (reason) { error.value = reason instanceof Error ? reason.message : String(reason) }
  finally { busy.value = false }
}

function exportTemplates(entry?: ProjectTemplateCatalogEntry): void {
  try {
    const selected = entry ? [entry] : templates.value.filter(item => item.providerId === 'personal')
    const filename = entry ? `${entry.manifest.id}.template.json` : 'config-form-templates.json'
    downloadSourceFile({ filename, mime: 'application/json;charset=utf-8', file: { kind: 'text', language: 'json', path: filename, content: serializeTemplateArchive(selected) } })
  }
  catch (reason) { error.value = reason instanceof Error ? reason.message : String(reason) }
}

async function create(details: TemplateDetails): Promise<void> {
  if (busy.value)
    return
  busy.value = true
  creationError.value = ''
  try {
    const entry = copyTemplate(createBlankTemplate(details.adapter, details.kind), details.name)
    entry.manifest.description = details.description || details.name
    if (entry.surface.kind !== 'page')
      entry.surface.presentation.title = details.name
    await store.put(entry)
    if (disposed)
      return
    creationOpen.value = false
    await router.push(templateDesignPath(entry.manifest.id))
  }
  catch (reason) {
    creationError.value = reason instanceof Error ? reason.message : String(reason)
  }
  finally {
    busy.value = false
  }
}

async function duplicate(entry: ProjectTemplateCatalogEntry): Promise<ProjectTemplateCatalogEntry | undefined> {
  if (busy.value)
    return
  busy.value = true
  try {
    const copy = copyTemplate(entry, controller.workbenchLocale.value.t('library.copyName', '{name} copy', { name: nameFor(entry) }))
    await store.put(copy)
    if (disposed)
      return
    await load()
    return copy
  }
  catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
  finally {
    busy.value = false
  }
}

async function edit(entry: ProjectTemplateCatalogEntry): Promise<void> {
  const target = entry.providerId === 'personal' ? entry : await duplicate(entry)
  if (target && !disposed)
    await router.push(templateDesignPath(target.manifest.id))
}

async function confirmDelete(): Promise<void> {
  if (!deleteTarget.value || busy.value)
    return
  busy.value = true
  try {
    await store.remove(deleteTarget.value.manifest.id)
    deleteTarget.value = undefined
    await load()
  }
  catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
  finally {
    busy.value = false
  }
}

function selectPreviewPage(surfaceId: string): void {
  if (!previewDocument.value)
    return
  previewSurfaceId.value = surfaceId
  previewError.value = ''
  try {
    preview.accept(prepareRevisionPreview({ document: previewDocument.value, surfaceId, repositoryRevision: ++previewRevision }))
  }
  catch (reason) {
    previewError.value = reason instanceof Error ? reason.message : String(reason)
  }
}

function showPreview(entry: ProjectTemplateCatalogEntry): void {
  previewTarget.value = entry
  previewDocument.value = undefined
  preview.clear()
  previewError.value = ''
  previewViewport.value = window.innerWidth < 640 ? 'mobile' : entry.manifest.preview.preferredViewport
  try {
    const registry = getStudioComponentRegistry(entry.manifest.adapter)
    const instance = instantiateTemplateSurfacePreviewProject(entry, registry.lock)
    previewDocument.value = instance.document
    selectPreviewPage(instance.surfaceId)
  }
  catch (reason) {
    previewError.value = reason instanceof Error ? reason.message : String(reason)
  }
}

function closePreview(): void {
  previewTarget.value = undefined
  previewDocument.value = undefined
  preview.clear()
}

async function useTemplate(entry: ProjectTemplateCatalogEntry): Promise<void> {
  if (busy.value || entry.surface.kind !== 'page')
    return
  busy.value = true
  previewError.value = ''
  error.value = ''
  try {
    if (await controller.createProjectFromTemplate(entry, nameFor(entry))) {
      const project = controller.currentProject.value
      const surfaceId = controller.currentSurfaceId.value
      if (project && surfaceId)
        await router.push(pageDesignPath(project.id, surfaceId))
    }
    else if (previewTarget.value) {
      previewError.value = ui.message.value
    }
    else {
      error.value = ui.message.value
    }
  }
  finally {
    busy.value = false
  }
}

onMounted(async () => {
  await load()
  if (disposed)
    return
  const route = router.currentRoute.value
  const id = route.query.preview
  if (typeof id !== 'string')
    return
  const example = templates.value.find(entry => entry.providerId === 'built-in' && entry.manifest.id === id)
  if (example)
    showPreview(example)
  void router.replace({ query: { ...route.query, preview: undefined } })
})
onBeforeUnmount(() => {
  disposed = true
  preview.dispose()
})
</script>

<template>
  <ManagementShell :palette="ui.paletteFamily.value" :theme="ui.resolvedTheme.value">
    <TemplateManager :storage="controller.storageInfo.value" :templates="templates" :locale="controller.localeOptions.value" :loading="loading" :busy="busy" :error="error" :notice="notice" @import="importTemplates" @export="exportTemplates" @create="creationError = ''; creationOpen = true" @edit="edit" @duplicate="duplicate" @delete="deleteTarget = $event" @preview="showPreview" @use="useTemplate" @retry="load" />
    <TemplateDetailsDialog v-model="creationOpen" with-types :busy="busy" :error="creationError" :locale="controller.localeOptions.value" @confirm="create" />
    <ElDialog :model-value="Boolean(deleteTarget)" :title="controller.workbenchLocale.value.t('library.deleteTitle', 'Delete template?')" width="min(440px, calc(var(--wb-viewport-width) - 24px))" align-center append-to="#workbench-overlays" :close-on-press-escape="!busy" :show-close="!busy" @update:model-value="!busy && (deleteTarget = undefined)">
      <p>{{ controller.workbenchLocale.value.t('library.deleteHint', 'Delete {name}? Pages already created from it will keep their own copies.', { name: deleteTarget ? nameFor(deleteTarget) : '' }) }}</p>
      <template #footer>
        <WorkbenchCommandHint detached :label="controller.workbenchLocale.value.t('action.cancel', 'Cancel')" :disabled-reason="busyReason">
          <ElButton :disabled="busy" @click="deleteTarget = undefined">
            {{ controller.workbenchLocale.value.t('action.cancel', 'Cancel') }}
          </ElButton>
        </WorkbenchCommandHint><WorkbenchCommandHint detached :label="controller.workbenchLocale.value.t('action.delete', 'Delete')" :disabled-reason="busyReason">
          <ElButton type="danger" :loading="busy" :disabled="busy" @click="confirmDelete">
            {{ controller.workbenchLocale.value.t('action.delete', 'Delete') }}
          </ElButton>
        </WorkbenchCommandHint>
      </template>
    </ElDialog>
    <ElDialog
      :model-value="Boolean(previewTarget)"
      class="library-preview-dialog"
      :title="previewTarget ? nameFor(previewTarget) : ''"
      width="min(1080px, calc(var(--wb-viewport-width) - 24px))"
      align-center
      append-to="#workbench-overlays"
      destroy-on-close
      :close-on-click-modal="false"
      @update:model-value="closePreview"
    >
      <div v-if="previewTarget" class="library-preview__details">
        <p>{{ controller.workbenchLocale.value.t(`template.catalog.${previewTarget.manifest.id}.description`, previewTarget.manifest.description) }}</p>
        <div class="library-preview__tools">
          <ElSelect
            v-if="previewPages.length > 1"
            :model-value="activePreviewPage"
            :aria-label="controller.workbenchLocale.value.t('library.previewPage', 'Preview page')"
            append-to="#workbench-overlays"
            @change="selectPreviewPage"
          >
            <ElOption v-for="page in previewPages" :key="page.id" :value="page.id" :label="page.name" />
          </ElSelect>
          <div class="workbench-view-switch" role="group" :aria-label="controller.workbenchLocale.value.t('library.previewDevice', 'Preview device')">
            <WorkbenchCommandHint v-for="device in devices" :key="device.id" :label="device.label">
              <button class="topbar-icon" type="button" :aria-label="device.label" :aria-pressed="previewViewport === device.id" @click="previewViewport = device.id">
                <component :is="device.icon" :size="16" aria-hidden="true" />
              </button>
            </WorkbenchCommandHint>
          </div>
          <WorkbenchCommandHint v-if="previewDocument" :label="controller.workbenchLocale.value.t('library.previewReset', 'Reset template preview')">
            <button type="button" class="topbar-icon" :aria-label="controller.workbenchLocale.value.t('library.previewReset', 'Reset template preview')" @click="selectPreviewPage(activePreviewPage)">
              <RotateCcw :size="16" aria-hidden="true" />
            </button>
          </WorkbenchCommandHint>
        </div>
      </div>
      <ElAlert v-if="previewError || preview.error.value" :title="previewError || preview.error.value?.message" role="alert" type="error" :closable="false" />
      <div v-if="preview.compilation.value && previewTarget" class="library-preview__viewport">
        <PreviewWorkspace
          open
          :viewport="previewViewport"
          :adapter="previewTarget.manifest.adapter"
          :compilation="preview.compilation.value"
          :session="preview.session.value"
          :session-id="preview.sessionId.value"
          :revision="preview.revision.value"
          :locale="controller.localeOptions.value"
          :state="{ tone: 'live', label: '' }"
          @close="closePreview"
          @ready="preview.handleRuntimeReady"
          @mounted="preview.handleRuntimeMounted"
          @error="preview.handleRuntimeError"
          @session="preview.handleSession"
          @instance-state="preview.handleInstanceState"
        />
      </div>
      <p v-else-if="!previewError" class="library-preview__loading" role="status">
        {{ controller.workbenchLocale.value.t('template.preparingPreview', 'Preparing preview') }}
      </p>
      <template #footer>
        <ElButton @click="closePreview">
          {{ controller.workbenchLocale.value.t('action.close', 'Close') }}
        </ElButton>
        <WorkbenchCommandHint v-if="previewTarget && !previewTarget.relatedSurfaces?.length" detached :label="controller.workbenchLocale.value.t('library.customize', 'Customize')" :disabled-reason="busyReason">
          <ElButton :disabled="busy" @click="edit(previewTarget)">
            {{ previewTarget.providerId === 'personal' ? controller.workbenchLocale.value.t('library.edit', 'Edit template') : controller.workbenchLocale.value.t('library.customize', 'Customize') }}
          </ElButton>
        </WorkbenchCommandHint>
        <WorkbenchCommandHint v-if="previewTarget" detached :label="controller.workbenchLocale.value.t('library.useTemplate', 'Create project from template')" :disabled-reason="useReason">
          <ElButton type="primary" :loading="busy" :disabled="Boolean(useReason)" @click="useTemplate(previewTarget)">
            {{ controller.workbenchLocale.value.t('library.useTemplate', 'Create project from template') }}
          </ElButton>
        </WorkbenchCommandHint>
      </template>
    </ElDialog>
  </ManagementShell>
</template>

<style src="./TemplatesView/style/index.css" />
