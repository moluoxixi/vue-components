<script setup lang="ts">
import type { RekaChoiceProps, RekaFieldEmits } from '../../types'
import { SelectContent, SelectIcon, SelectItem, SelectItemIndicator, SelectItemText, SelectPortal, SelectRoot, SelectTrigger, SelectValue, SelectViewport } from 'reka-ui'
import FieldFrame from './FieldFrame.vue'

defineOptions({ name: 'RekaSelect', inheritAttrs: false })
const props = defineProps<RekaChoiceProps>()
const emit = defineEmits<RekaFieldEmits<RekaChoiceProps['modelValue']>>()
</script>

<template>
  <FieldFrame v-slot="field" v-bind="$attrs" kind="RekaSelect" :control="props" @blur="emit('blur')">
    <SelectRoot
      :model-value="props.modelValue ?? (props.multiple ? [] : null)"
      :open="field.open"
      :disabled="props.disabled"
      :name="props.name"
      :multiple="props.multiple"
      :required="props.required"
      @update:open="field.changeOpen"
      @update:model-value="emit('update:modelValue', $event)"
    >
      <SelectTrigger as-child>
        <button v-bind="$attrs" type="button" :aria-required="field.ariaRequired">
          <SelectValue :placeholder="props.placeholder" />
          <SelectIcon aria-hidden="true">
            ▾
          </SelectIcon>
        </button>
      </SelectTrigger>
      <SelectPortal>
        <SelectContent
          position="popper"
          style="min-width: var(--reka-popper-anchor-width); background: Canvas; color: CanvasText; border: 1px solid GrayText"
          :body-lock="false"
          :disable-outside-pointer-events="false"
          @pointer-down-outside="field.pointerOutside"
          @close-auto-focus="field.closeAutoFocus"
        >
          <SelectViewport>
            <SelectItem
              v-for="option in props.options"
              :key="option.value"
              :value="option.value"
              :disabled="option.disabled"
              :title="option.disabled ? option.disabledReason ?? '选项已禁用，启用后可选。' : undefined"
              @select="!props.multiple && field.select()"
            >
              <SelectItemText>{{ option.label ?? option.value }}</SelectItemText>
              <SelectItemIndicator aria-hidden="true">
                ✓
              </SelectItemIndicator>
            </SelectItem>
          </SelectViewport>
        </SelectContent>
      </SelectPortal>
    </SelectRoot>
  </FieldFrame>
</template>
