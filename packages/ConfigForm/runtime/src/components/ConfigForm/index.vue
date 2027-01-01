<script setup lang="ts" generic="TValues extends ConfigFormValues = ConfigFormValues">
import type { ConfigFormValues } from '@moluoxixi/config-form-headless'
import type { ConfigFormRendererEmits, ConfigFormRendererExpose, ConfigFormRendererProps } from '../../renderer'
import { getCurrentInstance, provide, useTemplateRef } from 'vue'
import { ConfigFormRenderer, createConfigFormRendererExpose } from '../../renderer'

defineOptions({ inheritAttrs: false })
const props = withDefaults(defineProps<ConfigFormRendererProps<TValues>>(), { runtime: () => ({}) })
const emit = defineEmits<ConfigFormRendererEmits<TValues>>()
provide('moluoxixi:config-form:renderer-events', { owner: getCurrentInstance(), emit })
const renderer = useTemplateRef<ConfigFormRendererExpose<TValues>>('renderer')
defineExpose(createConfigFormRendererExpose(renderer))
</script>

<template>
  <ConfigFormRenderer
    ref="renderer"
    v-bind="{ ...$attrs, ...props }"
    @variables-change="emit('variablesChange', $event)"
    @data-source-state-change="emit('dataSourceStateChange', $event)"
  >
    <template v-if="$slots.actions" #actions="scope">
      <slot name="actions" v-bind="scope" />
    </template>
    <template #default="scope">
      <slot v-bind="scope" />
    </template>
  </ConfigFormRenderer>
</template>
