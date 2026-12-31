<script setup lang="ts">
import type { FormSubmitValues } from '@moluoxixi/config-form-headless'
import type { ElementStressValues } from '../../../types'
import { ElementConfigForm } from '@moluoxixi/config-form-element'
import { useForm } from '@moluoxixi/config-form-headless'
import { ElButton } from 'element-plus'
import { computed, shallowRef } from 'vue'
import { createElementStressValues, elementStressFields } from '../../../services'

const form = useForm<ElementStressValues>({ fields: elementStressFields, initialValues: createElementStressValues() })
const submitted = shallowRef<FormSubmitValues<ElementStressValues>>({})
const submittedText = computed(() => JSON.stringify({
  count: elementStressFields.length,
  sample: {
    stressField1: submitted.value.stressField1,
    stressField200: submitted.value.stressField200,
  },
  submitted: Object.keys(submitted.value).length,
}, null, 2))

function submit(values: FormSubmitValues<ElementStressValues>): void {
  submitted.value = values
}
</script>

<template>
  <section class="config-form-demo__stress" data-testid="element-layout-stress">
    <div class="config-form-demo__stress-header">
      <strong>布局压测</strong>
      <span data-testid="element-layout-stress-count">{{ elementStressFields.length }} fields</span>
    </div>
    <ElementConfigForm
      :form="form"
      data-testid="element-layout-stress-form"
      :field-span="6"
      gap="12px"
      :layout-attrs="{ id: 'element-layout-stress-grid' }"
      @submit="submit"
    >
      <template #default="{ submit: submitForm }">
        <div class="config-form-demo__actions">
          <ElButton type="primary" data-testid="element-layout-stress-submit" @click="submitForm">
            提交压测
          </ElButton>
        </div>
      </template>
    </ElementConfigForm>
    <pre class="config-form-demo__preview" data-testid="element-layout-stress-preview">{{ submittedText }}</pre>
  </section>
</template>
