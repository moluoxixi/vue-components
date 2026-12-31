<script setup lang="ts">
import type { FormSubmitValues } from '@moluoxixi/config-form-headless'
import type { ElementKnownValues } from '../types'
import { ElementConfigForm } from '@moluoxixi/config-form-element'
import { defineFields, useForm } from '@moluoxixi/config-form-headless'
import { ElButton, ElSwitch } from 'element-plus'
import { computed, shallowRef } from 'vue'
import { createElementKnownFields, createElementKnownValues } from '../services'
import { ElementStressScenario } from './ElementLayoutScenario/components'

type LayoutMode = 'inline' | 'grid'

const { defineField } = defineFields<ElementKnownValues>()
const layoutMode = shallowRef<LayoutMode>('inline')
const modeLabel = computed(() => layoutMode.value)
const inlineSubmitted = shallowRef<FormSubmitValues<ElementKnownValues>>({})
const gridSubmitted = shallowRef<FormSubmitValues<ElementKnownValues>>({})
const codeListenerCalls = shallowRef(0)
const inlineFields = [
  ...createElementKnownFields('element-inline', true, defineField),
  defineField({
    cellAttrs: {},
    component: ElButton,
    id: 'element-code-listener',
    props: {
      'data-testid': 'element-code-listener',
      'nativeType': 'button',
      'onClick': () => codeListenerCalls.value += 1,
      'type': 'default',
    },
    slots: { default: () => '调用代码监听器' },
    span: 24,
  }),
]
const gridFields = createElementKnownFields('element-grid', true, defineField)
const inlineForm = useForm<ElementKnownValues>({ fields: inlineFields, initialValues: createElementKnownValues('inline') })
const gridForm = useForm<ElementKnownValues>({ fields: gridFields, initialValues: createElementKnownValues('grid') })
const submittedText = computed(() => JSON.stringify({
  grid: gridSubmitted.value,
  inline: inlineSubmitted.value,
}, null, 2))

function submitInline(values: FormSubmitValues<ElementKnownValues>): void {
  inlineSubmitted.value = values
}

function submitGrid(values: FormSubmitValues<ElementKnownValues>): void {
  gridSubmitted.value = values
}
</script>

<template>
  <section class="config-form-demo__section" data-testid="element-layout-scenario">
    <div class="config-form-demo__toolbar">
      <span class="config-form-demo__mode" data-testid="element-layout-mode-label">{{ modeLabel }}</span>
      <ElSwitch
        v-model="layoutMode"
        active-text="grid"
        active-value="grid"
        data-testid="element-layout-mode-switch"
        inactive-text="inline"
        inactive-value="inline"
      />
    </div>

    <ElementConfigForm
      v-if="layoutMode === 'inline'"
      :form="inlineForm"
      data-testid="element-layout-inline"
      :field-span="12"
      inline
      :layout-attrs="{ id: 'element-layout-inline-row' }"
      @submit="submitInline"
    >
      <template #default="{ submit }">
        <div class="config-form-demo__actions">
          <ElButton type="primary" data-testid="element-layout-inline-submit" @click="submit">
            提交 inline
          </ElButton>
        </div>
      </template>
    </ElementConfigForm>

    <ElementConfigForm
      v-else
      :form="gridForm"
      data-testid="element-layout-grid-form"
      :field-span="12"
      gap="16px"
      :layout-attrs="{ id: 'element-layout-grid' }"
      @submit="submitGrid"
    >
      <template #default="{ submit }">
        <div class="config-form-demo__actions">
          <ElButton type="primary" data-testid="element-layout-grid-submit" @click="submit">
            提交 grid
          </ElButton>
        </div>
      </template>
    </ElementConfigForm>

    <pre class="config-form-demo__preview" data-testid="element-layout-preview">{{ submittedText }}</pre>
    <output data-testid="element-code-listener-count" aria-label="Code listener invocations" aria-live="polite">
      {{ codeListenerCalls }}
    </output>
    <ElementStressScenario />
  </section>
</template>
