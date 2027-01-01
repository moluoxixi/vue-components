import type { FormSettings, SurfaceNode } from '@moluoxixi/config-form-model'
import type { InspectorSectionId, InspectorSectionProjection } from '../../../inspector'
import type {
  DesignerDefaultValueKind,
  DesignerMaterialDefinition,
  DesignerOptionValueType,
  DesignerPropertySetterDefinition,
  DesignerSetterOption,
} from '../../../registry'
import type { DesignerPropertyFormEntry, DesignerPropertyPanelEmits, DesignerPropertyPanelProps } from '../types'
import { resolveConfigFormLayout, resolveConfigFormNodeSpan } from '@moluoxixi/config-form-core'
import { FORM_GAP_MAX_PX } from '@moluoxixi/config-form-model'
import { computed } from 'vue'
import { areDesignerJsonValuesEqual, findDesignNode } from '../../../graph'
import { resolveInspectorCapabilities, resolveInspectorGridFraction } from '../../../inspector'
import { useDesignerLocale } from '../../../locale'
import { resolveDesignerSetterOptions } from '../../../registry'
import { resolveDesignerValidationBase } from '../services'

type PropertyTab = InspectorSectionId

interface UseDesignerPropertyEntriesCallbacks {
  onUpdateForm: (...args: DesignerPropertyPanelEmits['updateForm']) => void
  onUpdatePath: (...args: DesignerPropertyPanelEmits['updatePath']) => void
  onUpdatePaths: (...args: DesignerPropertyPanelEmits['updatePaths']) => void
}

interface ValidationSetterContext {
  valueKind: DesignerDefaultValueKind
  options?: DesignerSetterOption[]
  optionValueTypes?: readonly DesignerOptionValueType[]
}

