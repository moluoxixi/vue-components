<script setup lang="ts">
import { FolderKanban, Languages, LibraryBig, PanelsTopLeft, Settings2 } from '@lucide/vue'
import { WorkbenchAppearancePopover, WorkspaceStatus } from '../..'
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
    <nav class="management-navigation workbench-rail" :aria-label="controller.workbenchLocale.value.t('management.navigation', 'Workspace navigation')">
      <WorkbenchCommandHint :label="controller.workbenchLocale.value.t('workbench.home', 'ConfigForm home')">
        <RouterLink class="workbench-rail__button workbench-rail__brand" :to="projectsPath()" :aria-label="controller.workbenchLocale.value.t('workbench.home', 'ConfigForm home')">
          <PanelsTopLeft :size="19" aria-hidden="true" />
        </RouterLink>
      </WorkbenchCommandHint>
      <div class="workbench-rail__views">
        <WorkbenchCommandHint :label="controller.workbenchLocale.value.t('management.projects', 'Project management')">
          <RouterLink class="workbench-rail__button" :to="projectsPath()" :aria-current="$route.path.startsWith('/projects') ? 'page' : undefined" :aria-label="controller.workbenchLocale.value.t('management.projects', 'Project management')">
            <FolderKanban :size="18" aria-hidden="true" />
          </RouterLink>
        </WorkbenchCommandHint>
        <WorkbenchCommandHint :label="controller.workbenchLocale.value.t('management.templates', 'Template management')">
          <RouterLink class="workbench-rail__button" :to="templatesPath()" :aria-current="$route.path.startsWith('/templates') ? 'page' : undefined" :aria-label="controller.workbenchLocale.value.t('management.templates', 'Template management')">
            <LibraryBig :size="18" aria-hidden="true" />
          </RouterLink>
        </WorkbenchCommandHint>
      </div>
      <div class="workbench-rail__footer">
        <span class="workbench-rail__avatar" role="img" :aria-label="controller.workbenchLocale.value.t('workbench.localUser', 'Local user')">U</span>
      </div>
    </nav>
    <header class="management-topbar">
      <div class="management-topbar__context">
        <strong>ConfigForm</strong>
        <span aria-hidden="true">/</span>
        <span>{{ $route.path.startsWith('/templates') ? controller.workbenchLocale.value.t('management.templatesShort', 'Templates') : controller.workbenchLocale.value.t('management.projectsShort', 'Projects') }}</span>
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
