<script setup lang="ts" generic="TValues extends ConfigFormValues = ConfigFormValues">
import type { ConfigFormValues, FormRendererOptions } from '@moluoxixi/config-form-headless'
import type { ConfigFormRendererEmits, ConfigFormRendererExpose, ConfigFormRendererNode, ConfigFormRendererProps } from './types'
import { computed, defineComponent, nextTick, useAttrs, useId, useTemplateRef, watch } from 'vue'
import { createFormRuntime, projectRuntimeFields } from '../runtime'
import {
  useDesignInteractionGuard,
  useRendererDataLifecycle,
  useRendererLayout,
  useRuntimeEditorBridge,
} from './composables'
import { createRendererBindingService } from './services/binding'
import { createComponentListenerService } from './services/component-listeners'
import { createRendererPipeline } from './services/renderer-pipeline'
import { createBem } from './services/rendering'

defineOptions({
  name: 'ConfigFormRenderer',
  inheritAttrs: false,
})

const props = withDefaults(defineProps<ConfigFormRendererProps<TValues>>(), {
  cellAttrs: () => ({}),
  columns: 24,
  defaultTrigger: 'update:modelValue',
  defaultValueProp: 'modelValue',
  fieldSpan: 24,
  formAttrs: () => ({}),
  density: 'comfortable',
  errorSummary: false,
  errorSummaryLabel: 'Please review the following fields',
  focusFirstError: true,
  loadingText: 'Loading…',
  validatingText: 'Validating…',
  labelPosition: 'left',
  mode: 'preview',
  namespace: 'mx-config-form',
  layoutAttrs: () => ({}),
})

const emit = defineEmits<ConfigFormRendererEmits<TValues>>()
const attrs = useAttrs()
const formRef = useTemplateRef<HTMLFormElement>('formRef')
const formId = useId()

const dataLifecycle = useRendererDataLifecycle({ props, emit })
const runtime = computed(() => props.runtime && createFormRuntime({
  ...props.runtime,
  components: { ...props.runtime.components, ...props.components },
}))
const fields = computed(() => {
  const nodes = props.form.fields.value as ConfigFormRendererNode<TValues>[]
  return runtime.value ? projectRuntimeFields(nodes, runtime.value) : nodes
})
const listeners: FormRendererOptions<TValues> = {
  onChange: values => emit('change', values),
  onError: errors => emit('error', errors),
  onErrorsChange: errors => emit('errorsChange', errors),
  onFieldChange: payload => emit('fieldChange', payload),
  onMetaChange: meta => emit('metaChange', meta),
  onSubmit: values => emit('submit', values),
}
const validationIssues = computed(() => props.form.issues.value)
const meta = computed(() => props.form.meta.value)
const actions = computed(() => ({
  meta: meta.value,
  model: props.form.values.value,
  resetForm: () => props.form.resetForm(),
  submit,
  validating: props.form.isValidating.value,
}))

function revealInstance(instanceKey: string): void {
  const target = Array.from(formRef.value?.querySelectorAll<HTMLElement>('[data-instance-key]') ?? []).find(
    element => element.dataset.instanceKey === instanceKey,
  )
  target?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  target
    ?.querySelector<HTMLElement>(
      'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex="0"]',
    )
    ?.focus({ preventScroll: true })
}

function scrollToFirstError(): void {
  const first = validationIssues.value[0]
  if (first)
    revealInstance(first.instanceKey)
}

