<script setup lang="ts">
import type { RekaChoiceProps, RekaFieldEmits } from '../../types'
import { ComboboxAnchor, ComboboxContent, ComboboxInput, ComboboxItem, ComboboxItemIndicator, ComboboxPortal, ComboboxRoot, ComboboxTrigger, ComboboxViewport } from 'reka-ui'
import { displayValue } from '../../utils'
import FieldFrame from './FieldFrame.vue'

defineOptions({ name: 'RekaCombobox', inheritAttrs: false })
const props = defineProps<RekaChoiceProps>()
const emit = defineEmits<RekaFieldEmits<RekaChoiceProps['modelValue']>>()

function label(value: unknown) {
  return displayValue('RekaCombobox', value, props)
}
</script>

<template>
  <FieldFrame v-slot="field" v-bind="$attrs" kind="RekaCombobox" :control="props" @blur="emit('blur')">
    <!-- A preceding error can move the anchor out from under the pointer while the input still owns keyboard focus. -->
    <ComboboxRoot
      :model-value="props.modelValue ?? (props.multiple ? [] : null)"
      :open="field.open"
      :disabled="props.disabled"
      :name="props.name"
      :multiple="props.multiple"
      :required="props.required"
      open-on-click
      @pointerleave.capture.self="field.open && $event.stopPropagation()"
      @update:open="field.changeOpen"
      @update:model-value="emit('update:modelValue', $event)"
    >
      <ComboboxAnchor>
        <ComboboxInput v-bind="$attrs" :placeholder="props.placeholder" :display-value="label" />
        <ComboboxTrigger aria-label="切换选项">
          ▾
        </ComboboxTrigger>
      </ComboboxAnchor>
      <ComboboxPortal>
        <ComboboxContent
          position="popper"
          style="min-width: var(--reka-popper-anchor-width); background: Canvas; color: CanvasText; border: 1px solid GrayText"
          @pointer-down-outside="field.pointerOutside"
        >
          <ComboboxViewport>
            <ComboboxItem
              v-for="option in props.options"
              :key="option.value"
              :value="option.value"
              :disabled="option.disabled"
              :title="option.disabled ? option.disabledReason ?? '选项已禁用，启用后可选。' : undefined"
              @select="!props.multiple && field.select()"
            >
              {{ option.label ?? option.value }}
              <ComboboxItemIndicator aria-hidden="true">
                ✓
              </ComboboxItemIndicator>
            </ComboboxItem>
          </ComboboxViewport>
        </ComboboxContent>
      </ComboboxPortal>
    </ComboboxRoot>
  </FieldFrame>
</template>
