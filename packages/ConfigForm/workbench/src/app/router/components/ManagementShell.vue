<script setup lang="ts">
import { Languages, Settings2 } from '@lucide/vue'
import { WorkbenchAppearancePopover, WorkspaceStatus } from '../..'
import StudioMark from '../../../components/StudioMark.vue'
import WorkbenchCommandHint from '../../../components/WorkbenchCommandHint/index.vue'
import { useWorkbenchController, useWorkbenchUiStore } from '../../composables'
import { projectsPath, templatesPath } from '../../navigation'

const props = defineProps<{
  palette: string
  theme: string
}>()
const controller = useWorkbenchController()
const ui = useWorkbenchUiStore()
</script>

<template>
  <div class="management-shell" :data-palette="props.palette" :data-theme="props.theme">
    <header class="management-topbar">
      <div class="management-topbar__context">
        <RouterLink class="management-topbar__brand" :to="projectsPath()" :aria-label="controller.workbenchLocale.value.t('workbench.home', 'ConfigForm home')">
          <StudioMark />
          <span>configForm</span>
        </RouterLink>
        <nav class="management-navigation" :aria-label="controller.workbenchLocale.value.t('management.navigation', 'Workspace navigation')">
          <RouterLink :to="projectsPath()" :class="{ 'is-current': $route.path.startsWith('/projects') }" :aria-label="controller.workbenchLocale.value.t('management.projects', 'Project management')">
            {{ controller.workbenchLocale.value.t('management.projectsShort', 'Projects') }}
          </RouterLink>
          <RouterLink :to="templatesPath()" :class="{ 'is-current': $route.path.startsWith('/templates') }" :aria-label="controller.workbenchLocale.value.t('management.templates', 'Template management')">
            {{ controller.workbenchLocale.value.t('management.templatesShort', 'Templates') }}
          </RouterLink>
        </nav>
      </div>
      <div class="management-navigation__tools">
        <WorkspaceStatus v-if="controller.storageInfo" :storage="controller.storageInfo.value" :locale="ui.localeId.value" />
        <WorkbenchCommandHint :label="controller.workbenchLocale.value.t('locale.switch', 'Switch language')">
          <button class="topbar-icon" type="button" :aria-label="controller.workbenchLocale.value.t('locale.switch', 'Switch language')" @click="ui.toggleLocale">
            <Languages :size="16" aria-hidden="true" />
          </button>
        </WorkbenchCommandHint>
        <WorkbenchAppearancePopover trigger-class="management-navigation__appearance-desktop" :locale="controller.localeOptions.value" :palette-family="ui.paletteFamily.value" :theme-preference="ui.themePreference.value" @set-palette-family="ui.setPaletteFamily" @set-theme-preference="ui.setThemePreference" />
        <WorkbenchCommandHint :label="controller.workbenchLocale.value.t('appearance.open', 'Open appearance settings')">
          <button class="topbar-icon management-navigation__appearance-mobile" type="button" :aria-label="controller.workbenchLocale.value.t('appearance.open', 'Open appearance settings')" @click="ui.openAppearanceDrawer">
            <Settings2 :size="16" aria-hidden="true" />
          </button>
        </WorkbenchCommandHint>
      </div>
    </header>
    <div class="management-shell__content">
      <slot />
    </div>
  </div>
</template>
