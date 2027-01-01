<script setup lang="ts">
import type { FormSubmitValues } from '@moluoxixi/config-form-headless'
import type { AntdKnownValues } from '../types'
import { AntdConfigForm } from '@moluoxixi/config-form-antd-vue'
import { defineFields, useForm } from '@moluoxixi/config-form-headless'
import { Button as AButton, Switch as ASwitch } from 'ant-design-vue'
import { computed, shallowRef } from 'vue'
import { createAntdKnownFields, createAntdKnownValues } from '../services'

const { defineField } = defineFields<AntdKnownValues>()
const gridMode = shallowRef(false)
const modeLabel = computed(() => gridMode.value ? 'grid' : 'inline')
const inlineSubmitted = shallowRef<FormSubmitValues<AntdKnownValues>>({})
const gridSubmitted = shallowRef<FormSubmitValues<AntdKnownValues>>({})
const inlineFields = createAntdKnownFields('antd-inline', true, defineField)
const gridFields = createAntdKnownFields('antd-grid', true, defineField)
const inlineForm = useForm<AntdKnownValues>({ fields: inlineFields, initialValues: createAntdKnownValues('inline') })
const gridForm = useForm<AntdKnownValues>({ fields: gridFields, initialValues: createAntdKnownValues('grid') })
const submittedText = computed(() => JSON.stringify({
  grid: gridSubmitted.value,
  inline: inlineSubmitted.value,
}, null, 2))

function submitInline(values: FormSubmitValues<AntdKnownValues>): void {
  inlineSubmitted.value = values
}

function submitGrid(values: FormSubmitValues<AntdKnownValues>): void {
  gridSubmitted.value = values
}
</script>

<template>
  <section class="config-form-demo__section" data-testid="antd-layout-scenario">
    <div class="config-form-demo__toolbar">
      <span class="config-form-demo__mode" data-testid="antd-layout-mode-label">{{ modeLabel }}</span>
      <ASwitch
        v-model:checked="gridMode"
        checked-children="grid"
        data-testid="antd-layout-mode-switch"
        un-checked-children="inline"
      />
    </div>

    <AntdConfigForm
      v-if="!gridMode"
      :form="inlineForm"
      data-testid="antd-layout-inline"
      :field-span="12"
      inline
      :layout-attrs="{ id: 'antd-layout-inline-row' }"
      @submit="submitInline"
    >
      <template #default="{ submit }">
        <div class="config-form-demo__actions">
          <AButton type="primary" data-testid="antd-layout-inline-submit" @click="submit">
            提交 inline
          </AButton>
        </div>
      </template>
    </AntdConfigForm>

    <AntdConfigForm
      v-else
      :form="gridForm"
      data-testid="antd-layout-grid-form"
      :field-span="12"
      gap="16px"
      :layout-attrs="{ id: 'antd-layout-grid' }"
      @submit="submitGrid"
    >
      <template #default="{ submit }">
        <div class="config-form-demo__actions">
          <AButton type="primary" data-testid="antd-layout-grid-submit" @click="submit">
            提交 grid
          </AButton>
        </div>
      </template>
    </AntdConfigForm>

    <pre class="config-form-demo__preview" data-testid="antd-layout-preview">{{ submittedText }}</pre>
  </section>
</template>
