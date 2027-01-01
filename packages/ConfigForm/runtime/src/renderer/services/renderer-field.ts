import type { ConfigFormScopePath } from '@moluoxixi/config-form-core'
import type { ConfigFormFieldAddress, ConfigFormValues, UseFormReturn } from '@moluoxixi/config-form-headless'
import type { VNodeChild } from 'vue'
import type { ConfigFormRendererField, ConfigFormRuntimeNodeMetadata } from '../types'
import type { RendererPipelineContext, RendererSlots } from '../types/internal'
import {
  formatConfigFormReadonlyValue,
  resolveConfigFormReadonlyRender,
} from '@moluoxixi/config-form-headless'
import { camelize, h, toHandlerKey } from 'vue'
import { ConfigFormItem } from '../components'
import { resolveConfigFormFieldLayout } from '../utils'
import { getNodeKey, isNonEmptyString, mergeAriaTokens, toDomId } from './rendering'

export function createFieldRenderer<TValues extends ConfigFormValues>(
  context: RendererPipelineContext<TValues>,
  createNodeSlots: (
    field: ConfigFormRendererField<TValues>,
    path: string,
    ancestors: ReadonlySet<object>,
    scope: ConfigFormScopePath,
    isCurrent: () => boolean,
  ) => RendererSlots,
) {
  const controls = new Map<string, {
    key: symbol
    isCurrent: () => boolean
    nodeId: string
    field: string
    component: ConfigFormRendererField<TValues>['component']
    trigger: string
    blurTrigger: string
    valueProp: string
    extract?: (...args: unknown[]) => unknown
    binding: ReturnType<UseFormReturn<TValues>['bindField']>
  }>()
  let previousMeta: object | undefined

  function pruneBindings() {
    const meta = context.props.form.meta.value.fields
    if (previousMeta !== meta) {
      previousMeta = meta
      for (const key of controls.keys()) {
        if (!Object.hasOwn(meta, key))
          controls.delete(key)
      }
    }
  }

  function renderBoundNode(
    field: ConfigFormRendererField<TValues>,
    path: string,
    ancestors: ReadonlySet<object>,
    metadata: ConfigFormRuntimeNodeMetadata<TValues>,
    registerElement: boolean,
    scope: ConfigFormScopePath,
  ): VNodeChild {
    const { bem, binding, componentListeners, designGuard, editorBridge, formId, props } = context
    const address = fieldAddress(field, scope)
    const registration = binding.resolveRegistration(field.component)
    const { trigger, valueProp } = binding.resolveBinding(field, registration)
    const blurTrigger = field.blurTrigger ?? registration?.blurTrigger ?? 'blur'
    const updateKey = toHandlerKey(camelize(trigger))
    const blurKey = toHandlerKey(camelize(blurTrigger))
    const instanceKey = props.form.getInstanceKey(address)
    const meta = props.form.meta.value.fields
    const component = registration?.component ?? field.component
    const extract = field.getValueFromEvent ?? registration?.getValueFromEvent
    let control = controls.get(instanceKey)
    if (!control || control.nodeId !== address.nodeId || control.field !== field.field || control.component !== component
      || control.trigger !== trigger || control.blurTrigger !== blurTrigger
      || control.valueProp !== valueProp || control.extract !== extract) {
      // A saved emit must neither reach a replacement control nor use an obsolete extractor.
      const key = Symbol(instanceKey)
      control = {
        key,
        isCurrent() {
          const active = controls.get(instanceKey)
          if (active?.key !== key)
            return false
          const attrs = active.binding.value
          return !attrs.hidden && !attrs.disabled && !attrs.readonly
        },
        component,
        nodeId: address.nodeId,
        field: field.field,
        trigger,
        blurTrigger,
        valueProp,
        extract,
        binding: props.form.bindField(address, { valueProp, trigger, blurTrigger, getValueFromEvent: extract }),
      }
      controls.set(instanceKey, control)
    }
    const { key, isCurrent } = control
    const bound = control.binding.value
    if (bound.hidden)
      return null
    const { [updateKey]: update, [blurKey]: blur, [valueProp]: value, ...attrs } = bound
    const staticProps = { ...registration?.props, ...field.props, ...attrs }
    const fieldId = `${formId}-${toDomId(path)}`
    const configuredId = staticProps.id
    const controlId = typeof configuredId === 'string' && configuredId
      ? configuredId
      : `${fieldId}-control`
    const labelId = field.label && !staticProps['aria-label'] && !staticProps['aria-labelledby']
      ? `${fieldId}-label`
      : undefined
    const errorId = `${fieldId}-error`
    const helpId = `${fieldId}-help`
    const readonly = attrs.readonly === true
    const fieldErrors = readonly ? [] : props.form.errors.value[instanceKey] ?? []
    const fieldMeta = meta[instanceKey] ?? props.form.getInstanceMeta(address)
    const validating = attrs['aria-busy'] === true
    const fieldAttrs = field.fieldAttrs
    const hasLabel = typeof field.label === 'string'
    const labelPosition = props.labelPosition ?? 'left'
    const layout = resolveConfigFormFieldLayout(labelPosition, hasLabel)
    const required = attrs['aria-required'] === true
    const metadataAttrs = registerElement ? editorBridge.nodeMetadataAttrs(metadata) : {}

    return h(
      ConfigFormItem,
      {
        ...fieldAttrs,
        ...metadataAttrs,
        'class': [bem('field'), bem('field', `label-${labelPosition}`), fieldAttrs?.class, metadataAttrs.class],
        'control-class': bem('control'),
        'control-id': controlId,
        'disabled-reason': staticProps.disabled === true
          ? 'This field or its section is disabled. Enable both to edit the value.'
          : undefined,
        'control-style': layout.control,
        'data-dirty': fieldMeta.dirty,
        'data-field': field.field,
        'data-instance-key': instanceKey,
        'data-label-position': labelPosition,
        'data-required': required,
        'data-touched': fieldMeta.touched,
        'data-validating': validating,
        'description': field.description,
        'help': field.help,
        'warning': field.warning,
        'help-id': helpId,
        'loading': context.getOptionState(address)?.status === 'loading',
        'validating': validating,
        'loading-text': props.loadingText,
        'validating-text': props.validatingText,
        'supporting-style': layout.error,
        'error-class': bem('error'),
        'error-id': errorId,
        'error-style': layout.error,
        'errors': fieldErrors,
        'key': getNodeKey(field, path),
        'label': field.label,
        'label-id': labelId,
        'label-class': bem('label'),
        required,
        ...(registerElement ? { ref: (element: unknown) => editorBridge.registerNodeElement(metadata, element) } : {}),
        'style': [layout.field, fieldAttrs?.style],
      },
      { default: renderControl },
    )

    function renderControl(): VNodeChild {
      const optionState = context.getOptionState(address)
      const optionProps = optionState === undefined
        ? {}
        : {
            options: optionState.options,
            loading: optionState.status === 'loading',
            optionState,
          }
      if (readonly) {
        const readonlyRender = resolveConfigFormReadonlyRender(field, props.readonlyRender)
        const content = readonlyRender
          ? readonlyRender({
              componentProps: { ...staticProps, ...optionProps },
              field,
              model: context.values,
              value,
            })
          : formatConfigFormReadonlyValue(value)

        return h(
          'span',
          {
            'aria-readonly': 'true',
            'class': bem('readonly'),
            'data-config-form-readonly': '',
            'id': controlId,
            'key': `${path}.readonly`,
          },
          [content],
        )
      }

      const componentProps: Record<string, unknown> = { ...staticProps, ...optionProps, [valueProp]: value }
      if (
        field.description
        || field.help
        || field.warning
        || optionState?.status === 'loading'
        || validating
      ) {
        componentProps['aria-describedby'] = mergeAriaTokens(componentProps['aria-describedby'], helpId)
      }
      if (optionState?.status === 'loading')
        componentProps['aria-busy'] = true
      designGuard.applyDesignInteractionGuard(componentProps)

      if (!isNonEmptyString(componentProps.id))
        componentProps.id = controlId
      if (labelId) {
        componentProps['aria-labelledby'] = labelId
        componentProps['data-config-form-field-id'] = fieldId
      }
      if (fieldErrors.length > 0)
        componentProps['aria-describedby'] = mergeAriaTokens(componentProps['aria-describedby'], errorId)

      if (typeof update === 'function')
        componentListeners.addListener(componentProps, trigger, update as (...args: unknown[]) => unknown, isCurrent)
      if (blurKey !== updateKey && typeof blur === 'function')
        componentListeners.addListener(componentProps, blurTrigger, blur as () => unknown, isCurrent)
      for (const [trigger, event] of Object.entries(field.semanticEvents ?? {})) {
        if (!event)
          continue
        componentListeners.addListener(componentProps, event, (...args: unknown[]) => {
          props.onSemanticActivate?.({
            nodeId: field.id,
            trigger: trigger as Parameters<NonNullable<typeof props.onSemanticActivate>>[0]['trigger'],
            args,
          })
        }, isCurrent)
      }
      componentListeners.wrapComponentListeners(componentProps, new Set([updateKey, blurKey]), isCurrent)

      return h(
        binding.resolveComponent(component),
        {
          ...componentProps,
          key,
        },
        createNodeSlots(field, path, ancestors, address.scope, isCurrent),
      )
    }
  }

  return { renderBoundNode, pruneBindings, clearBindings: () => controls.clear() }
}

function fieldAddress<TValues extends ConfigFormValues>(
  field: ConfigFormRendererField<TValues>,
  scope: ConfigFormScopePath,
): ConfigFormFieldAddress {
  return {
    nodeId: field.id,
    scope: scope.map(entry => ({ ...entry })),
  }
}
