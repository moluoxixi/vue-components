<script setup lang="ts">
import { ArrowRight, Eye } from '@lucide/vue'
import { computed } from 'vue'
import { createPagePreviewDataUrl } from '../../../../../features/pages'
import { templateCardTitle } from '../../../../../features/templates'
import { getBuiltInTemplateSeed } from '../../../../../project'
import { useWorkbenchController } from '../../../../composables'
import { templatesPath } from '../../../../navigation'

const controller = useWorkbenchController()
const locale = controller.workbenchLocale
const starters = ['studio-onboarding', 'element-profile', 'antd-approval', 'element-survey']
  .flatMap(id => getBuiltInTemplateSeed(id) ?? [])
const examples = computed(() => starters.map(({ surface, manifest }) => {
  const title = templateCardTitle(locale.value.t(`template.catalog.${manifest.id}.name`, manifest.displayName))
  return {
    id: manifest.id,
    title,
    adapter: manifest.adapter,
    description: locale.value.t(`template.catalog.${manifest.id}.description`, manifest.description),
    image: createPagePreviewDataUrl(surface, { title, subtitle: '' }),
  }
}))
</script>

<template>
  <section class="project-starters" aria-labelledby="project-starters-title">
    <header class="project-starters__header">
      <h2 id="project-starters-title">
        {{ locale.t('projects.explore', 'Try a template') }}
      </h2>
      <RouterLink :to="templatesPath()">
        {{ locale.t('projects.seeAll', 'All templates') }} <ArrowRight :size="15" aria-hidden="true" />
      </RouterLink>
    </header>
    <div class="management-gallery__grid">
      <RouterLink
        v-for="example in examples"
        :key="example.id"
        class="management-gallery__card project-starter"
        :to="{ path: templatesPath(), query: { preview: example.id } }"
        :aria-label="locale.t('library.previewFor', 'Preview {name}', { name: example.title })"
      >
        <span class="management-gallery__cover" :data-adapter="example.adapter" :data-template="example.id">
          <img :src="example.image" alt="" loading="lazy">
        </span>
        <strong>{{ example.title }}<Eye :size="16" aria-hidden="true" /></strong>
        <span class="project-starter__description">{{ example.description }}</span>
      </RouterLink>
    </div>
  </section>
</template>

<style scoped>
@reference "../../../../../styles/tailwind.css";

.project-manager__content:has(.project-manager__list) + .project-starters { @apply pt-4 mt-4; }
.project-starters__header, .project-starter strong { @apply flex items-center justify-between gap-2; }
.project-starters__header { @apply mb-4; }
.project-starters__header h2 {
  @apply m-0;
  font: 640 18px/1.45 var(--wb-font-display);
  color: var(--wb-text-strong);
}
.project-starters__header a {
  @apply inline-flex items-center gap-1 py-1;
  color: var(--wb-accent-text);
  font-size: 14px;
  text-decoration: none;
}
.project-starter { display: block; text-decoration: none; }
.project-starter strong {
  @apply px-4 pt-3;
  color: var(--wb-text-strong);
  font-size: 16px;
  line-height: 1.5;
}
.project-starter strong svg { color: var(--wb-muted); }
.project-starter:hover strong, .project-starter:hover strong svg { color: var(--wb-accent-text); }
.project-starter__description {
  @apply block px-4 pt-1 pb-4;
  line-height: 1.55;
  color: var(--wb-muted);
  font-size: 13px;
}
</style>
