<script setup lang="ts">
import type { RekaFieldProps } from '../../types'
import { nextTick, onScopeDispose, ref, useTemplateRef, watch } from 'vue'
import { displayValue } from '../../utils'

defineOptions({ inheritAttrs: false })
const props = defineProps<{
  kind: string
  hidden?: boolean
  control: RekaFieldProps & { modelValue?: unknown }
}>()
const emit = defineEmits<{ blur: [] }>()
const frame = useTemplateRef<HTMLElement>('frame')
const open = ref(false)
let active = false
let selected = false
let outside = false
let press: AbortController | undefined

function cancelPress() {
  press?.abort()
  press = undefined
}

onScopeDispose(cancelPress)

function changeOpen(value: boolean) {
  open.value = value
  if (value) {
    cancelPress()
    active = true
    selected = false
    outside = false
  }
  else if (props.kind !== 'RekaSelect') {
    void settle()
  }
}

// Reka Select updates the value before closing. Combobox closes before updating it.
async function settle(event?: FocusEvent) {
  // On a pointer transfer, activeElement may still be body in the microtask before focusin.
  if (event?.relatedTarget instanceof Node && frame.value?.contains(event.relatedTarget))
    return
  await nextTick()
  const root = frame.value
  if (!root || open.value || !active || press || props.control.disabled)
    return
  if (!selected && root.contains(root.ownerDocument.activeElement))
    return
  active = false
  selected = false
  emit('blur')
}

function select() {
  selected = open.value
}

function pointerOutside(event: CustomEvent<{ originalEvent: PointerEvent }>) {
  const root = frame.value
  if (!root || event.defaultPrevented || root.contains(event.target as Node))
    return
  outside = true
  // Touch dismissal already runs on click. For a mouse, a blur error can move the target before pointerup.
  if (event.detail.originalEvent.pointerType === 'touch')
    return
  cancelPress()
  press = new AbortController()
  const options = { capture: true, signal: press.signal }
  const release = () => {
    cancelPress()
    void settle()
  }
  root.ownerDocument.addEventListener('pointerup', release, options)
  root.ownerDocument.addEventListener('pointercancel', release, options)
  root.ownerDocument.defaultView?.addEventListener('blur', release, { signal: press.signal })
}

function closeAutoFocus(event: Event) {
  if (outside)
    event.preventDefault()
  // Select restores trigger focus here, after the portal's exit transition.
  void settle()
}

watch(() => props.hidden || props.control.disabled || props.control.readonly, (locked) => {
  if (locked) {
    cancelPress()
    active = false
    open.value = false
  }
})
</script>

<template>
  <span v-if="!props.hidden && props.control.readonly" v-bind="$attrs" role="textbox" aria-readonly="true">
    {{ displayValue(props.kind, props.control.modelValue, props.control) }}
  </span>
  <div
    v-else-if="!props.hidden"
    ref="frame"
    :title="props.control.disabled ? props.control.disabledReason ?? '字段或所在区域已禁用，启用后可编辑。' : undefined"
    @focusin="active = true"
    @focusout="settle"
  >
    <slot
      :aria-required="props.control.required || $attrs['aria-required'] === true || $attrs['aria-required'] === 'true'"
      :open="open"
      :change-open="changeOpen"
      :select="select"
      :pointer-outside="pointerOutside"
      :close-auto-focus="closeAutoFocus"
    />
  </div>
</template>
