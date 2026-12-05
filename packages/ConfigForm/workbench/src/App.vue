<script setup lang="ts">
import type { DesignerLocaleOptions } from '@moluoxixi/config-form-designer'
import { defineAsyncComponent } from 'vue'
import { provideWorkbenchController, useWorkbenchRouteSync, WorkbenchAppearanceDrawer } from './app'

const props = defineProps<{
  locale?: DesignerLocaleOptions
}>()

const WorkspaceStorageDialog = defineAsyncComponent(() =>
  import('./app/components/WorkspaceStorageDialog').then(module => module.WorkspaceStorageDialog),
)

const { controller, ui, storage } = provideWorkbenchController(props)

// The URL owns the open project and Surface, so the workspace and the route stay
// in sync instead of a local view flag.
useWorkbenchRouteSync({ controller, ui })
</script>

<template>
  <RouterView />
  <WorkspaceStorageDialog v-if="storage?.settingsOpen.value" />
  <WorkbenchAppearanceDrawer
    :open="ui.appearanceDrawerOpen.value"
    :locale="controller.localeOptions.value"
    :agent-approval-mode="ui.agentApprovalMode.value"
    :palette-family="ui.paletteFamily.value"
    :theme-preference="ui.themePreference.value"
    @close="ui.closeAppearanceDrawer"
    @set-agent-approval-mode="ui.setAgentApprovalMode"
    @set-palette-family="ui.setPaletteFamily"
    @set-theme-preference="ui.setThemePreference"
  />
</template>