async function submit(): Promise<boolean> {
  const result = await props.form.handleSubmit()()
  if (props.focusFirstError && validationIssues.value.length > 0) {
    await nextTick()
    scrollToFirstError()
  }
  return result
}
const editorBridge = useRuntimeEditorBridge({ props })
const designGuard = useDesignInteractionGuard({
  formRef,
  mode: () => props.mode,
})
const componentListeners = createComponentListenerService({
  mode: () => props.mode,
})
const binding = createRendererBindingService(props)
const { activePresentationLayout, responsiveLabelWidths, responsiveLayouts } = useRendererLayout(props)
const bem = createBem(() => props.namespace)
const { renderLayout, clearBindings } = createRendererPipeline({
  activePresentationLayout,
  bem,
  binding,
  componentListeners,
  designGuard,
  editorBridge,
  formId,
  getOptionState: dataLifecycle.data.getOptionState,
  // Conditions and slots read the same protected values as hand-written controls.
  get fields() { return fields.value },
  get values() { return props.form.values.value },
  props,
  responsiveLabelWidths,
  responsiveLayouts,
})

watch(() => props.form, (form, _, cleanup) => {
  const detach = form.connectRenderer({
    get onChange() { return props.onChange && listeners.onChange },
    get onError() { return props.onError && listeners.onError },
    get onErrorsChange() { return props.onErrorsChange && listeners.onErrorsChange },
    get onFieldChange() { return props.onFieldChange && listeners.onFieldChange },
    get onMetaChange() { return props.onMetaChange && listeners.onMetaChange },
    get onSubmit() { return props.onSubmit && listeners.onSubmit },
    onScopeInvalidated: dataLifecycle.cancelScope,
    onLifecycle: dataLifecycle.lifecycle,
    shouldRunLifecycle: dataLifecycle.hasLifecycle,
  })
  cleanup(() => {
    clearBindings()
    detach()
  })
}, { immediate: true, flush: 'sync' })

const formAttrs = computed<Record<string, unknown>>(() => ({
  ...attrs,
  ...props.formAttrs,
  class: [props.namespace, attrs.class, props.formAttrs.class],
}))
const ConfigFormTree = defineComponent({
  name: 'ConfigFormRendererTree',
  setup: () => renderLayout,
})

function scrollToField(field: (keyof TValues & string) | string): void {
  const target = Array.from(formRef.value?.querySelectorAll<HTMLElement>('[data-field]') ?? [])
    .find(
      element => element.dataset.field === field,
    )
  target?.scrollIntoView({ block: 'center', behavior: 'smooth' })
}

defineExpose<ConfigFormRendererExpose<TValues>>({
  get form() { return props.form },
  getDataSourceState: dataLifecycle.data.getDataSourceState,
  getOptionState: dataLifecycle.data.getOptionState,
  getVariables: dataLifecycle.data.getVariables,
  loadDataSource: (sourceId, options) => dataLifecycle.data.loadDataSource(sourceId, options),
  scrollToField,
  scrollToFirstError,
  submit,
})
</script>

<template>
  <form
    ref="formRef"
    v-bind="formAttrs"
    data-config-form-responsive-root
    :data-config-form-mode="props.mode"
    :data-config-form-density="props.density"
    :data-dirty="meta.dirty"
    :data-touched="meta.touched"
    @submit.prevent="submit"
  >
    <section
      v-if="props.errorSummary && validationIssues.length && props.mode !== 'design'"
      data-config-form-error-summary
      role="region"
      :aria-label="props.errorSummaryLabel"
    >
      <strong>{{ props.errorSummaryLabel }} ({{ validationIssues.length }})</strong>
      <ul>
        <li v-for="(issue, index) in validationIssues" :key="`${issue.instanceKey}:${issue.code}:${index}`">
          <button type="button" @click="revealInstance(issue.instanceKey)">
            <span>{{ issue.valuePath.join('.') }}</span> · {{ issue.message }}
          </button>
        </li>
      </ul>
    </section>
    <ConfigFormTree />

    <slot v-bind="actions" />
    <div v-if="$slots.actions" data-config-form-actions :data-sticky="props.stickyActions || undefined">
      <slot name="actions" v-bind="actions" />
    </div>
  </form>
</template>

<style lang="scss">
@use '../styles/responsive';
@use '../styles/formField';
</style>