export function useDesignerPropertyEntries(
  props: Readonly<DesignerPropertyPanelProps>,
  callbacks: UseDesignerPropertyEntriesCallbacks,
) {
  const locale = useDesignerLocale()
  // Vue can clear the primary selection before updating the list of selected nodes.
  const selectedNodes = computed(() => props.node ? (props.nodes?.length ? props.nodes : [props.node]) : [])
  const capabilityInputs = computed(() => selectedNodes.value.map(node => ({
    node,
    material: node.id === props.node?.id && props.material
      ? props.material
      : props.getMaterial?.(node.component),
    contract: node.id === props.node?.id && props.componentDefinition
      ? props.componentDefinition
      : props.getComponentDefinition?.(node.component),
  })),
  )
  const projection = computed(() => resolveInspectorCapabilities(capabilityInputs.value))
  const primaryMaterial = computed(() => capabilityInputs.value[0]?.material)
  const propertyTabs = computed(() => projection.value.sections
    .filter(section => selectedNodes.value.length > 0 || section.id !== 'validation')
    .map(section => ({
      ...section,
      label: sectionLabel(section.id),
    })),
  )
  const resolvedLayout = computed(() => resolveConfigFormLayout(
    props.graph.form.columns,
    props.graph.form.fieldSpan,
    props.graph.form.responsive,
    props.breakpoint ?? 'desktop',
  ),
  )
  const isRootNode = computed(
    () => selectedNodes.value.length > 0
      && selectedNodes.value.every(node => findDesignNode(props.graph, node.id)?.parentId === null),
  )
  const spanFractionHint = computed(() => {
    if (!isRootNode.value)
      return undefined
    const spans = selectedNodes.value.map((node) => {
      const placementSpan = findDesignNode(props.graph, node.id)?.placement.span
      const numericSpan = typeof placementSpan === 'number' ? placementSpan : undefined
      return resolveConfigFormNodeSpan(numericSpan, resolvedLayout.value)
    })
    if (spans.length === 0 || spans.some(span => span !== spans[0]))
      return locale.t('property.mixedWidths', 'Mixed widths')
    return resolveInspectorGridFraction(spans[0]!, resolvedLayout.value.columns).label
  })
  const basePropertySetters = computed<DesignerPropertySetterDefinition[]>(() => {
    if (!props.node || !sectionEditable('properties'))
      return []
    return [
      ...(props.node.kind === 'field' && selectedNodes.value.length === 1
        ? [
            { key: 'field', label: locale.t('property.field', 'Field'), path: ['field'], control: 'text' as const },
            { key: 'label', label: locale.t('property.label', 'Label'), path: ['label'], control: 'text' as const },
            ...(['description', 'help', 'warning'] as const).map(key => ({
              key,
              label: locale.t(
                `property.${key}`,
                { description: 'Description', help: 'Help text', warning: 'Warning' }[key],
              ),
              path: [key],
              control: 'textarea' as const,
            })),
          ]
        : []),
      ...(isRootNode.value
        ? [
            {
              key: 'span',
              label: locale.t('property.span', 'Span'),
              path: ['span'],
              control: 'number' as const,
              min: 1,
              max: resolvedLayout.value.columns,
              step: 1,
            },
          ]
        : []),
    ]
  })

  const propertySetters = computed(() =>
    [
      ...basePropertySetters.value,
      ...projection.value.commonSetters
        .filter(setter => !['required', 'requiredMessage', 'validation', 'validateOn'].includes(setter.path[0] ?? ''))
        .map(setter => localizeSetter(setter)),
    ].filter(
      (setter, index, entries) => entries
        .findIndex(entry => entry.path.join('.') === setter.path.join('.')) === index,
    ),
  )

  const selectedDiagnostics = computed(() => {
    if (selectedNodes.value.length === 0)
      return props.diagnostics
    const selectedIds = new Set(selectedNodes.value.map(node => node.id))
    return props.diagnostics.filter(diagnostic => !diagnostic.nodeId || selectedIds.has(diagnostic.nodeId))
  })

  function sectionLabel(section: PropertyTab): string {
    return section === 'properties'
      ? locale.t('property.properties', 'Properties')
      : section === 'validation'
        ? locale.t('property.validation', 'Validation')
        : locale.t('property.interactions', 'Interactions')
  }

  function sectionProjection(section: PropertyTab): InspectorSectionProjection | undefined {
    return projection.value.sections.find(candidate => candidate.id === section)
  }

  function sectionEditable(section: PropertyTab): boolean {
    return !props.readonly && sectionProjection(section)?.editable === true
  }

  function sectionReadonly(section: PropertyTab): boolean {
    return !sectionEditable(section)
  }

  function readNodePath(node: SurfaceNode | undefined, path: string[]): unknown {
    if (node && path.length === 1 && path[0] === 'span')
      return findDesignNode(props.graph, node.id)?.placement.span
    let value: unknown = node
    for (const segment of path) {
      if (typeof value !== 'object' || value === null || Array.isArray(value))
        return undefined
      value = (value as Record<string, unknown>)[segment]
    }
    return value
  }

  function resolveNodeSetterOptions(
    node: SurfaceNode,
    setter: DesignerPropertySetterDefinition,
  ): DesignerSetterOption[] | undefined {
    return resolveDesignerSetterOptions(node, setter, props.datasets)
  }

  function resolveSetterOptions(setter: DesignerPropertySetterDefinition): DesignerSetterOption[] | undefined {
    if (!setter.optionsPath)
      return resolveNodeSetterOptions(selectedNodes.value[0]!, setter)
    const optionSets = selectedNodes.value.map(node => resolveNodeSetterOptions(node, setter) ?? [])
    const first = optionSets[0]
    return first && optionSets.every(options => areDesignerJsonValuesEqual(first, options)) ? first : []
  }

  function validationContext(
    node: SurfaceNode,
    material: DesignerMaterialDefinition | undefined,
  ): ValidationSetterContext | undefined {
    if (node.kind !== 'field' || material?.kind !== 'field')
      return undefined
    const valueSetter = material.setters.find(
      setter => setter.valueKind
        && setter.path.length === 1
        && setter.path[0] === 'defaultValue',
    )
    if (!valueSetter?.valueKind)
      return undefined
    return {
      valueKind: valueSetter.valueKind,
      ...(valueSetter.optionValueTypes ? { optionValueTypes: valueSetter.optionValueTypes } : {}),
      ...(valueSetter.options || valueSetter.optionsPath
        ? { options: resolveNodeSetterOptions(node, valueSetter) ?? [] }
        : {}),
    }
  }

  const commonValidationContext = computed<ValidationSetterContext | undefined>(() => {
    const contexts = capabilityInputs.value.map(input => validationContext(input.node, input.material))
    const first = contexts[0]
    if (!first || contexts.some(context => !context || !areDesignerJsonValuesEqual(first, context)))
      return undefined
    const firstValidation = selectedNodes.value[0]?.kind === 'field'
      ? selectedNodes.value[0].validation
      : undefined
    if (selectedNodes.value.slice(1).some(node => node.kind !== 'field'
      || !areDesignerJsonValuesEqual(firstValidation, node.validation))) {
      return undefined
    }
    return resolveDesignerValidationBase(first.valueKind, first.options) ? first : undefined
  })

  const validationSetters = computed<DesignerPropertySetterDefinition[]>(() => {
    if (selectedNodes.value.length === 0 || selectedNodes.value.some(node => node.kind !== 'field'))
      return []
    const context = commonValidationContext.value
    return [
      { key: 'required', label: locale.t('property.required', 'Required'), path: ['required'], control: 'boolean' },
      {
        key: 'requiredMessage',
        label: locale.t('property.requiredMessage', 'Required message'),
        path: ['requiredMessage'],
        control: 'text',
      },
      ...(context
        ? [
            {
              key: 'validation',
              label: locale.t('property.rules', 'Rules'),
              path: ['validation'],
              control: 'validation' as const,
              valueKind: context.valueKind,
              options: context.options,
              optionValueTypes: context.optionValueTypes,
            },
          ]
        : []),
      {
        key: 'validateOn',
        label: locale.t('validation.triggers', 'Validate on'),
        path: ['validateOn'],
        control: 'validateOn',
      },
    ]
  })

  function localizeSetter(setter: DesignerPropertySetterDefinition): DesignerPropertySetterDefinition {
    const material = primaryMaterial.value
    if (!material)
      return setter
    const options = resolveSetterOptions(setter)
    return {
      ...setter,
      label: locale.materialSetterLabel(material, setter.key, setter.label),
      options: options?.map(option => ({
        ...option,
        label: locale.materialSetterOptionLabel(material, setter.key, option.value, option.label),
      })),
    }
  }

  function formSetter(
    key: keyof FormSettings,
    label: string,
    control: DesignerPropertySetterDefinition['control'],
    options?: DesignerPropertySetterDefinition['options'],
    constraints?: Pick<DesignerPropertySetterDefinition, 'integer' | 'min' | 'max' | 'step' | 'unit'>,
  ): DesignerPropertySetterDefinition {
    return { key, label, path: [key], control, options, ...constraints }
  }

  const formSetters = computed(() => [
    formSetter('readonly', locale.t('property.readonly', 'Readonly'), 'boolean'),
    formSetter('inline', locale.t('property.inline', 'Inline'), 'boolean'),
    formSetter('density', locale.t('property.density', 'Density'), 'select', [
      { label: locale.t('option.comfortable', 'Comfortable'), value: 'comfortable' },
      { label: locale.t('option.compact', 'Compact'), value: 'compact' },
    ]),
    formSetter('labelPosition', locale.t('property.labelPosition', 'Label position'), 'select', [
      { label: locale.t('option.left', 'Left'), value: 'left' },
      { label: locale.t('option.top', 'Top'), value: 'top' },
    ]),
    formSetter('gap', `${locale.t('property.gap', 'Gap')} (px)`, 'number', undefined, {
      integer: true,
      min: 0,
      max: FORM_GAP_MAX_PX,
      step: 1,
      unit: 'px',
    }),
  ])

  function readFormValue(setter: DesignerPropertySetterDefinition): unknown {
    return props.graph.form[setter.key as keyof FormSettings]
  }

  function commitNodePath(value: unknown, setter: DesignerPropertySetterDefinition): void {
    const nodeIds = selectedNodes.value.map(node => node.id)
    if (nodeIds.length > 1)
      callbacks.onUpdatePaths(nodeIds, setter.path, value)
    else if (nodeIds[0])
      callbacks.onUpdatePath(nodeIds[0], setter.path, value)
  }

  function commitForm(value: unknown, setter: DesignerPropertySetterDefinition): void {
    callbacks.onUpdateForm({ [setter.key]: value })
  }

  function toPropertyEntry(setter: DesignerPropertySetterDefinition): DesignerPropertyFormEntry {
    const sourceValues = selectedNodes.value.map(node => readNodePath(node, setter.path))
    const mixed = sourceValues.some(value => !areDesignerJsonValuesEqual(value, sourceValues[0]))
    return {
      setter,
      value: mixed ? undefined : sourceValues[0],
      mixed,
      sourceValues,
      inheritedValue: !mixed && setter.key === 'span' && sourceValues[0] === undefined
        ? resolvedLayout.value.fieldSpan
        : undefined,
      ...(setter.key === 'span' && spanFractionHint.value ? { hint: spanFractionHint.value } : {}),
    }
  }

  const propertyEntries = computed<Record<PropertyTab, DesignerPropertyFormEntry[]>>(() => ({
    properties: propertySetters.value.map(setter => ({ ...toPropertyEntry(setter), readonly: sectionReadonly('properties') })),
    validation: validationSetters.value.map(setter => ({ ...toPropertyEntry(setter), readonly: sectionReadonly('validation') })),
    interactions: [],
  }))

  const formEntries = computed(() => formSetters.value.map(setter => ({
    setter,
    value: setter.key === 'density' ? readFormValue(setter) ?? 'comfortable' : readFormValue(setter),
    ...(setter.key === 'gap'
      ? {
          inheritedValue: props.graph.form.density === 'compact' ? '8px' : '16px',
          hint: props.graph.form.gap === undefined
            ? locale.t('property.gapFromDensity', 'Uses the density default; clear a custom value to restore it.')
            : locale.t('property.gapExplicit', 'A custom gap takes precedence over density. Clear it to use the preset.'),
        }
      : {}),
  })),
  )

  return {
    commitForm,
    commitNodePath,
    formEntries,
    primaryMaterial,
    propertyEntries,
    propertyTabs,
    sectionReadonly,
    selectedDiagnostics,
    selectedNodes,
  }
}
