import type { ProjectCompilation } from '@moluoxixi/config-form-compiler'
import type { ModelJsonObject, ModelJsonValue, ProjectTheme } from '@moluoxixi/config-form-model'
import type {
  ConfigBindingFileSetV1,
  RawSourceFileSetV1,
  SourceBinaryFile,
  SourceComponentResolution,
  SourceConfigFormBindingResolution,
  SourceFile,
  SourceLanguage,
  SourceTextFile,
} from '../types'
import type {
  CollectedSourceDatasets,
  CollectedSourceResources,
  SourceStyleBackend,
  SourceValidationEmissionPlan,
  SourceValidationFieldEmission,
} from '../types/internal'
import { readProjectImageResourceId } from '@moluoxixi/config-form-model'
import { readSourceFileSet } from '../validation'
import { sourceDatasetViewKey as datasetViewKey } from './datasets'
import { sourceHandoffReadme } from './handoff'
import { createSourceInitialValues } from './initial-values'
import { rawFormCellClass, rawFormCellCssClass, rawFormContentClass, rawFormLayoutCss } from './raw-form-layout'
import { rawValidationModuleSource, rawValidatorNames } from './raw-validation'
import { rawFieldAncestors, rawValidationComposableSource } from './raw-validation-runtime'
import {
  escapeHtml,
  kebabCase,
  packageNameFromSpecifier,
  resolveSourceSurfaceDirectories,
  safeSlug,
  sortedRecord,
  sourceAttributeJson,
  sourceAttributeString,
  sourceJson,
  sourceString,
  uniqueSlugs,
} from './serialization'
import { createSourceStyleBackend } from './style-backend'
import { SOURCE_CONFIG_FORM_RULE_COMPILER } from './validation'

interface EmitContext {
  compilation: ProjectCompilation
  components: ReadonlyMap<string, SourceComponentResolution>
  datasets: CollectedSourceDatasets
  resources: CollectedSourceResources
  surfaceDirectories: ReadonlyMap<string, string>
  validation: SourceValidationEmissionPlan
  style: SourceStyleBackend
}

interface BindingEmitContext extends EmitContext {
  binding: SourceConfigFormBindingResolution
}

interface ExpressionProperty {
  key: string
  expression: string
}

type SourceSurface = ProjectCompilation['ir']['surfacesById'][string]
type SourceNode = SourceSurface['nodesById'][string]
type SourceFieldNode = Extract<SourceNode, { kind: 'field' }>
type SourceInteraction = SourceSurface['interactions'][number]
type SourceStateInteraction = Extract<SourceInteraction, { kind: 'stateProjection' }>
type SourceValueInteraction = Extract<SourceInteraction, { kind: 'valueChange' }>
type SourcePrimaryInteraction = Extract<SourceSurface['interactions'][number], { kind: 'primaryUiAction' }>
type SourceSafeExpression = SourceStateInteraction['value']
type SourceSafeExpressionNode = SourceSafeExpression['ast']

interface EmittedInteraction {
  binding: SourcePrimaryInteraction
  handlerName: string
  listenerName: string
  templateEvent: string
  listenerProp: string
  itemArgumentIndex?: number
}

const demoValueImport = 'import { calculateDemoNumber, compareDemoValues, demoIncludes, demoLength, demoValuesEqual, mergeDemoNodeProps, readDemoPath, requireDemoBoolean, requireDemoNumber, requireDemoString, requireDemoValue } from \'../../demo-values.ts\''
const RAW_ZOD_DEPENDENCY = { zod: '^3.24.2' } as const

function textFile(path: string, language: SourceLanguage, content: string): SourceTextFile {
  return { kind: 'text', path, language, content: content.endsWith('\n') ? content : `${content}\n` }
}

function classAttribute(className: string): string {
  return className ? ` class="${className}"` : ''
}

function projectSlug(name: string): string {
  return safeSlug(name, 'vue-app')
}

function packageManifest(
  name: string,
  dependencies: Readonly<Record<string, string>>,
  includeRouter = true,
  style: SourceStyleBackend = createSourceStyleBackend(),
): string {
  const runtimeDependencies: Record<string, string> = { vue: '3.5.33', ...dependencies }
  if (includeRouter)
    runtimeDependencies['vue-router'] = '^4.6.4'
  else
    delete runtimeDependencies['vue-router']
  return `${sourceJson({
    name: projectSlug(name),
    private: true,
    version: '0.0.0',
    type: 'module',
    scripts: {
      build: 'vue-tsc -p tsconfig.json --noEmit && vite build',
      dev: 'vite',
      typecheck: 'vue-tsc -p tsconfig.json --noEmit',
    },
    dependencies: sortedRecord(runtimeDependencies),
    devDependencies: {
      '@vitejs/plugin-vue': '6.0.4',
      'typescript': '5.8.2',
      'vite': '7.3.1',
      'vue-tsc': '2.2.8',
      ...style.packageDevDependencies,
    },
  })}\n`
}

const tsconfig = `${sourceJson({
  compilerOptions: {
    target: 'ES2022',
    useDefineForClassFields: true,
    module: 'ESNext',
    moduleResolution: 'Bundler',
    lib: ['ES2022', 'DOM', 'DOM.Iterable'],
    strict: true,
    skipLibCheck: true,
    isolatedModules: true,
    esModuleInterop: true,
    resolveJsonModule: true,
    allowImportingTsExtensions: true,
    noEmit: true,
    types: ['vite/client'],
  },
  include: ['src/**/*.ts', 'src/**/*.vue'],
})}\n`

function htmlSource(title: string, faviconHref?: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${escapeHtml(title)}</title>
    <link rel="icon" href="${faviconHref ? escapeHtml(faviconHref) : 'data:,'}">
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="/src/main.ts"></script>
  </body>
</html>
`
}

function projectFavicon(context: EmitContext): { files: SourceBinaryFile[], href?: string } {
  const resourceId = readProjectImageResourceId(context.compilation.ir.settings)
  if (!resourceId)
    return { files: [] }
  const resource = context.compilation.ir.resources[resourceId]
  const collected = context.resources.values.get(resourceId)
  if (!resource || !collected)
    return { files: [] }
  if (resource.kind === 'url' && collected.kind === 'url')
    return { files: [], href: collected.url }
  if (resource.kind !== 'embedded' || collected.kind !== 'embedded')
    return { files: [] }
  const source = context.resources.files.find(file => file.path === `src/assets/${collected.fileName}`)
  if (!source || source.kind !== 'binary')
    return { files: [] }
  const extension = /\.([a-z0-9]{1,16})$/iu.exec(collected.fileName)?.[1]?.toLowerCase() ?? 'png'
  const fileName = `favicon.${extension}`
  return {
    files: [{ ...source, path: `public/${fileName}` }],
    href: `./${fileName}`,
  }
}

function datasetsSource(collected: CollectedSourceDatasets): string {
  return `export const datasets = ${sourceJson(collected.datasets as ModelJsonValue)} as const

export const datasetViews = ${sourceJson(collected.views as unknown as ModelJsonValue)} as const
`
}

function datasetTableComponentSource(style: SourceStyleBackend): string {
  const tailwind = style.target === 'tailwind-v4'
  const classes = tailwind
    ? {
        root: 'grid min-w-0 gap-2',
        scroll: 'max-w-full overflow-x-auto',
        table: 'w-full border-collapse text-left text-sm',
        cell: 'border-b border-[var(--demo-color-border,#dfe3e8)] px-3 py-2 align-top',
        row: 'cursor-pointer outline-none hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--demo-color-primary,#2563eb)]',
        selected: 'bg-blue-50',
        summary: 'justify-self-end text-xs text-[var(--demo-color-text-muted,#64748b)]',
      }
    : {
        root: 'demo-dataset-table',
        scroll: 'demo-dataset-table__scroll',
        table: 'demo-dataset-table__table',
        cell: 'demo-dataset-table__cell',
        row: 'demo-dataset-table__row',
        selected: 'is-selected',
        summary: 'demo-dataset-table__summary',
      }
  const scopedStyle = tailwind
    ? ''
    : `
<style scoped>
.demo-dataset-table { display: grid; min-width: 0; gap: 8px; }
.demo-dataset-table__scroll { max-width: 100%; overflow-x: auto; }
.demo-dataset-table__table { width: 100%; border-collapse: collapse; text-align: left; }
.demo-dataset-table__cell { padding: 8px 12px; border-bottom: 1px solid var(--demo-color-border, #dfe3e8); vertical-align: top; }
.demo-dataset-table__row { cursor: pointer; outline: none; }
.demo-dataset-table__row:hover, .demo-dataset-table__row:focus-visible { background: rgb(148 163 184 / 10%); }
.demo-dataset-table__row:focus-visible { box-shadow: inset 0 0 0 2px var(--demo-color-primary, #2563eb); }
.demo-dataset-table__row.is-selected { background: rgb(37 99 235 / 10%); }
.demo-dataset-table__summary { justify-self: end; color: var(--demo-color-text-muted, #64748b); font-size: 12px; }
</style>`
  return `<script setup lang="ts">
import { computed, ref, toRaw } from 'vue'

type DatasetItem = Readonly<Record<string, unknown>>

const props = withDefaults(defineProps<{
  rows?: readonly DatasetItem[]
  rowsTotal?: number
}>(), { rows: () => [] })
const emit = defineEmits<{ 'row-click': [row: DatasetItem] }>()
const selectedKey = ref<string>()
const columns = computed(() => Object.keys(props.rows[0] ?? {}).filter(key => key !== 'rowKey'))
const total = computed(() => Number.isInteger(props.rowsTotal) && (props.rowsTotal ?? -1) >= 0
  ? props.rowsTotal!
  : props.rows.length)

function rowKey(row: DatasetItem, index: number): string {
  const value = row.rowKey ?? index
  return \`\${typeof value}:\${JSON.stringify(toRaw(value))}\`
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined)
    return ''
  return typeof value === 'object' ? JSON.stringify(toRaw(value)) : String(value)
}

function activate(row: DatasetItem, index: number): void {
  selectedKey.value = rowKey(row, index)
  emit('row-click', structuredClone(toRaw(row)) as DatasetItem)
}
</script>

<template>
  <section class="${classes.root}">
    <div class="${classes.scroll}">
      <table class="${classes.table}">
        <thead>
          <tr>
            <th v-for="column in columns" :key="column" scope="col" class="${classes.cell}">
              {{ column }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(row, rowIndex) in props.rows"
            :key="rowKey(row, rowIndex)"
            class="${classes.row}"
            :class="selectedKey === rowKey(row, rowIndex) ? '${classes.selected}' : ''"
            :aria-selected="selectedKey === rowKey(row, rowIndex)"
            tabindex="0"
            @click="activate(row, rowIndex)"
            @keydown.enter.prevent="activate(row, rowIndex)"
            @keydown.space.prevent="activate(row, rowIndex)"
          >
            <td v-for="column in columns" :key="column" class="${classes.cell}">
              {{ displayValue(row[column]) }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <small class="${classes.summary}" role="status">{{ props.rows.length }} / {{ total }}</small>
  </section>
</template>${scopedStyle}
`
}

function datasetListComponentSource(style: SourceStyleBackend): string {
  const tailwind = style.target === 'tailwind-v4'
  const classes = tailwind
    ? {
        root: 'grid min-w-0 gap-2',
        items: 'grid gap-2',
        item: 'grid w-full cursor-pointer gap-0.5 rounded-[var(--demo-radius-sm,4px)] border border-[var(--demo-color-border,#dfe3e8)] bg-[var(--demo-color-surface,#fff)] px-3 py-2 text-left text-inherit',
        selected: 'border-[var(--demo-color-primary,#2563eb)] bg-blue-50',
        summary: 'justify-self-end text-xs text-[var(--demo-color-text-muted,#64748b)]',
      }
    : {
        root: 'demo-dataset-list',
        items: 'demo-dataset-list__items',
        item: 'demo-dataset-list__item',
        selected: 'is-selected',
        summary: 'demo-dataset-list__summary',
      }
  const scopedStyle = tailwind
    ? ''
    : `
<style scoped>
.demo-dataset-list { display: grid; min-width: 0; gap: 8px; }
.demo-dataset-list__items { display: grid; gap: 8px; }
.demo-dataset-list__item { display: grid; width: 100%; padding: 8px 12px; border: 1px solid var(--demo-color-border, #dfe3e8); border-radius: var(--demo-radius-sm, 4px); background: var(--demo-color-surface, #fff); color: inherit; cursor: pointer; gap: 2px; text-align: left; }
.demo-dataset-list__item.is-selected { border-color: var(--demo-color-primary, #2563eb); background: rgb(37 99 235 / 10%); }
.demo-dataset-list__summary { justify-self: end; color: var(--demo-color-text-muted, #64748b); font-size: 12px; }
</style>`
  return `<script setup lang="ts">
import { computed, ref, toRaw } from 'vue'

type DatasetItem = Readonly<Record<string, unknown>>

const props = withDefaults(defineProps<{
  items?: readonly DatasetItem[]
  itemsTotal?: number
}>(), { items: () => [] })
const emit = defineEmits<{ 'item-click': [item: DatasetItem] }>()
const selectedKey = ref<string>()
const total = computed(() => Number.isInteger(props.itemsTotal) && (props.itemsTotal ?? -1) >= 0
  ? props.itemsTotal!
  : props.items.length)

function itemKey(item: DatasetItem, index: number): string {
  const value = item.itemKey ?? index
  return \`\${typeof value}:\${JSON.stringify(toRaw(value))}\`
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined)
    return ''
  return typeof value === 'object' ? JSON.stringify(toRaw(value)) : String(value)
}

function activate(item: DatasetItem, index: number): void {
  selectedKey.value = itemKey(item, index)
  emit('item-click', structuredClone(toRaw(item)) as DatasetItem)
}
</script>

<template>
  <section class="${classes.root}">
    <div class="${classes.items}" role="list">
      <button
        v-for="(item, itemIndex) in props.items"
        :key="itemKey(item, itemIndex)"
        type="button"
        class="${classes.item}"
        :class="selectedKey === itemKey(item, itemIndex) ? '${classes.selected}' : ''"
        :aria-pressed="selectedKey === itemKey(item, itemIndex)"
        @click="activate(item, itemIndex)"
      >
        <strong>{{ displayValue(item.title ?? item.itemKey) }}</strong>
        <span v-if="item.description !== null && item.description !== undefined">
          {{ displayValue(item.description) }}
        </span>
      </button>
    </div>
    <small class="${classes.summary}" role="status">{{ props.items.length }} / {{ total }}</small>
  </section>
</template>${scopedStyle}
`
}

function resourcesSource(resources: CollectedSourceResources): string {
  const lines = [...resources.values]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([resourceId, resource]) =>
      resource.kind === 'url'
        ? `  ${sourceString(resourceId)}: ${sourceString(resource.url)},`
        : `  ${sourceString(resourceId)}: new URL(${sourceString(`../assets/${resource.fileName}`)}, import.meta.url).href,`,
    )
  return `export const resources = {
${lines.join('\n')}
} as const
`
}

/**
 * The raw Tailwind project owns its field shell. Keeping this small component
 * in the generated project makes labels, required markers, and validation
 * messages editable without coupling the exported page to ConfigForm Runtime.
 */
function configFormItemComponentSource(): string {
  return `<script setup lang="ts">
const props = withDefaults(defineProps<{
  label?: string
  description?: string
  help?: string
  warning?: string
  required?: boolean
  errors?: readonly string[]
  errorId?: string
  helpId?: string
  labelPosition?: 'left' | 'top'
}>(), {
  errors: () => [],
  labelPosition: 'left',
})
</script>

<template>
  <div class="grid min-w-0 gap-y-1.5" :class="props.label && props.labelPosition === 'left' ? 'grid-cols-[var(--field-label-width,max-content)_minmax(0,1fr)] gap-x-4' : ''" data-config-form-item>
    <label v-if="props.label" class="grid min-w-0 gap-y-1.5" :class="props.labelPosition === 'left' ? 'col-span-2 grid-cols-[var(--field-label-width,max-content)_minmax(0,1fr)] items-start gap-x-4' : ''" data-config-form-label :data-required="props.required || undefined">
      <span class="text-[13px] font-semibold">
        {{ props.label }}<span v-if="props.required" class="ml-1 text-[var(--demo-color-danger,#dc2626)]" aria-hidden="true">*</span>
      </span>
      <span class="min-w-0" data-config-form-control data-config-form-item-control>
        <slot />
      </span>
    </label>
    <div v-else class="min-w-0" data-config-form-control data-config-form-item-control>
      <slot />
    </div>
    <div v-if="props.description || props.help || props.warning" :id="props.helpId" class="grid gap-y-1.5" :class="props.label && props.labelPosition === 'left' ? 'col-start-2' : ''" data-config-form-supporting>
      <p v-if="props.description" class="m-0 text-xs text-slate-600" data-config-form-description>{{ props.description }}</p>
      <p v-if="props.help" class="m-0 text-xs text-slate-600" data-config-form-help>{{ props.help }}</p>
      <p v-if="props.warning" class="m-0 text-xs text-amber-700" data-config-form-warning>{{ props.warning }}</p>
    </div>
    <p v-for="(message, index) in props.errors" :id="index === 0 ? props.errorId : undefined" :key="index + '-' + message" class="m-0 text-xs text-[var(--demo-color-danger,#dc2626)]" :class="props.label && props.labelPosition === 'left' ? 'col-start-2' : ''" data-config-form-error role="alert">
      {{ message }}
    </p>
  </div>
</template>
`
}

function rawFieldControlId(
  surface: SourceSurface,
  node: SourceFieldNode,
  resolution: SourceComponentResolution,
  context: EmitContext,
): string {
  const configured = [node.props.id, resolution.staticProps?.id].find(
    (value): value is string => typeof value === 'string' && value.length > 0,
  )
  if (configured)
    return configured
  if (surface.valueScopes.length === 0) {
    const fields = uniqueSlugs(
      Object.values(surface.nodesById)
        .filter((item): item is SourceFieldNode => item.kind === 'field')
        .map(item => item.field),
    )
    return `${context.surfaceDirectories.get(surface.id)}-${fields.get(node.field)}-control`
  }
  return `field-${safeSlug(node.id, 'field')}-control`
}

function componentForNode(
  node: SourceNode,
  components: ReadonlyMap<string, SourceComponentResolution>,
): SourceComponentResolution {
  const component = components.get(node.component)
  if (!component)
    throw new Error(`Missing resolved component: ${node.component}`)
  return component
}

function nodeProperties(
  surface: SourceSurface,
  node: SourceNode,
  resolution: SourceComponentResolution,
  style: SourceStyleBackend,
  valueSource = 'values',
): ExpressionProperty[] {
  const values = new Map<string, string>()
  for (const [key, value] of Object.entries(resolution.staticProps ?? {}).sort(([left], [right]) => left.localeCompare(right),
  ))
    values.set(key, sourceAttributeJson(value, key))
  for (const [key, value] of Object.entries(node.props).sort(([left], [right]) => left.localeCompare(right)))
    values.set(key, sourceAttributeJson(value, key))
  const layout = style.layoutAttributes(node, resolution)
  // Layout supplies defaults; authored classes and styles remain intact and
  // follow Vue's normal merge order, including string/array style values.
  if (layout.className) {
    const existing = values.get('class')
    const defaults = sourceAttributeString(layout.className)
    values.set('class', existing === undefined ? defaults : `[${defaults}, ${existing}]`)
  }
  if (layout.style) {
    const existing = values.get('style')
    const defaults = sourceAttributeJson(layout.style as ModelJsonObject, 'style')
    values.set('style', existing === undefined ? defaults : `[${defaults}, ${existing}]`)
  }
  for (const [key] of Object.entries(node.datasetBindings ?? {}).sort(([left], [right]) => left.localeCompare(right))) {
    const view = `datasetViews[${sourceAttributeString(datasetViewKey(surface.id, node.id, key))}]`
    values.set(key, `${view}.items`)
    values.set(`${key}Total`, `${view}.total`)
  }
  for (const [key, reference] of Object.entries(node.resourceBindings ?? {}).sort(([left], [right]) => left.localeCompare(right),
  ))
    values.set(key, `resources[${sourceAttributeString(reference.resourceId)}]`)
  if (node.kind === 'field' && resolution.valueProp)
    values.set(resolution.valueProp, `${valueSource}[${sourceAttributeString(node.field)}]`)
  if (node.kind === 'field' && fieldRequired(node).required) {
    values.set('required', 'true')
    values.set('aria-required', sourceAttributeString('true'))
  }
  return [...values].map(([key, expression]) => ({ key, expression }))
}

function bindingValidationDependencies(context: EmitContext): Readonly<Record<string, string>> {
  const hasRules = context.validation.surfaces.some(surface => surface.fields.length > 0)
  return hasRules
    ? {
        [SOURCE_CONFIG_FORM_RULE_COMPILER.moduleSpecifier]: SOURCE_CONFIG_FORM_RULE_COMPILER.dependencyVersion,
        zod: '^3.24.2',
      }
    : {}
}

function bindExpression(properties: readonly ExpressionProperty[], projectedNodeId?: string): string {
  if (properties.length === 0 && !projectedNodeId)
    return ''
  const expression = `{ ${properties.map(item => `${sourceAttributeString(item.key)}: ${item.expression}`).join(', ')} }`
  if (projectedNodeId) {
    return ` v-bind="mergeDemoNodeProps(${expression}, reactionProjection.props[${sourceAttributeString(projectedNodeId)}], reactionProjection.states[${sourceAttributeString(projectedNodeId)}])"`
  }
  return ` v-bind="${expression}"`
}

function rawAttributes(properties: readonly ExpressionProperty[], projectedNodeId?: string): string[] {
  if (projectedNodeId)
    return [bindExpression(properties, projectedNodeId)]
  return properties
    .map(({ key, expression }) => {
      if (key === 'text')
        return ''
      const literal = /^'([^']*)'$/u.exec(expression)
      return literal && !literal[1]!.includes('\\')
        ? ` ${kebabCase(key)}="${literal[1]}"`
        : ` :${kebabCase(key)}="${expression}"`
    })
    .filter(Boolean)
}

function businessFieldAccess(valueSource: string, field: string): string {
  return /^[a-z_$][\w$]*$/iu.test(field) ? `${valueSource}.${field}` : `${valueSource}[${sourceAttributeString(field)}]`
}

function rawOpeningTag(tag: string, attributes: readonly string[], indent: string, selfClosing: boolean): string[] {
  const present = attributes.filter(Boolean)
  const closing = selfClosing ? ' />' : '>'
  if (present.join('').length < 90)
    return [`${indent}<${tag}${present.join('')}${closing}`]
  return [
    `${indent}<${tag}`,
    ...present.map(attribute => `${indent}  ${attribute.trim()}`),
    `${indent}${closing.trim()}`,
  ]
}

function fieldModelType(node: SourceFieldNode, resolution: SourceComponentResolution): string | undefined {
  const value = node.defaultValue
  if (typeof value === 'boolean')
    return 'boolean'
  if (typeof value === 'number')
    return 'number'
  if (typeof value === 'string')
    return 'string'
  if (Array.isArray(value))
    return undefined
  const tag = resolution.tag.toLowerCase()
  if (/switch|checkbox$/u.test(tag))
    return 'boolean'
  if (/input-number|slider|rate/u.test(tag))
    return 'number'
  if (/input|textarea/u.test(tag))
    return 'string'
  return undefined
}

function usesDirectModel(
  surface: SourceSurface,
  node: SourceFieldNode,
  resolution: SourceComponentResolution,
): boolean {
  return (
    surface.valueScopes.length === 0 && valueInteractions(surface).length === 0
    && resolution.valueProp !== undefined && resolution.trigger === `update:${resolution.valueProp}`
  )
}

function renderTag(resolution: SourceComponentResolution): string {
  if (resolution.render === 'dataset-table')
    return 'DemoDatasetTable'
  if (resolution.render === 'dataset-list')
    return 'DemoDatasetList'
  return !resolution.library && resolution.moduleSpecifier ? resolution.importName : resolution.tag
}

function pascalIdentifier(value: string, fallback: string): string {
  const words = value.split(/[^a-z0-9]+/iu).filter(Boolean)
  const identifier = words.map(word => `${word[0]?.toUpperCase() ?? ''}${word.slice(1)}`).join('')
  return identifier && /^[A-Z]/u.test(identifier) ? identifier : fallback
}

function eventListenerProp(event: string): string {
  const camelized = event.replace(/-([a-z])/gu, (_, letter: string) => letter.toUpperCase())
  return `on${camelized[0]?.toUpperCase() ?? ''}${camelized.slice(1)}`
}

function emittedInteractions(surface: SourceSurface, context: EmitContext): EmittedInteraction[] {
  const usedNames = new Set<string>()
  return surface.interactions.flatMap((binding, index) => {
    if (binding.kind !== 'primaryUiAction')
      return []
    const node = surface.nodesById[binding.nodeId]
    if (!node)
      throw new Error(`Primary UI action targets a missing node: ${surface.id}/${binding.nodeId}`)
    const listener = componentForNode(node, context.components).semanticListeners?.[binding.trigger]
    if (!listener) {
      throw new Error(
        `Component ${node.component} does not resolve semantic trigger ${binding.trigger} for ${surface.id}/${node.id}.`,
      )
    }
    const triggerName = binding.trigger === 'activate' ? 'Click' : pascalIdentifier(binding.trigger, 'Action')
    const materialName = node.component.split('.').at(-1) ?? 'Component'
    const visibleName = node.kind === 'field' ? node.field : typeof node.props.text === 'string' ? node.props.text : materialName
    const baseName = /^interaction-[\da-f-]{20,}$/iu.test(binding.id)
      ? `handle${pascalIdentifier(visibleName, pascalIdentifier(materialName, 'Component'))}${triggerName}`
      : `handle${pascalIdentifier(binding.id, `Interaction${index + 1}`)}`
    let handlerName = baseName
    let suffix = 2
    while (usedNames.has(handlerName)) {
      handlerName = `${baseName}${suffix}`
      suffix += 1
    }
    usedNames.add(handlerName)
    let listenerName = handlerName
    if (listener.item.kind === 'argument') {
      listenerName = `${handlerName}Listener`
      let listenerSuffix = 2
      while (usedNames.has(listenerName)) {
        listenerName = `${handlerName}Listener${listenerSuffix}`
        listenerSuffix += 1
      }
      usedNames.add(listenerName)
    }
    return [
      {
        binding,
        handlerName,
        listenerName,
        listenerProp: listener.listenerProp,
        templateEvent: binding.trigger === 'submit' ? `${listener.event}.prevent` : listener.event,
        ...(listener.item.kind === 'argument' ? { itemArgumentIndex: listener.item.index } : {}),
      },
    ]
  })
}

interface ExpressionSources {
  values: string
  parameters: string
  result: string
  item: string
}

function expressionNodeSource(node: SourceSafeExpressionNode, sources: ExpressionSources): string {
  if (node.kind === 'literal')
    return sourceJson(node.value, 0)
  if (node.kind === 'reference') {
    const source = node.scope === 'values'
      ? sources.values
      : node.scope === 'parameters'
        ? sources.parameters
        : node.scope === 'result'
          ? sources.result
          : sources.item
    return `readDemoPath(${source}, ${sourceJson(node.path, 0)})`
  }
  if (node.kind === 'array')
    return `[${node.items.map(item => `requireDemoValue(${expressionNodeSource(item, sources)}, 'array')`).join(', ')}]`
  if (node.kind === 'unary') {
    const operand = expressionNodeSource(node.operand, sources)
    return node.operator === '!'
      ? `!requireDemoBoolean(${operand}, '!')`
      : node.operator === '+'
        ? `requireDemoNumber(${operand}, '+')`
        : `-requireDemoNumber(${operand}, '-')`
  }
  if (node.kind === 'binary') {
    const left = expressionNodeSource(node.left, sources)
    const right = expressionNodeSource(node.right, sources)
    if (node.operator === '==' || node.operator === '!=') {
      const comparison = `demoValuesEqual(requireDemoValue(${left}, ${sourceString(node.operator)}), requireDemoValue(${right}, ${sourceString(node.operator)}))`
      return node.operator === '==' ? `(${comparison})` : `!(${comparison})`
    }
    if (node.operator === '&&')
      return `(requireDemoBoolean(${left}, '&&') ? requireDemoBoolean(${right}, '&&') : false)`
    if (node.operator === '||')
      return `(requireDemoBoolean(${left}, '||') ? true : requireDemoBoolean(${right}, '||'))`
    if (['>', '>=', '<', '<='].includes(node.operator))
      return `compareDemoValues(${left}, ${right}, ${sourceString(node.operator as '>' | '>=' | '<' | '<=')})`
    return `calculateDemoNumber(${left}, ${right}, ${sourceString(node.operator as '+' | '-' | '*' | '/' | '%')})`
  }
  if (node.kind === 'conditional') {
    return `(requireDemoBoolean(${expressionNodeSource(node.test, sources)}, 'conditional') ? ${expressionNodeSource(node.consequent, sources)} : ${expressionNodeSource(node.alternate, sources)})`
  }
  const args = node.args.map(argument => expressionNodeSource(argument, sources))
  if (node.callee === 'coalesce')
    return `(${args.join(' ?? ') || 'null'})`
  if (node.callee === 'length')
    return `demoLength(${args[0]})`
  if (node.callee === 'trim')
    return `requireDemoString(${args[0]}, 'trim').trim()`
  if (node.callee === 'lower')
    return `requireDemoString(${args[0]}, 'lower').toLowerCase()`
  if (node.callee === 'upper')
    return `requireDemoString(${args[0]}, 'upper').toUpperCase()`
  if (node.callee === 'startsWith')
    return `requireDemoString(${args[0]}, 'startsWith').startsWith(requireDemoString(${args[1]}, 'startsWith'))`
  if (node.callee === 'endsWith')
    return `requireDemoString(${args[0]}, 'endsWith').endsWith(requireDemoString(${args[1]}, 'endsWith'))`
  return `demoIncludes(${args[0]}, ${args[1]})`
}

function expressionSource(
  expression: SourceSafeExpression,
  valuesSource: string,
  resultSource = 'undefined',
  itemSource = 'item',
  parametersSource = 'parameters.value',
): string {
  if (expression.ast.kind === 'literal')
    return sourceJson(expression.ast.value, 0)
  const value = expressionNodeSource(expression.ast, {
    values: valuesSource,
    parameters: parametersSource,
    result: resultSource,
    item: itemSource,
  })
  return `requireDemoValue(${value}, 'result')`
}

function needsExpressionHelpers(interaction: EmittedInteraction): boolean {
  return interactionExpressions(interaction.binding).some(expression => expression.ast.kind !== 'literal')
}

function fieldName(surface: SourceSurface, nodeId: string): string {
  const node = surface.nodesById[nodeId]
  if (!node || node.kind !== 'field')
    throw new Error(`Interaction target is not a field: ${surface.id}/${nodeId}`)
  return node.field
}

function requiredInteractionFields(
  surface: SourceSurface,
  interaction: SourcePrimaryInteraction,
): { field: string, nodeId: string, required: boolean }[] {
  if (!interaction.validate)
    return []
  const requested = interaction.validate.scope === 'fields'
    ? new Set(interaction.validate.fieldIds ?? [])
    : undefined
  return Object.values(surface.nodesById)
    .filter((node): node is SourceFieldNode => node.kind === 'field')
    .filter(node => !requested || requested.has(node.id))
    .filter(
      node =>
        node.required === true
        || stateInteractions(surface).some(
          rule => rule.target.kind === 'state'
            && rule.target.nodeId === node.id && rule.target.key === 'required',
        ),
    )
    .map(node => ({
      field: node.field,
      nodeId: node.id,
      required: node.required === true,
    }))
    .sort((left, right) => left.nodeId.localeCompare(right.nodeId))
}

function parameterBindingsSource(
  bindings: Extract<SourcePrimaryInteraction['action'], { kind: 'navigate' | 'open' }>['parameters'],
  valuesSource: string,
): string {
  if (bindings.length === 0)
    return '{}'
  return `{ ${bindings.map(binding => `${sourceString(binding.name)}: ${expressionSource(binding.value, valuesSource)}`).join(', ')} }`
}

function resultCallbackSource(
  surface: SourceSurface,
  action: Extract<SourcePrimaryInteraction['action'], { kind: 'open' }>,
  valuesSource: string,
): string {
  if (!action.onResults?.length)
    return ''
  const lines = ['(demoResult) => {']
  for (const resultBinding of action.onResults) {
    lines.push(`    if (demoResult.name === ${sourceString(resultBinding.resultName)}) {`)
    lines.push('      const resultValue = demoResult.value')
    lines.push('      const resultPatch: Record<string, unknown> = {}')
    for (const assignment of resultBinding.assignments) {
      lines.push(
        `      resultPatch[${sourceString(fieldName(surface, assignment.targetFieldId))}] = ${expressionSource(assignment.value, valuesSource, 'resultValue')}`,
      )
    }
    lines.push(
      `      setDemoFields(resultPatch, ${sourceJson(
        resultBinding.assignments.map(assignment => assignment.targetFieldId),
        0,
      )})`,
    )
    lines.push('    }')
  }
  lines.push('  }')
  return lines.join('\n')
}

function interactionHandlersSource(
  surface: SourceSurface,
  context: EmitContext,
  valuesSource: string,
  projectionStatesSource = '{}',
  actionSource = 'navigation',
  validationSource?: string,
  directRouter = false,
  notifyAction?: string,
): string {
  const interactions = emittedInteractions(surface, context)
  if (interactions.length === 0)
    return ''
  const functions: string[] = []
  for (const { binding, handlerName, itemArgumentIndex, listenerName } of interactions) {
    const required = requiredInteractionFields(surface, binding)
    const lines = [`async function ${handlerName}(item?: unknown): Promise<void> {`]
    if (binding.validate && validationSource) {
      lines.push(
        `  if (!(await ${validationSource}.validate(${sourceJson(
          {
            surfaceId: surface.id,
            scope: binding.validate.scope,
            fieldIds: binding.validate.fieldIds ?? [],
          },
          0,
        )})))`,
        '    return',
      )
    }
    else if (required.length > 0) {
      lines.push(`  if (!hasDemoRequiredValues(${sourceJson(required, 0)}, ${projectionStatesSource}))`, '    return')
    }
    const action = binding.action
    if (action.kind === 'navigate') {
      lines.push(
        directRouter
          ? `  await router.push({ name: ${sourceString(action.targetSurfaceId)} })`
          : `  await ${actionSource}.navigate(${sourceString(action.targetSurfaceId)}, ${parameterBindingsSource(action.parameters, valuesSource)})`,
      )
    }
    else if (action.kind === 'back') {
      lines.push(`  ${directRouter ? 'router' : actionSource}.back()`)
    }
    else if (action.kind === 'open') {
      const callback = resultCallbackSource(surface, action, valuesSource)
      const callbackArgument = callback ? `, ${callback}` : ''
      lines.push(
        `  ${actionSource}.open(${sourceString(action.targetSurfaceId)}, ${parameterBindingsSource(action.parameters, valuesSource)}${callbackArgument})`,
      )
    }
    else if (action.kind === 'closeCurrent') {
      lines.push(
        action.result
          ? `  ${actionSource}.closeCurrent({ name: ${sourceString(action.result.name)}, value: ${expressionSource(action.result.value, valuesSource)} })`
          : `  ${actionSource}.closeCurrent()`,
      )
    }
    else if (action.kind === 'closeAll') {
      lines.push(`  ${actionSource}.closeAll()`)
    }
    else if (action.kind === 'notify') {
      lines.push(notifyAction
        ? `  ${notifyAction}(${sourceString(action.message)})`
        : `  notice.value = ${sourceString(action.message)}`)
    }
    else {
      const field = fieldName(surface, action.targetFieldId)
      lines.push(`  setDemoFields({ [${sourceString(field)}]: ${expressionSource(action.value, valuesSource)} }, [${sourceString(action.targetFieldId)}])`)
    }
    lines.push('}')
    functions.push(lines.join('\n'))
    if (itemArgumentIndex !== undefined) {
      functions.push(
        [
          `function ${listenerName}(...demoArgs: unknown[]): Promise<void> {`,
          `  return ${handlerName}(demoArgs[${itemArgumentIndex}])`,
          '}',
        ].join('\n'),
      )
    }
  }
  return functions.join('\n\n')
}

function interactionExpressions(interaction: SourceInteraction): SourceSafeExpression[] {
  if (interaction.kind === 'stateProjection')
    return [interaction.value]
  if (interaction.kind === 'valueChange') {
    return [
      ...(interaction.when ? [interaction.when] : []),
      ...(interaction.action.kind === 'set' ? [interaction.action.value] : []),
    ]
  }
  const action = interaction.action
  if (action.kind === 'setValue')
    return [action.value]
  if (action.kind === 'navigate')
    return action.parameters.map(binding => binding.value)
  if (action.kind === 'open') {
    return [
      ...action.parameters.map(binding => binding.value),
      ...(action.onResults ?? []).flatMap(binding => binding.assignments.map(assignment => assignment.value)),
    ]
  }
  return action.kind === 'closeCurrent' && action.result ? [action.result.value] : []
}

function expressionNodes(node: SourceSafeExpressionNode): SourceSafeExpressionNode[] {
  if (node.kind === 'literal' || node.kind === 'reference')
    return [node]
  if (node.kind === 'array')
    return [node, ...node.items.flatMap(expressionNodes)]
  if (node.kind === 'unary')
    return [node, ...expressionNodes(node.operand)]
  if (node.kind === 'binary')
    return [node, ...expressionNodes(node.left), ...expressionNodes(node.right)]
  if (node.kind === 'conditional') {
    return [
      node,
      ...expressionNodes(node.test),
      ...expressionNodes(node.consequent),
      ...expressionNodes(node.alternate),
    ]
  }
  return [node, ...node.args.flatMap(expressionNodes)]
}

function nodeUsesValueScope(surface: SourceSurface, nodeId: string): boolean {
  let parentId = surface.nodesById[nodeId]?.placement.parentId ?? null
  const visited = new Set<string>()
  while (parentId && !visited.has(parentId)) {
    visited.add(parentId)
    const parent = surface.nodesById[parentId]
    if (!parent)
      return false
    if (parent.kind === 'layout' && parent.valueScope)
      return true
    parentId = parent.placement.parentId
  }
  return false
}

function assertSupportedInteractionScopes(surface: SourceSurface): void {
  const valueRules = surface.interactions.filter(
    (interaction): interaction is SourceValueInteraction => interaction.kind === 'valueChange',
  )
  const edges = new Map<string, string[]>()
  for (const rule of valueRules) {
    for (const dependency of rule.dependencies)
      edges.set(dependency, [...(edges.get(dependency) ?? []), rule.action.targetFieldId])
  }
  const visiting = new Set<string>()
  const visited = new Set<string>()
  const visit = (nodeId: string): boolean => {
    if (visiting.has(nodeId))
      return true
    if (visited.has(nodeId))
      return false
    visiting.add(nodeId)
    if ((edges.get(nodeId) ?? []).some(visit))
      return true
    visiting.delete(nodeId)
    visited.add(nodeId)
    return false
  }
  if ([...edges.keys()].some(visit))
    throw new Error(`Generated value interactions contain a cycle for surface ${surface.id}.`)

  for (const interaction of surface.interactions) {
    const anchorNodeIds = interaction.kind === 'stateProjection'
      ? [interaction.target.nodeId]
      : interaction.kind === 'valueChange'
        ? [
            ...interaction.dependencies,
            interaction.action.targetFieldId,
            ...(interaction.action.kind === 'copy' ? [interaction.action.sourceFieldId] : []),
          ]
        : [interaction.nodeId]
    const scopedAnchor = anchorNodeIds.some(nodeId => nodeUsesValueScope(surface, nodeId))
    if (interaction.kind !== 'primaryUiAction' && scopedAnchor) {
      throw new Error(
        `Generated value and state interactions cannot preserve scoped values for interaction ${surface.id}/${interaction.id}.`,
      )
    }
    for (const expression of interactionExpressions(interaction)) {
      for (const node of expressionNodes(expression.ast)) {
        if (node.kind !== 'reference')
          continue
        if (interaction.kind !== 'primaryUiAction' && (node.scope === 'item' || node.scope === 'result')) {
          throw new Error(
            `Generated value and state interactions cannot use ${node.scope} scope for interaction ${surface.id}/${interaction.id}.`,
          )
        }
        if (node.scope === 'values' && scopedAnchor && node.selector !== 'root') {
          throw new Error(
            `Generated direct handlers cannot resolve scoped values for interaction ${surface.id}/${interaction.id}.`,
          )
        }
      }
    }
    if (interaction.kind === 'primaryUiAction' && interaction.action.kind === 'open') {
      for (const assignment of interaction.action.onResults?.flatMap(binding => binding.assignments) ?? []) {
        if (surface.scopedFields.some(field => field.nodeId === assignment.targetFieldId && field.scopeId)) {
          throw new Error(
            `Generated direct handlers cannot assign a scoped result for interaction ${surface.id}/${interaction.id}.`,
          )
        }
      }
    }
    if (interaction.kind === 'primaryUiAction' && interaction.action.kind === 'setValue'
      && nodeUsesValueScope(surface, interaction.action.targetFieldId)) {
      throw new Error(`Generated direct handlers cannot set a scoped field for interaction ${surface.id}/${interaction.id}.`)
    }
  }
}

function stateInteractions(surface: SourceSurface): SourceStateInteraction[] {
  return surface.interactions.filter(
    (interaction): interaction is SourceStateInteraction => interaction.kind === 'stateProjection',
  )
}

function valueInteractions(surface: SourceSurface): SourceValueInteraction[] {
  return surface.interactions.filter(
    (interaction): interaction is SourceValueInteraction => interaction.kind === 'valueChange',
  )
}

function surfaceFunctionSuffix(surface: SourceSurface, context: EmitContext): string {
  return pascalIdentifier(context.surfaceDirectories.get(surface.id) ?? surface.id, 'Surface')
}

function uniqueRuleFunctionNames(surface: SourceSurface, suffix: string): ReadonlyMap<string, string> {
  const names = new Map<string, string>()
  const used = new Set<string>()
  valueInteractions(surface).forEach((rule, index) => {
    const base = `apply${suffix}${pascalIdentifier(rule.id, `ValueRule${index + 1}`)}`
    let name = base
    let duplicate = 2
    while (used.has(name)) {
      name = `${base}${duplicate}`
      duplicate += 1
    }
    used.add(name)
    names.set(rule.id, name)
  })
  return names
}

function stateProjectionFunctionName(surface: SourceSurface, context: EmitContext): string {
  return `project${surfaceFunctionSuffix(surface, context)}DemoState`
}

function valueSettlementFunctionName(surface: SourceSurface, context: EmitContext): string {
  return `settle${surfaceFunctionSuffix(surface, context)}DemoValues`
}

function valueDependencyHandlerNames(surface: SourceSurface, context: EmitContext): ReadonlyMap<string, string> {
  const dependencies = [...new Set(valueInteractions(surface).flatMap(rule => rule.dependencies))].sort()
  return new Map(
    dependencies.map((nodeId, index) => [
      nodeId,
      `handle${surfaceFunctionSuffix(surface, context)}${pascalIdentifier(nodeId, 'Field')}ValueChange${index + 1}`,
    ]),
  )
}

function surfaceInteractionFunctionsSource(surface: SourceSurface, context: EmitContext): string {
  const stateRules = stateInteractions(surface)
  const valueRules = valueInteractions(surface)
  if (stateRules.length === 0 && valueRules.length === 0)
    return ''

  const blocks: string[] = []
  if (stateRules.length > 0) {
    const lines = [
      `export function ${stateProjectionFunctionName(surface, context)}(`,
      '  values: Readonly<Record<string, unknown>>,',
      '  parameters: Readonly<Record<string, unknown>>,',
      '): DemoReactionProjection {',
      '  const states: DemoReactionProjection[\'states\'] = {}',
      '  const props: DemoReactionProjection[\'props\'] = {}',
    ]
    for (const rule of stateRules) {
      const value = expressionSource(rule.value, 'values', 'undefined', 'undefined', 'parameters')
      if (rule.target.kind === 'state') {
        lines.push(
          `  states[${sourceString(rule.target.nodeId)}] = { ...states[${sourceString(rule.target.nodeId)}], ${rule.target.key}: requireDemoBoolean(${value}, ${sourceString(`state ${rule.id}`)}) }`,
        )
      }
      else {
        lines.push(
          `  writeDemoPath(props[${sourceString(rule.target.nodeId)}] ??= {}, ${sourceJson(rule.target.path, 0)}, ${value})`,
        )
      }
    }
    lines.push('  return { states, props }', '}')
    blocks.push(lines.join('\n'))
  }

  if (valueRules.length > 0) {
    const suffix = surfaceFunctionSuffix(surface, context)
    const functionNames = uniqueRuleFunctionNames(surface, suffix)
    for (const rule of valueRules) {
      const lines = [
        `function ${functionNames.get(rule.id)}(`,
        '  staged: Record<string, unknown>,',
        '  parameters: Readonly<Record<string, unknown>>,',
        '): void {',
      ]
      if (rule.when) {
        const when = expressionSource(rule.when, 'staged', 'undefined', 'undefined', 'parameters')
        lines.push(`  if (!requireDemoBoolean(${when}, ${sourceString(`condition ${rule.id}`)}))`, '    return')
      }
      const targetField = fieldName(surface, rule.action.targetFieldId)
      if (rule.action.kind === 'clear') {
        lines.push(`  delete staged[${sourceString(targetField)}]`)
      }
      else if (rule.action.kind === 'copy') {
        const sourceField = fieldName(surface, rule.action.sourceFieldId)
        lines.push(
          `  staged[${sourceString(targetField)}] = structuredClone(requireDemoValue(readDemoPath(staged, [${sourceString(sourceField)}]), ${sourceString(`copy ${rule.id}`)}))`,
        )
      }
      else {
        lines.push(
          `  staged[${sourceString(targetField)}] = structuredClone(${expressionSource(rule.action.value, 'staged', 'undefined', 'undefined', 'parameters')})`,
        )
      }
      lines.push('}')
      blocks.push(lines.join('\n'))
    }

    const allFields = Object.values(surface.nodesById)
      .filter((node): node is SourceFieldNode => node.kind === 'field')
      .sort((left, right) => left.id.localeCompare(right.id))
    const settle = [
      `export function ${valueSettlementFunctionName(surface, context)}(`,
      '  previousValues: Readonly<Record<string, unknown>>,',
      '  candidateValues: Readonly<Record<string, unknown>>,',
      '  changedNodeIds: readonly string[],',
      '  parameters: Readonly<Record<string, unknown>>,',
      '): Record<string, unknown> {',
      '  const staged = structuredClone(candidateValues)',
      '  const changed = new Set(changedNodeIds.filter((nodeId) => {',
      '    switch (nodeId) {',
      ...allFields.map(
        node => `      case ${sourceString(node.id)}: return demoRecordValueChanged(previousValues, candidateValues, ${sourceString(node.field)})`,
      ),
      '      default: return false',
      '    }',
      '  }))',
      ...valueRules.map((rule, index) => `  let executedRule${index + 1} = false`),
      '  let progress = true',
      '  while (progress) {',
      '    progress = false',
    ]
    valueRules.forEach((rule, index) => {
      const targetField = fieldName(surface, rule.action.targetFieldId)
      const dependency = rule.dependencies.map(nodeId => `changed.has(${sourceString(nodeId)})`).join(' || ') || 'false'
      settle.push(
        `    if (!executedRule${index + 1} && (${dependency})) {`,
        `      executedRule${index + 1} = true`,
        '      progress = true',
        `      const hadTarget = Object.hasOwn(staged, ${sourceString(targetField)})`,
        `      const previousTarget = readDemoPath(staged, [${sourceString(targetField)}])`,
        `      ${functionNames.get(rule.id)}(staged, parameters)`,
        `      if (hadTarget !== Object.hasOwn(staged, ${sourceString(targetField)}) || !demoValuesEqual(previousTarget, readDemoPath(staged, [${sourceString(targetField)}])))`,
        `        changed.add(${sourceString(rule.action.targetFieldId)})`,
        '    }',
      )
    })
    settle.push('  }', '  return staged', '}')
    blocks.push(settle.join('\n'))
  }
  return blocks.join('\n\n')
}

function optionChildren(
  surface: SourceSurface,
  node: SourceNode,
  resolution: SourceComponentResolution,
  indent: string,
): string[] {
  if (resolution.options?.mode !== 'children' || !resolution.options.optionTag)
    return []
  const binding = Object.entries(node.datasetBindings ?? {}).sort(([left], [right]) => left.localeCompare(right))[0]
  const labelProp = resolution.options.labelProp ?? 'label'
  const valueProp = resolution.options.valueProp ?? 'value'
  const nativeOption = resolution.options.optionTag === 'option'
  if (!binding) {
    const options = node.props.options ?? resolution.staticProps?.options
    if (!Array.isArray(options))
      return []
    return options.flatMap((option) => {
      if (typeof option !== 'object' || option === null || Array.isArray(option))
        throw new TypeError(`Invalid option in ${surface.id}/${node.id}.`)
      const props = [
        ...(!nativeOption ? [{ key: labelProp, expression: sourceAttributeJson(option.label) }] : []),
        { key: valueProp, expression: sourceAttributeJson(option.value) },
        ...(option.disabled === undefined ? [] : [{ key: 'disabled', expression: sourceAttributeJson(option.disabled) }]),
      ]
      return nativeOption
        ? [`${indent}<option${rawAttributes(props).join('')}>${escapeHtml(String(option.label ?? ''))}</option>`]
        : rawOpeningTag(resolution.options!.optionTag!, rawAttributes(props), indent, true)
    })
  }
  const [bindingKey] = binding
  return [
    `${indent}<${resolution.options.optionTag}`,
    `${indent}  v-for="(option, optionIndex) in datasetViews[${sourceAttributeString(datasetViewKey(surface.id, node.id, bindingKey))}].items"`,
    `${indent}  :key="String(option.value) + '-' + optionIndex"`,
    ...(!nativeOption ? [`${indent}  :${kebabCase(labelProp)}="option.label"`] : []),
    `${indent}  :${kebabCase(valueProp)}="option.value"`,
    nativeOption ? `${indent}>{{ option.label }}</option>` : `${indent}/>`,
  ]
}

function renderRawNode(
  surface: SourceSurface,
  nodeId: string,
  context: EmitContext,
  depth: number,
  valueSource = 'values',
): string[] {
  const node = surface.nodesById[nodeId]
  if (!node)
    return []
  const resolution = componentForNode(node, context.components)
  const tag = renderTag(resolution)
  const indent = '  '.repeat(depth)
  const projected = stateInteractions(surface).some(interaction => interaction.target.nodeId === node.id)
  const visible = stateInteractions(surface).some(
    interaction => interaction.target.nodeId === node.id
      && interaction.target.kind === 'state' && interaction.target.key === 'visible',
  )
  const fieldControlId = node.kind === 'field' ? rawFieldControlId(surface, node, resolution, context) : undefined
  const fieldErrorId = fieldControlId ? `${fieldControlId}-error` : undefined
  const fieldHelpId = fieldControlId && node.kind === 'field' && (node.description || node.help || node.warning) ? `${fieldControlId}-help` : undefined
  const requiredBaseline = node.kind === 'field' && fieldRequired(node).required === true
  const projectedRequired
    = node.kind === 'field'
      && stateInteractions(surface).some(
        interaction => interaction.target.nodeId === node.id
          && interaction.target.kind === 'state' && interaction.target.key === 'required',
      )
  const requiredExpression
    = node.kind === 'field'
      ? projectedRequired
        ? `reactionProjection.states[${sourceAttributeString(node.id)}]?.required ?? ${requiredBaseline}`
        : String(requiredBaseline)
      : undefined
  const directModel = node.kind === 'field' && usesDirectModel(surface, node, resolution)
  const cellClass
    = context.style.target === 'tailwind-v4' ? rawFormCellClass(surface, node.id) : rawFormCellCssClass(surface, node.id)
  const childOptionsKey
    = resolution.options?.mode === 'children'
      ? (Object.keys(node.datasetBindings ?? {}).sort()[0] ?? 'options')
      : undefined
  const layoutProperties = resolution.render === 'layout-flex'
    ? ['align', 'direction', 'gap', 'itemWidth', 'justify', 'wrap']
    : resolution.render === 'layout-grid' ? ['columns', 'gap', 'minColumnWidth'] : []
  const properties = nodeProperties(surface, node, resolution, context.style, valueSource)
    .filter(
      property => !(directModel && property.key === resolution.valueProp)
        && !layoutProperties.includes(property.key)
        && property.key !== 'aria-required'
        && property.key !== childOptionsKey && property.key !== `${childOptionsKey}Total`,
    )
  if (cellClass && node.kind !== 'field') {
    const existing = properties.find(property => property.key === 'class')
    if (existing)
      existing.expression = `[${existing.expression}, ${sourceAttributeString(cellClass)}]`
    else properties.push({ key: 'class', expression: sourceAttributeString(cellClass) })
  }
  const attributes = [...rawAttributes(properties, projected ? node.id : undefined)]
  if (directModel) {
    const modelDirective = resolution.valueProp === 'modelValue' ? 'v-model' : `v-model:${kebabCase(resolution.valueProp!)}`
    attributes.push(` ${modelDirective}="${businessFieldAccess(valueSource, node.field)}"`)
  }
  if (fieldControlId) {
    const configuredId
      = (typeof node.props.id === 'string' && node.props.id.length > 0)
        || (typeof resolution.staticProps?.id === 'string' && resolution.staticProps.id.length > 0)
    if (!configuredId)
      attributes.push(` id="${escapeHtml(fieldControlId)}"`)
    if (requiredBaseline || projectedRequired)
      attributes.push(` :aria-required="${requiredExpression}"`)
    if (rawNeedsValidation(surface, context)) {
      attributes.push(` :aria-invalid="validationErrors[${sourceAttributeString(node.id)}]?.length ? true : undefined"`)
      attributes.push(
        fieldHelpId
          ? ` :aria-describedby="[${sourceAttributeString(fieldHelpId)}, validationErrors[${sourceAttributeString(node.id)}]?.length ? ${sourceAttributeString(fieldErrorId!)} : undefined].filter(Boolean).join(' ')"`
          : ` :aria-describedby="validationErrors[${sourceAttributeString(node.id)}]?.length ? ${sourceAttributeString(fieldErrorId!)} : undefined"`,
      )
    }
    else if (fieldHelpId) {
      attributes.push(` aria-describedby="${escapeHtml(fieldHelpId)}"`)
    }
  }
  if (visible && node.kind !== 'field')
    attributes.push(` v-if="reactionProjection.states[${sourceAttributeString(node.id)}]?.visible !== false"`)
  if (node.kind === 'field' && resolution.trigger) {
    const changeValidation
      = rawNeedsValidation(surface, context) && node.validateOn.includes('change')
        ? `validateFields([${sourceAttributeString(node.id)}])`
        : ''
    if (directModel) {
      if (changeValidation)
        attributes.push(` @${kebabCase(resolution.trigger)}="${changeValidation}"`)
    }
    else {
      const update = `updateValue(${valueSource}, ${sourceAttributeString(node.field)}, ${sourceAttributeString(node.id)}, $event)`
      attributes.push(
        ` @${kebabCase(resolution.trigger)}="${update}${changeValidation ? `; ${changeValidation}` : ''}"`,
      )
    }
  }
  if (
    node.kind === 'field'
    && rawNeedsValidation(surface, context)
    && resolution.blurTrigger
    && node.validateOn.includes('blur')
  ) {
    attributes.push(` @${kebabCase(resolution.blurTrigger)}="validateFields([${sourceAttributeString(node.id)}])"`)
  }
  const listeners = new Map<string, string[]>()
  for (const interaction of emittedInteractions(surface, context).filter(item => item.binding.nodeId === node.id)) {
    const handlers = listeners.get(interaction.templateEvent) ?? []
    handlers.push(interaction.listenerName)
    listeners.set(interaction.templateEvent, handlers)
  }
  for (const [event, handlers] of listeners)
    attributes.push(` @${event}="${handlers.length === 1 ? handlers[0] : `[${handlers.join(', ')}]`}"`)
  const children: string[] = []
  let childValueSource = valueSource
  if (node.kind === 'layout') {
    if (node.valueScope?.kind === 'object') {
      childValueSource = `demoObject(${valueSource}[${sourceAttributeString(node.valueScope.field)}], ${sourceAttributeString(node.id)})`
    }
    else if (node.valueScope?.kind === 'array') {
      const suffix = pascalIdentifier(node.id, 'Scope')
      const rowName = `scopeRow${suffix}`
      const indexName = `scopeIndex${suffix}`
      attributes.push(
        ` v-for="(${rowName}, ${indexName}) in demoArray(${valueSource}[${sourceAttributeString(node.valueScope.field)}], ${sourceAttributeString(node.id)})"`,
      )
      attributes.push(
        node.valueScope.itemKey
          ? ` :key="String(${rowName}[${sourceAttributeString(node.valueScope.itemKey)}] ?? ${indexName})"`
          : ` :key="${indexName}"`,
      )
      childValueSource = rowName
    }
    for (const [slot, childIds] of Object.entries(node.slots).sort(([left], [right]) => left.localeCompare(right))) {
      if (slot === 'default') {
        for (const childId of childIds)
          children.push(...renderRawNode(surface, childId, context, depth + 1, childValueSource))
      }
      else {
        children.push(`${indent}  <template #${slot}>`)
        for (const childId of childIds)
          children.push(...renderRawNode(surface, childId, context, depth + 2, childValueSource))
        children.push(`${indent}  </template>`)
      }
    }
  }
  children.push(...optionChildren(surface, node, resolution, `${indent}  `))
  if (node.kind === 'element' && typeof node.props.text === 'string')
    children.push(`${indent}  ${escapeHtml(node.props.text)}`)

  let componentLines = children.length === 0
    ? rawOpeningTag(tag, attributes, indent, true)
    : [...rawOpeningTag(tag, attributes, indent, false), ...children, `${indent}</${tag}>`]
  if (node.kind !== 'field')
    return componentLines

  const ancestors = rawFieldAncestors(surface, node)
  const rules = stateInteractions(surface)
  function projectedLock(flag: 'readonly' | 'disabled') {
    return ancestors.filter(id => rules.some(rule =>
      rule.target.kind === 'state' && rule.target.nodeId === id && rule.target.key === flag))
      .map(id => `reactionProjection.states[${sourceAttributeString(id)}]?.${flag}`)
      .join(' || ')
  }
  const readonly = surface.form.readonly ? 'true' : projectedLock('readonly')
  const disabled = projectedLock('disabled')
  if (disabled) {
    componentLines = [
      `${indent}<div :title="(${disabled}) ? 'Enable this field and its section to edit it.' : undefined">`,
      `${indent}  <fieldset style="margin:0;min-width:0;border:0;padding:0" :disabled="${disabled}" :style="{ pointerEvents: (${disabled}) ? 'none' : undefined }">`,
      ...componentLines.map(line => `    ${line}`),
      `${indent}  </fieldset>`,
      `${indent}</div>`,
    ]
  }
  if (readonly) {
    const condition = surface.form.readonly ? '' : ` v-if="${readonly}"`
    const display = `${indent}<span${condition} role="textbox" aria-readonly="true" aria-label="${escapeHtml(node.label ?? node.field)}" id="${escapeHtml(fieldControlId!)}" v-text="${businessFieldAccess(valueSource, node.field)}"></span>`
    componentLines = surface.form.readonly
      ? [display]
      : [
          display,
          `${indent}<template v-else>`,
          ...componentLines.map(line => `  ${line}`),
          `${indent}</template>`,
        ]
  }
  if (context.style.target === 'tailwind-v4') {
    const itemAttributes = [
      ...(node.label ? [` label="${escapeHtml(node.label)}"`] : []),
      ...(['description', 'help', 'warning'] as const).flatMap(key =>
        node[key] ? [` ${key}="${escapeHtml(node[key])}"`] : [],
      ),
      ...(requiredBaseline || projectedRequired ? [` :required="${requiredExpression}"`] : []),
      ...(fieldHelpId ? [` help-id="${escapeHtml(fieldHelpId)}"`] : []),
      ...(cellClass ? [` class="${cellClass}"`] : []),
      ...(surface.form.labelPosition === 'top' ? [' label-position="top"'] : []),
      ...(rawNeedsValidation(surface, context) ? [` error-id="${escapeHtml(fieldErrorId!)}"`] : []),
      ...(rawNeedsValidation(surface, context)
        ? [` :errors="validationErrors[${sourceAttributeString(node.id)}] ?? []"`]
        : []),
    ]
    return [
      ...rawOpeningTag(
        'ConfigFormItem',
        [
          ...itemAttributes,
          ...(visible
            ? [` v-if="reactionProjection.states[${sourceAttributeString(node.id)}]?.visible !== false"`]
            : []),
        ],
        indent,
        false,
      ),
      ...componentLines.map(line => `  ${line}`),
      `${indent}</ConfigFormItem>`,
    ]
  }
  const classes = context.style.classes
  const requiredMarker = node.label && (requiredBaseline || projectedRequired)
    ? projectedRequired
      ? `<span v-if="reactionProjection.states[${sourceAttributeString(node.id)}]?.required ?? ${requiredBaseline}" class="${classes.fieldRequired}" aria-hidden="true">*</span>`
      : `<span class="${classes.fieldRequired}" aria-hidden="true">*</span>`
    : ''
  return [
    `${indent}<div class="${[classes.field, cellClass].filter(Boolean).join(' ')}"${visible ? ` v-if="reactionProjection.states[${sourceAttributeString(node.id)}]?.visible !== false"` : ''}>`,
    ...(node.label
      ? [`${indent}  <label for="${escapeHtml(fieldControlId!)}" class="${classes.fieldLabel}">${escapeHtml(node.label)}${requiredMarker}</label>`]
      : []),
    ...componentLines.map(line => `  ${line}`),
    ...(fieldHelpId
      ? [
          `${indent}  <div id="${escapeHtml(fieldHelpId)}" data-config-form-supporting>`,
          ...(['description', 'help', 'warning'] as const).flatMap(key => node[key] ? [`${indent}    <p v-pre data-config-form-${key}>${escapeHtml(node[key])}</p>`] : []),
          `${indent}  </div>`,
        ]
      : []),
    ...(rawNeedsValidation(surface, context)
      ? [
          `${indent}  <span v-if="validationErrors[${sourceAttributeString(node.id)}]?.length" id="${escapeHtml(fieldErrorId!)}" class="${classes.fieldError}" role="alert">{{ validationErrors[${sourceAttributeString(node.id)}]?.[0] }}</span>`,
        ]
      : []),
    `${indent}</div>`,
  ]
}

function surfaceUses(surface: SourceSurface, key: 'datasetBindings' | 'resourceBindings'): boolean {
  return Object.values(surface.nodesById).some(node => Object.keys(node[key] ?? {}).length > 0)
}

function surfaceUsesRender(
  surface: SourceSurface,
  context: EmitContext,
  render: SourceComponentResolution['render'],
): boolean {
  return Object.values(surface.nodesById).some(node => componentForNode(node, context.components).render === render)
}

function surfaceParameterDefaults(surface: SourceSurface): Record<string, unknown> {
  return Object.fromEntries(
    surface.parameters.flatMap(parameter =>
      parameter.defaultValue === undefined ? [] : [[parameter.name, parameter.defaultValue]],
    ),
  )
}

function interactionUtilitiesSource(valuesSource: string, setDemoFieldsBody: string): string {
  return `function hasDemoRequiredValues(
  fields: readonly { field: string, nodeId: string, required: boolean }[],
  projectedStates: Readonly<Record<string, { required?: boolean }>>,
): boolean {
  return fields.every((entry) => {
    if (!(projectedStates[entry.nodeId]?.required ?? entry.required))
      return true
    const value = ${valuesSource}[entry.field]
    return value !== undefined && value !== null && value !== '' && (!Array.isArray(value) || value.length > 0)
  })
}

function setDemoFields(
  patch: Readonly<Record<string, unknown>>,
  changedNodeIds: readonly string[] = [],
): void {
  ${setDemoFieldsBody}
}`
}

function fieldScopeChain(
  surface: SourceSurface,
  nodeId: string,
): readonly { field: string, kind: 'array' | 'object' }[] {
  const field = surface.scopedFields.find(item => item.nodeId === nodeId)
  if (!field)
    throw new Error(`Canonical scoped field is missing for ${surface.id}/${nodeId}.`)
  const scopes = new Map(surface.valueScopes.map(scope => [scope.nodeId, scope]))
  const chain: { field: string, kind: 'array' | 'object' }[] = []
  const visited = new Set<string>()
  let scopeId = field.scopeId
  while (scopeId !== undefined) {
    if (visited.has(scopeId))
      throw new Error(`Canonical value scopes contain a cycle for ${surface.id}/${nodeId}.`)
    visited.add(scopeId)
    const scope = scopes.get(scopeId)
    if (!scope)
      throw new Error(`Canonical value scope ${scopeId} is missing for ${surface.id}/${nodeId}.`)
    chain.unshift({ field: scope.field, kind: scope.kind })
    scopeId = scope.parentId
  }
  return chain
}

function rawNeedsValidation(surface: SourceSurface, context: EmitContext): boolean {
  return (
    validationFields(surface, context).length > 0
    || Object.values(surface.nodesById).some(node => node.kind === 'field' && node.required === true)
    || stateInteractions(surface).some(
      interaction => interaction.target.kind === 'state' && interaction.target.key === 'required',
    )
    || surface.interactions.some(
      interaction => interaction.kind === 'primaryUiAction' && interaction.validate !== undefined,
    )
  )
}

function surfaceRootTag(surface: SourceSurface): 'main' | 'div' {
  return surface.kind === 'page' ? 'main' : 'div'
}

function rawSurfaceSource(surface: SourceSurface, context: EmitContext): string {
  assertSupportedInteractionScopes(surface)
  const initialValues = createSourceInitialValues(surface)
  const namedImports = new Map<string, Set<string>>()
  for (const node of Object.values(surface.nodesById)) {
    const resolution = componentForNode(node, context.components)
    if (!resolution.library && resolution.moduleSpecifier) {
      const imports = namedImports.get(resolution.moduleSpecifier) ?? new Set<string>()
      imports.add(resolution.importName)
      namedImports.set(resolution.moduleSpecifier, imports)
    }
  }
  const interactions = emittedInteractions(surface, context)
  const hasNotices = interactions.some(({ binding }) => binding.action.kind === 'notify')
  const hasNavigation = interactions.some(({ binding }) => binding.action.kind !== 'notify' && binding.action.kind !== 'setValue')
  const usesFieldItem = context.style.target === 'tailwind-v4'
    && Object.values(surface.nodesById).some(node => node.kind === 'field')
  const stateRules = stateInteractions(surface)
  const valueRules = valueInteractions(surface)
  const needsValidation = rawNeedsValidation(surface, context)
  const needsNavigationBridge = rawNeedsNavigationBridge(context)
  const fields = Object.values(surface.nodesById).filter((node): node is SourceFieldNode => node.kind === 'field')
  const needsValueUpdate = fields.some((node) => {
    const resolution = componentForNode(node, context.components)
    return resolution.trigger && !usesDirectModel(surface, node, resolution)
  })
  const needsFieldSetter
    = valueRules.length > 0
      || interactions.some(
        ({ binding }) =>
          binding.action.kind === 'setValue'
          || (binding.action.kind === 'open' && binding.action.onResults?.some(result => result.assignments.length > 0)),
      )
  const needsParameters
    = surface.parameters.length > 0
      || surface.interactions.some(interaction =>
        interactionExpressions(interaction).some(expression => expressionNodes(expression.ast)
          .some(node => node.kind === 'reference' && node.scope === 'parameters'),
        ),
      )
  const parameterSource = needsParameters ? 'parameters.value' : '{}'
  const vueImports = [
    ...(needsParameters || stateRules.length > 0 ? ['computed'] : []),
    ...(fields.length > 0 || needsFieldSetter ? ['reactive'] : []),
    ...(hasNotices ? ['ref'] : []),
    ...(valueRules.length > 0 ? ['toRaw'] : []),
  ]
  const usesExpressions = stateRules.length > 0 || valueRules.length > 0
    || interactions.some(interaction => interactionExpressions(interaction.binding).length > 0)
  const generatedValueImports = [
    ...(stateRules.length > 0 ? [stateProjectionFunctionName(surface, context)] : []),
    ...(valueRules.length > 0 ? [valueSettlementFunctionName(surface, context)] : []),
  ]
  const imports = [
    ...(vueImports.length > 0 ? [`import { ${vueImports.join(', ')} } from 'vue'`] : []),
    ...(surfaceUsesRender(surface, context, 'dataset-table')
      ? ['import DemoDatasetTable from \'../../components/DemoDatasetTable.vue\'']
      : []),
    ...(surfaceUsesRender(surface, context, 'dataset-list')
      ? ['import DemoDatasetList from \'../../components/DemoDatasetList.vue\'']
      : []),
    ...(usesFieldItem ? ['import ConfigFormItem from \'../../components/ConfigFormItem.vue\''] : []),
    ...(needsValidation
      ? ['import { useFormValidation } from \'./composables/useFormValidation\'']
      : []),
    ...(hasNavigation
      ? [
          needsNavigationBridge ? 'import { useDemoNavigation } from \'../../demo-navigation.ts\'' : 'import { useRouter } from \'vue-router\'',
        ]
      : []),
    ...(interactions.some(needsExpressionHelpers) ? [demoValueImport] : []),
    ...(stateRules.length > 0 && !interactions.some(needsExpressionHelpers)
      ? ['import { mergeDemoNodeProps } from \'../../demo-values.ts\'']
      : []),
    ...(generatedValueImports.length > 0
      ? [`import { ${generatedValueImports.join(', ')} } from '../../demo-values.ts'`]
      : []),
    ...[...namedImports].sort(([left], [right]) => left.localeCompare(right)).map(
      ([moduleSpecifier, names]) =>
        `import { ${[...names].sort().join(', ')} } from ${sourceString(moduleSpecifier)}`,
    ),
    ...(surfaceUses(surface, 'datasetBindings') ? ['import { datasetViews } from \'../../data/datasets.ts\''] : []),
    ...(surfaceUses(surface, 'resourceBindings') ? ['import { resources } from \'../../data/resources.ts\''] : []),
  ]
  const setDemoFieldsBody
    = valueRules.length > 0
      ? `const previousValues = structuredClone(toRaw(values))
  const candidateValues = { ...previousValues, ...structuredClone(patch) }
  const settledValues = ${valueSettlementFunctionName(surface, context)}(previousValues, candidateValues, changedNodeIds, ${parameterSource})
  Object.keys(values).forEach((field) => {
    if (!Object.hasOwn(settledValues, field))
      delete values[field]
  })
  Object.assign(values, settledValues)`
      : 'Object.assign(values, structuredClone(patch))'
  const interactionScript = [
    hasNavigation ? (needsNavigationBridge ? 'const navigation = useDemoNavigation()' : 'const router = useRouter()') : '',
    hasNotices ? 'const notice = ref(\'\')' : '',
    needsFieldSetter
      ? `function setDemoFields(patch: Readonly<Record<string, unknown>>, changedNodeIds: readonly string[] = []): void {
  ${setDemoFieldsBody}
}`
      : '',
    interactionHandlersSource(
      surface,
      context,
      'values',
      stateRules.length > 0 ? 'reactionProjection.value.states' : '{}',
      'navigation',
      needsValidation ? 'validation' : undefined,
      !needsNavigationBridge,
    ),
  ]
  const projectionScript
    = stateRules.length > 0
      ? `const reactionProjection = computed(() => ${stateProjectionFunctionName(surface, context)}(values, ${parameterSource}))`
      : ''
  const scopeUtilities = surface.valueScopes.length === 0
    ? ''
    : `function demoObject(value: unknown, nodeId: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(\`Value scope \${nodeId} must contain an object.\`)
  return value as Record<string, unknown>
}

function demoArray(value: unknown, nodeId: string): Record<string, unknown>[] {
  if (!Array.isArray(value) || value.some(item => !item || typeof item !== 'object' || Array.isArray(item)))
    throw new Error(\`Value scope \${nodeId} must contain object rows.\`)
  return value as Record<string, unknown>[]
}`
  const validationRuntime = needsValidation
    ? `const { validationErrors, validateFields${interactions.some(item => item.binding.validate) ? ', validation' : ''} } = useFormValidation(values${stateRules.length > 0 ? ', () => reactionProjection.value.states' : ''})`
    : ''
  const parametersScript = needsParameters
    ? `const props = defineProps<{ demoParameters?: Readonly<Record<string, unknown>> }>()
const parameters = computed<Record<string, unknown>>(() => ({
  ...${sourceJson(surfaceParameterDefaults(surface))},
  ...(props.demoParameters ?? {}),
}))`
    : ''
  const modelFields = fields.filter(node => fieldScopeChain(surface, node.id).length === 0)
    .sort((left, right) => left.field.localeCompare(right.field))
  const needsRecordValues = needsValueUpdate || needsFieldSetter || needsValidation || usesExpressions || surface.valueScopes.length > 0
  const modelType = fields.length > 0
    ? `interface FormValues${needsRecordValues ? ' extends Record<string, unknown>' : ''} {
${modelFields.map(node => `  ${/^[a-z_$][\w$]*$/iu.test(node.field) ? node.field : sourceString(node.field)}${node.defaultValue === undefined ? '?' : ''}: ${fieldModelType(node, componentForNode(node, context.components)) ?? 'unknown'}`).join('\n')}
}`
    : ''
  const valuesScript
    = fields.length > 0
      ? `const values = reactive<FormValues>(${sourceJson(initialValues)})`
      : usesExpressions || needsValidation ? 'const values: Record<string, unknown> = {}' : ''
  const updateScript = needsValueUpdate
    ? `function updateValue(targetValues: Record<string, unknown>, field: string, nodeId: string, payload: unknown): void {
  const target = payload && typeof payload === 'object' && 'target' in payload
    ? (payload as { target?: { checked?: unknown, value?: unknown, valueAsNumber?: number, type?: unknown } }).target
    : undefined
  const value = target?.type === 'checkbox'
    ? Boolean(target.checked)
    : target?.type === 'number' ? (target.value === '' ? null : target.valueAsNumber) : (target?.value ?? payload)
  ${valueRules.length > 0
    ? `if (targetValues === values)
    setDemoFields({ [field]: value }, [nodeId])
  else
    targetValues[field] = value`
    : 'targetValues[field] = value'}
}`
    : ''
  const script = [
    imports.join('\n'),
    modelType,
    parametersScript,
    valuesScript,
    projectionScript,
    scopeUtilities,
    validationRuntime,
    updateScript,
    ...interactionScript,
  ].filter(Boolean).join('\n\n')
  const body = surface.rootIds.flatMap(nodeId => renderRawNode(surface, nodeId, context, 3))
  const rootTag = surfaceRootTag(surface)
  const isCanvasPage = context.compilation.ir.identity.registryAdapter === 'studio'
  const header = isCanvasPage
    ? ''
    : `    <header class="${context.style.classes.surfaceHeader}">
      <h1${classAttribute(context.style.classes.surfaceTitle)}>${escapeHtml(surface.name)}</h1>
    </header>
`
  return `${script ? `<script setup lang="ts">\n${script}\n</script>\n\n` : ''}<template>
  <${rootTag} class="${isCanvasPage ? 'canvas-page' : context.style.classes.surface}">
${header}    <div class="${context.style.target === 'tailwind-v4' ? rawFormContentClass(surface) : context.style.classes.surfaceContent}">
${body.join('\n')}
    </div>
${hasNotices
  ? `    <div v-if="notice" class="page-notice">
      <span role="status">{{ notice }}</span>
      <button type="button" aria-label="Dismiss message" @click="notice = ''">×</button>
    </div>
`
  : ''}  </${rootTag}>
</template>
${context.style.target === 'css' || hasNotices || isCanvasPage
  ? `\n<style scoped>\n${context.style.target === 'css' ? rawFormLayoutCss(surface) : ''}${isCanvasPage ? '\n.canvas-page { width: 100%; padding: 28px; }' : ''}${hasNotices
    ? `\n.page-notice {
  position: fixed;
  z-index: 3000;
  inset: auto 16px 16px auto;
  display: flex;
  align-items: center;
  gap: 12px;
  max-width: min(360px, calc(100vw - 32px));
  border-radius: 6px;
  padding: 8px 12px;
  background: #21344c;
  color: #fff;
  overflow-wrap: anywhere;
}
.page-notice button {
  border: 0;
  font: inherit;
  color: inherit;
  background: transparent;
  cursor: pointer;
}`
    : ''}\n</style>\n`
  : ''}`
}

function fieldRequired(node: SourceFieldNode): { required?: boolean, message?: string } {
  return {
    ...(node.required === undefined ? {} : { required: node.required }),
    ...(node.requiredMessage === undefined ? {} : { message: node.requiredMessage }),
  }
}

function validationFields(surface: SourceSurface, context: EmitContext): readonly SourceValidationFieldEmission[] {
  const plan = context.validation.surfaces.find(item => item.surfaceId === surface.id)
  if (!plan)
    throw new Error(`Validation emission plan is missing Surface ${surface.id}.`)
  return plan.fields
}

function validationIdentifier(surface: SourceSurface, context: EmitContext, nodeId: string): string | undefined {
  const index = validationFields(surface, context).findIndex(item => item.nodeId === nodeId)
  return index < 0 ? undefined : `compiledValidation${index + 1}`
}

function compiledValidationSource(surface: SourceSurface, context: EmitContext): string {
  return validationFields(surface, context).map(
    (field, index) =>
      `const compiledValidation${index + 1} = ${SOURCE_CONFIG_FORM_RULE_COMPILER.importName}(${sourceJson(field.ruleSet as unknown as ModelJsonValue)})`,
  ).join('\n')
}

function configNodeSource(
  surface: SourceSurface,
  nodeId: string,
  context: BindingEmitContext,
  interactions: readonly EmittedInteraction[],
  depth: number,
): string {
  const node = surface.nodesById[nodeId]
  if (!node)
    throw new Error(`Missing compiled node: ${nodeId}`)
  const resolution = componentForNode(node, context.components)
  const indent = '  '.repeat(depth)
  const childIndent = '  '.repeat(depth + 1)
  const lines = [
    `${indent}{`,
    `${childIndent}id: ${sourceString(node.id)},`,
    `${childIndent}component: ${sourceString(resolution.configComponent)},`,
  ]
  const text = node.kind === 'element' && typeof node.props.text === 'string' ? node.props.text : undefined
  const properties = nodeProperties(surface, node, resolution, context.style)
    .filter(property => !(node.kind === 'field' && property.key === resolution.valueProp)
      && !(text !== undefined && property.key === 'text'))
  const listeners = new Map<string, string[]>()
  for (const interaction of interactions.filter(item => item.binding.nodeId === node.id)) {
    const handlers = listeners.get(interaction.listenerProp) ?? []
    handlers.push(interaction.listenerName)
    listeners.set(interaction.listenerProp, handlers)
  }
  const valueHandler = valueDependencyHandlerNames(surface, context).get(node.id)
  if (node.kind === 'field' && valueHandler && resolution.trigger) {
    const listenerProp = eventListenerProp(resolution.trigger)
    listeners.set(listenerProp, [...(listeners.get(listenerProp) ?? []), valueHandler])
  }
  for (const [key, handlers] of listeners) {
    if (handlers.length !== 1) {
      throw new Error(`ConfigForm binding cannot preserve multiple listeners for ${surface.id}/${node.id}/${key}.`)
    }
    properties.push({
      key,
      expression: handlers[0]!,
    })
  }
  if (properties.length > 0) {
    lines.push(`${childIndent}props: {`)
    for (const property of properties)
      lines.push(`${childIndent}  ${sourceString(property.key)}: ${property.expression},`)
    lines.push(`${childIndent}},`)
  }
  if (text !== undefined)
    lines.push(`${childIndent}slots: { default: () => ${sourceString(text)} },`)
  const bindingAttrs = context.style.bindingAttributes()
  if (Object.keys(bindingAttrs.cellAttrs).length > 0)
    lines.push(`${childIndent}cellAttrs: ${sourceJson(bindingAttrs.cellAttrs)},`)
  const span = node.placement.props.span
  if (typeof span === 'number')
    lines.push(`${childIndent}span: ${span},`)
  if (node.kind === 'field') {
    const validation = validationFields(surface, context).find(item => item.nodeId === node.id)
    const compiledValidation = validationIdentifier(surface, context, node.id)
    lines.push(`${childIndent}field: ${sourceString(node.field)},`)
    if (node.label !== undefined)
      lines.push(`${childIndent}label: ${sourceString(node.label)},`)
    for (const key of ['description', 'help', 'warning'] as const) {
      if (node[key] !== undefined)
        lines.push(`${childIndent}${key}: ${sourceString(node[key])},`)
    }
    if (node.defaultValue !== undefined)
      lines.push(`${childIndent}defaultValue: ${sourceJson(node.defaultValue)},`)
    if (node.validateOn.length > 0)
      lines.push(`${childIndent}validateOn: ${sourceJson(node.validateOn as unknown as ModelJsonValue)},`)
    if (node.required === true)
      lines.push(`${childIndent}required: true,`)
    if (node.requiredMessage !== undefined)
      lines.push(`${childIndent}requiredMessage: ${sourceString(node.requiredMessage)},`)
    if (Object.keys(bindingAttrs.fieldAttrs).length > 0)
      lines.push(`${childIndent}fieldAttrs: ${sourceJson(bindingAttrs.fieldAttrs)},`)
    if (compiledValidation)
      lines.push(`${childIndent}schema: ${compiledValidation}.schema,`)
    if (compiledValidation && validation?.attachValidator)
      lines.push(`${childIndent}validator: ${compiledValidation}.validator,`)
    if (resolution.valueProp)
      lines.push(`${childIndent}valueProp: ${sourceString(resolution.valueProp)},`)
    if (resolution.trigger)
      lines.push(`${childIndent}trigger: ${sourceString(resolution.trigger)},`)
    if (resolution.blurTrigger)
      lines.push(`${childIndent}blurTrigger: ${sourceString(resolution.blurTrigger)},`)
  }
  if (node.kind === 'layout') {
    if (node.valueScope !== undefined)
      lines.push(`${childIndent}valueScope: ${sourceJson(node.valueScope)} as const,`)
    lines.push(`${childIndent}slots: {`)
    for (const [slot, children] of Object.entries(node.slots).sort(([left], [right]) => left.localeCompare(right))) {
      lines.push(`${childIndent}  ${sourceString(slot)}: [`)
      for (const childId of children)
        lines.push(configNodeSource(surface, childId, context, interactions, depth + 3))
      lines.push(`${childIndent}  ],`)
    }
    lines.push(`${childIndent}},`)
  }
  lines.push(`${indent}},`)
  return lines.join('\n')
}

function surfaceInitialModel(surface: SourceSurface): ModelJsonObject {
  return createSourceInitialValues(surface)
}

const bindingHostSource = `export interface ConfigBindingResult {
  name: string
  value: unknown
}

export interface ConfigBindingActions {
  navigate: (surfaceId: string, parameters: Readonly<Record<string, unknown>>) => void | Promise<void>
  back: () => void
  open: (
    surfaceId: string,
    parameters: Readonly<Record<string, unknown>>,
    complete?: (result: ConfigBindingResult) => void,
  ) => void
  closeCurrent: (result?: ConfigBindingResult) => void
  closeAll: () => void
  notify: (message: string) => void
}

export interface ConfigBindingValidationRequest {
  surfaceId: string
  scope: 'surface' | 'fields'
  fieldIds: readonly string[]
}

export interface ConfigBindingValidation {
  validate: (request: ConfigBindingValidationRequest) => Promise<boolean>
}
`

function bindingEntrySource(context: BindingEmitContext): string {
  const styles = new Set(context.binding.styleImports)
  for (const { library } of context.components.values()) {
    const style = library?.stylesheet
    if (style && Object.hasOwn(context.binding.dependencies, packageNameFromSpecifier(style) ?? ''))
      styles.add(style)
  }
  const lines = [
    context.style.bindingEntrySource([...styles].sort().map(style => `import ${sourceString(style)}`)).trimEnd(),
  ]
  for (const surfaceId of context.compilation.ir.surfaceOrder) {
    const surface = context.compilation.ir.surfacesById[surfaceId]
    if (!surface)
      continue
    const suffix = surfaceFunctionSuffix(surface, context)
    const prefix = `${suffix[0]?.toLowerCase() ?? 's'}${suffix.slice(1)}`
    const exports = [
      `createFields as create${suffix}Fields`,
      `formConfig as ${prefix}FormConfig`,
      `initialModel as ${prefix}InitialModel`,
      ...(stateInteractions(surface).length > 0
        ? [`createReactionProjection as create${suffix}ReactionProjection`]
        : []),
    ]
    const path = `./surfaces/${context.surfaceDirectories.get(surface.id)}/config.ts`
    lines.push(`export { ${exports.join(', ')} } from ${sourceString(path)}`)
    if (emittedInteractions(surface, context).length > 0 || valueInteractions(surface).length > 0)
      lines.push(`export type { SurfaceConfigContext as ${suffix}ConfigContext } from ${sourceString(path)}`)
  }
  return `${lines.join('\n')}\n`
}

function bindingConfigSource(surface: SourceSurface, context: BindingEmitContext): string {
  assertSupportedInteractionScopes(surface)
  const interactions = emittedInteractions(surface, context)
  const stateRules = stateInteractions(surface)
  const valueRules = valueInteractions(surface)
  const valueHandlers = valueDependencyHandlerNames(surface, context)
  const hasContext = interactions.length > 0 || valueRules.length > 0
  const generatedValueImports = [
    ...(stateRules.length > 0 ? [stateProjectionFunctionName(surface, context)] : []),
    ...(valueRules.length > 0 ? [valueSettlementFunctionName(surface, context)] : []),
  ]
  const compiledValidations = validationFields(surface, context)
  const imports = [
    ...(compiledValidations.length > 0
      ? [
          `import { ${SOURCE_CONFIG_FORM_RULE_COMPILER.importName} } from ${sourceString(SOURCE_CONFIG_FORM_RULE_COMPILER.moduleSpecifier)}`,
        ]
      : []),
    ...(interactions.length > 0
      ? ['import type { ConfigBindingActions, ConfigBindingValidation } from \'../../host.ts\'']
      : []),
    ...(interactions.some(needsExpressionHelpers) ? [demoValueImport] : []),
    ...(generatedValueImports.length > 0
      ? [`import { ${generatedValueImports.join(', ')} } from '../../demo-values.ts'`]
      : []),
    ...(surfaceUses(surface, 'datasetBindings') ? ['import { datasetViews } from \'../../data/datasets.ts\''] : []),
    ...(surfaceUses(surface, 'resourceBindings') ? ['import { resources } from \'../../data/resources.ts\''] : []),
  ]
  const configContext = !hasContext
    ? ''
    : `export interface SurfaceConfigContext {
  ${interactions.length > 0 ? 'actions: ConfigBindingActions\n  validation: ConfigBindingValidation\n  ' : ''}values: { value: Record<string, unknown> }
  parameters: { readonly value: Readonly<Record<string, unknown>> }
}

`
  const setDemoFieldsBody
    = valueRules.length > 0
      ? `const candidateValues = { ...values.value, ...structuredClone(patch) }
    try {
      const settledValues = ${valueSettlementFunctionName(surface, context)}(committedValues, candidateValues, changedNodeIds, parameters.value)
      values.value = settledValues
      committedValues = structuredClone(settledValues)
    }
    catch (error) {
      values.value = structuredClone(committedValues)
      throw error
    }`
      : 'values.value = { ...values.value, ...structuredClone(patch) }'
  const valueHandlerSource = [...valueHandlers]
    .map(
      ([nodeId, handlerName]) =>
        `  function ${handlerName}(): void {\n    setDemoFields({}, [${sourceString(nodeId)}])\n  }`,
    )
    .join('\n\n')
  const projectionStates
    = stateRules.length > 0
      ? `${stateProjectionFunctionName(surface, context)}(values.value, parameters.value).states`
      : '{}'
  const interactionSource = !hasContext
    ? ''
    : `  const { ${interactions.length > 0 ? 'validation, ' : ''}parameters, values } = context
  ${valueRules.length > 0 ? 'let committedValues = structuredClone(values.value)\n' : ''}

${interactionUtilitiesSource('values.value', setDemoFieldsBody).split('\n').map(line => `  ${line}`).join('\n')}

${interactionHandlersSource(
  surface,
  context,
  'values.value',
  projectionStates,
  'context.actions',
  interactions.length > 0 ? 'validation' : undefined,
  false,
  'context.actions.notify',
).split('\n').map(line => `  ${line}`).join('\n')}

${valueHandlerSource}

`
  const projectionExport
    = stateRules.length > 0
      ? `export function createReactionProjection(
  values: Readonly<Record<string, unknown>>,
  parameters: Readonly<Record<string, unknown>>,
) {
  return ${stateProjectionFunctionName(surface, context)}(values, parameters)
}

`
      : ''
  const validationDeclarations = compiledValidationSource(surface, context)
  const bindingAttrs = context.style.bindingAttributes()
  const { readonly: _readonly, ...layout } = surface.form
  const formConfig = {
    ...layout,
    ...(Object.keys(bindingAttrs.formAttrs).length > 0 ? { formAttrs: bindingAttrs.formAttrs } : {}),
    ...(Object.keys(bindingAttrs.layoutAttrs).length > 0 ? { layoutAttrs: bindingAttrs.layoutAttrs } : {}),
    ...(Object.keys(bindingAttrs.cellAttrs).length > 0 ? { cellAttrs: bindingAttrs.cellAttrs } : {}),
  }
  return `${imports.join('\n')}${imports.length ? '\n\n' : ''}${validationDeclarations}${validationDeclarations ? '\n\n' : ''}export const initialModel = ${sourceJson(surfaceInitialModel(surface))}

${projectionExport}${configContext}export function createFields(${hasContext ? 'context: SurfaceConfigContext' : ''}) {
${interactionSource}  return [
${surface.rootIds.map(nodeId => configNodeSource(surface, nodeId, context, interactions, 2)).join('\n')}
  ]
}

export const formConfig = ${sourceJson(formConfig)}
`
}

function bindingSurfaceSource(surface: SourceSurface, context: BindingEmitContext): string {
  assertSupportedInteractionScopes(surface)
  const interactions = emittedInteractions(surface, context)
  const stateRules = stateInteractions(surface)
  const valueRules = valueInteractions(surface)
  const hasContext = interactions.length > 0 || valueRules.length > 0
  const rootTag = surfaceRootTag(surface)
  return `<script setup lang="ts">
${interactions.length > 0 ? 'import type { ConfigBindingActions, ConfigBindingValidation } from \'../../host.ts\'\n' : ''}import { computed, shallowRef } from 'vue'
import { ${context.binding.component.importName} } from ${sourceString(context.binding.component.moduleSpecifier)}
import { ${context.binding.useForm.importName} } from ${sourceString(context.binding.useForm.moduleSpecifier)}
import { ${stateRules.length > 0 ? 'createReactionProjection, ' : ''}createFields, formConfig, initialModel } from './config.ts'

const props = defineProps<{
  demoParameters?: Readonly<Record<string, unknown>>
  ${interactions.length > 0 ? 'actions: ConfigBindingActions\n  ' : ''}}>()
const parameters = computed<Record<string, unknown>>(() => ({
  ...${sourceJson(surfaceParameterDefaults(surface))},
  ...(props.demoParameters ?? {}),
}))

const values = shallowRef<Record<string, unknown>>(structuredClone(initialModel))

${
  interactions.length > 0
    ? `const validation: ConfigBindingValidation = {
  async validate(request) {
    if (request.surfaceId !== ${sourceString(surface.id)})
      return false
    if (request.scope === 'surface')
      return form.validate()
    if (request.fieldIds.length === 0)
      return false
    for (const nodeId of request.fieldIds) {
      const instances = form.listFieldInstances(nodeId)
      if (instances.length === 0)
        return false
      for (const instance of instances) {
        if (!(await form.validateInstance(instance.address)))
          return false
      }
    }
    return true
  },
}

`
    : ''
}const fields = createFields(${hasContext ? `{ ${interactions.length > 0 ? 'get actions() { return props.actions }, validation, ' : ''}parameters, values }` : ''})
${stateRules.length > 0 ? 'const reactionProjection = computed(() => createReactionProjection(values.value, parameters.value))\n' : ''}const form = ${context.binding.useForm.importName}({ values, fields${surface.form.readonly === undefined ? '' : `, readonly: () => ${surface.form.readonly}`}${stateRules.length > 0 ? ', reactionProjection: () => reactionProjection.value' : ''} })
</script>

<template>
  <${rootTag} class="${context.style.classes.surface}" data-surface-id="${escapeHtml(surface.id)}" data-surface-kind="${surface.kind}">
    <header class="${context.style.classes.surfaceHeader}">
      <h1${classAttribute(context.style.classes.surfaceTitle)}>${escapeHtml(surface.name)}</h1>
    </header>
    <${context.binding.component.importName}
      v-bind="formConfig"
      :form="form"
    />
  </${rootTag}>
</template>
`
}

function routerSource(compilation: ProjectCompilation, directories: ReadonlyMap<string, string>): string {
  const pages = compilation.ir.surfaceOrder.flatMap((surfaceId) => {
    const surface = compilation.ir.surfacesById[surfaceId]
    return surface?.kind === 'page' ? [surface] : []
  })
  const routes = pages.map(
    page =>
      `    { path: ${sourceString(page.route)}, name: ${sourceString(page.id)}, component: () => import('./surfaces/${directories.get(page.id)}/Surface.vue') },`,
  )
  const home = compilation.ir.surfacesById[compilation.ir.homeSurfaceId]
  const homeRoute = home?.kind === 'page' ? home.route : (pages[0]?.route ?? '/')
  const homeRedirect = homeRoute === '/'
    ? []
    : [`    { path: '/', redirect: ${sourceString(homeRoute)} },`]
  return `import { createRouter, createWebHistory } from 'vue-router'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
${homeRedirect.join('\n')}
${routes.join('\n')}
  ],
})
`
}

const demoValuesSource = `function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isDemoJsonValue(value: unknown, seen = new WeakSet<object>()): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean')
    return true
  if (typeof value === 'number')
    return Number.isFinite(value)
  if (typeof value !== 'object' || seen.has(value))
    return false
  seen.add(value)
  return Array.isArray(value)
    ? value.every(item => isDemoJsonValue(item, seen))
    : Object.values(value).every(item => isDemoJsonValue(item, seen))
}

export function readDemoPath(source: unknown, path: readonly string[]): unknown {
  let current = source
  for (const segment of path) {
    if (!isRecord(current) || !Object.hasOwn(current, segment))
      return undefined
    current = current[segment]
  }
  return isDemoJsonValue(current) ? structuredClone(current) : undefined
}

export function requireDemoValue(value: unknown, operation: string): unknown {
  if (value === undefined)
    throw new Error(\`Demo expression \${operation} cannot consume a missing value.\`)
  return value
}

export function requireDemoBoolean(value: unknown, operation: string): boolean {
  const present = requireDemoValue(value, operation)
  if (typeof present !== 'boolean')
    throw new Error(\`Demo expression \${operation} requires a boolean.\`)
  return present
}

export function requireDemoNumber(value: unknown, operation: string): number {
  const present = requireDemoValue(value, operation)
  if (typeof present !== 'number' || !Number.isFinite(present))
    throw new Error(\`Demo expression \${operation} requires a finite number.\`)
  return present
}

export function requireDemoString(value: unknown, operation: string): string {
  const present = requireDemoValue(value, operation)
  if (typeof present !== 'string')
    throw new Error(\`Demo expression \${operation} requires a string.\`)
  return present
}

export function demoValuesEqual(left: unknown, right: unknown): boolean {
  if (left === right)
    return true
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right)
      && left.length === right.length
      && left.every((item, index) => demoValuesEqual(item, right[index]))
  }
  if (!isRecord(left) || !isRecord(right))
    return false
  const leftKeys = Object.keys(left).sort()
  const rightKeys = Object.keys(right).sort()
  return leftKeys.length === rightKeys.length
    && leftKeys.every((key, index) => key === rightKeys[index] && demoValuesEqual(left[key], right[key]))
}

export function compareDemoValues(left: unknown, right: unknown, operator: '>' | '>=' | '<' | '<='): boolean {
  const leftValue = requireDemoValue(left, operator)
  const rightValue = requireDemoValue(right, operator)
  if ((typeof leftValue !== 'number' || typeof rightValue !== 'number')
    && (typeof leftValue !== 'string' || typeof rightValue !== 'string')) {
    throw new Error(\`Demo expression \${operator} requires two numbers or two strings.\`)
  }
  if (operator === '>')
    return leftValue > rightValue
  if (operator === '>=')
    return leftValue >= rightValue
  if (operator === '<')
    return leftValue < rightValue
  return leftValue <= rightValue
}

export function calculateDemoNumber(left: unknown, right: unknown, operator: '+' | '-' | '*' | '/' | '%'): number {
  const leftValue = requireDemoNumber(left, operator)
  const rightValue = requireDemoNumber(right, operator)
  if ((operator === '/' || operator === '%') && rightValue === 0)
    throw new Error(\`Demo expression \${operator} cannot divide by zero.\`)
  const result = operator === '+'
    ? leftValue + rightValue
    : operator === '-'
      ? leftValue - rightValue
      : operator === '*'
        ? leftValue * rightValue
        : operator === '/'
          ? leftValue / rightValue
          : leftValue % rightValue
  if (!Number.isFinite(result))
    throw new Error(\`Demo expression \${operator} produced a non-finite result.\`)
  return result
}

export function demoLength(value: unknown): number {
  const present = requireDemoValue(value, 'length')
  if (typeof present !== 'string' && !Array.isArray(present))
    throw new Error('Demo expression length requires a string or array.')
  return present.length
}

export function demoIncludes(value: unknown, search: unknown): boolean {
  const present = requireDemoValue(value, 'includes')
  const searched = requireDemoValue(search, 'includes')
  if (typeof present === 'string')
    return present.includes(requireDemoString(searched, 'includes'))
  if (Array.isArray(present))
    return present.some(item => demoValuesEqual(item, searched))
  throw new Error('Demo expression includes requires string/string or array/JSON-value.')
}

export interface DemoReactionProjection {
  states: Record<string, Partial<Record<'visible' | 'disabled' | 'readonly' | 'required', boolean>>>
  props: Record<string, Record<string, unknown>>
}

export function writeDemoPath(
  target: Record<string, unknown>,
  path: readonly string[],
  value: unknown,
): void {
  let current = target
  path.forEach((segment, index) => {
    if (index === path.length - 1) {
      current[segment] = structuredClone(requireDemoValue(value, 'property projection'))
      return
    }
    const existing = current[segment]
    if (isRecord(existing)) {
      current = existing
      return
    }
    const nested: Record<string, unknown> = {}
    current[segment] = nested
    current = nested
  })
}

function mergeDemoRecords(
  target: Record<string, unknown>,
  patch: Readonly<Record<string, unknown>>,
): void {
  Object.entries(patch).forEach(([key, value]) => {
    if (isRecord(value) && isRecord(target[key])) {
      mergeDemoRecords(target[key], value)
      return
    }
    target[key] = structuredClone(value)
  })
}

export function mergeDemoNodeProps(
  baseline: Readonly<Record<string, unknown>>,
  projected: Readonly<Record<string, unknown>> | undefined,
  state: DemoReactionProjection['states'][string] | undefined,
): Record<string, unknown> {
  const result: Record<string, unknown> = structuredClone({ ...baseline })
  if (projected)
    mergeDemoRecords(result, projected)
  for (const key of ['disabled', 'readonly', 'required'] as const) {
    if (state?.[key] !== undefined)
      result[key] = state[key]
  }
  if (state?.required !== undefined)
    result['aria-required'] = state.required ? 'true' : 'false'
  return result
}

export function demoRecordValueChanged(
  previous: Readonly<Record<string, unknown>>,
  candidate: Readonly<Record<string, unknown>>,
  field: string,
): boolean {
  const previousHas = Object.hasOwn(previous, field)
  const candidateHas = Object.hasOwn(candidate, field)
  return previousHas !== candidateHas || !demoValuesEqual(previous[field], candidate[field])
}
`

function demoNavigationSource(compilation: ProjectCompilation): string {
  const pageRoutes = Object.fromEntries(
    compilation.ir.surfaceOrder.flatMap((surfaceId) => {
      const surface = compilation.ir.surfacesById[surfaceId]
      return surface?.kind === 'page' ? [[surface.id, surface.route]] : []
    }),
  )
  return `import type { InjectionKey, ShallowRef } from 'vue'
import type { HistoryState, Router } from 'vue-router'
import { inject, provide, shallowReactive, shallowRef } from 'vue'

const demoPageRoutes: Readonly<Record<string, string>> = ${sourceJson(pageRoutes, 0)}
const demoHomeSurfaceId = ${sourceString(compilation.ir.homeSurfaceId)}

export interface DemoSurfaceResult {
  name: string
  value: unknown
}

export interface DemoPageEntry {
  instanceId: string
  surfaceId: string
  route: string
  parameters: Readonly<Record<string, unknown>>
}

export interface DemoOverlayEntry {
  instanceId: string
  surfaceId: string
  parameters: Readonly<Record<string, unknown>>
}

export interface DemoNavigation {
  overlays: readonly DemoOverlayEntry[]
  pageHistory: readonly DemoPageEntry[]
  currentPage: ShallowRef<DemoPageEntry>
  navigate: (surfaceId: string, parameters?: Readonly<Record<string, unknown>>) => Promise<void>
  back: () => void
  open: (
    surfaceId: string,
    parameters?: Readonly<Record<string, unknown>>,
    complete?: (result: DemoSurfaceResult) => void,
  ) => void
  closeCurrent: (result?: DemoSurfaceResult) => void
  closeAll: () => void
}

const demoNavigationKey: InjectionKey<DemoNavigation> = Symbol('demo-navigation')

function readHistoryPage(value: unknown): DemoPageEntry | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return undefined
  const entry = value as Partial<DemoPageEntry>
  if (typeof entry.instanceId !== 'string' || typeof entry.surfaceId !== 'string'
    || typeof entry.route !== 'string' || !entry.parameters || typeof entry.parameters !== 'object'
    || Array.isArray(entry.parameters) || demoPageRoutes[entry.surfaceId] !== entry.route) {
    return undefined
  }
  return {
    instanceId: entry.instanceId,
    surfaceId: entry.surfaceId,
    route: entry.route,
    parameters: structuredClone(entry.parameters),
  }
}

export function createDemoNavigation(router: Pick<Router, 'push' | 'back' | 'afterEach'>): DemoNavigation {
  const overlays = shallowReactive<DemoOverlayEntry[]>([])
  const pageHistory = shallowReactive<DemoPageEntry[]>([])
  const completions = new Map<string, (result: DemoSurfaceResult) => void>()
  const openers = new Map<string, HTMLElement>()
  let nextInstance = 1

  function createPageEntry(
    surfaceId: string,
    parameters: Readonly<Record<string, unknown>>,
  ): DemoPageEntry {
    const route = demoPageRoutes[surfaceId]
    if (!route)
      throw new Error(\`Unknown demo page: \${surfaceId}\`)
    const entry = {
      instanceId: \`\${surfaceId}-page-\${nextInstance}\`,
      surfaceId,
      route,
      parameters: structuredClone(parameters),
    }
    nextInstance += 1
    return entry
  }

  function publishPage(entry: DemoPageEntry): void {
    const existingIndex = pageHistory.findIndex(item => item.instanceId === entry.instanceId)
    if (existingIndex >= 0)
      pageHistory.splice(existingIndex + 1)
    else
      pageHistory.push(entry)
    currentPage.value = pageHistory.at(-1)!
  }

  const initialPage = createPageEntry(demoHomeSurfaceId, {})
  pageHistory.push(initialPage)
  const currentPage = shallowRef(initialPage)

  router.afterEach((to) => {
    if (typeof window === 'undefined')
      return
    const state = window.history.state as { demoPage?: unknown } | null
    const restored = readHistoryPage(state?.demoPage)
    if (restored) {
      publishPage(restored)
      return
    }
    if (typeof to.name !== 'string' || !demoPageRoutes[to.name])
      return
    const entry = currentPage.value.surfaceId === to.name && pageHistory.length === 1
      ? currentPage.value
      : createPageEntry(to.name, {})
    pageHistory.splice(0, pageHistory.length, entry)
    currentPage.value = entry
    window.history.replaceState({ ...window.history.state, demoPage: entry }, '')
  })

  async function navigate(surfaceId: string, parameters: Readonly<Record<string, unknown>> = {}): Promise<void> {
    const entry = createPageEntry(surfaceId, parameters)
    overlays.splice(0)
    completions.clear()
    openers.clear()
    await router.push({
      path: entry.route,
      force: true,
      state: { demoPage: entry } as unknown as HistoryState,
    })
    publishPage(entry)
  }

  function restoreFocus(opener: HTMLElement | undefined): void {
    if (!opener)
      return
    queueMicrotask(() => {
      if (opener.isConnected)
        opener.focus()
    })
  }

  function closeCurrent(result?: DemoSurfaceResult): void {
    const current = overlays.pop()
    if (!current)
      return
    const complete = completions.get(current.instanceId)
    const opener = openers.get(current.instanceId)
    completions.delete(current.instanceId)
    openers.delete(current.instanceId)
    if (result && complete)
      complete(structuredClone(result))
    restoreFocus(opener)
  }

  return {
    overlays,
    pageHistory,
    currentPage,
    navigate,
    back() {
      if (overlays.length > 0)
        closeCurrent()
      else if (pageHistory.length > 1) {
        pageHistory.pop()
        currentPage.value = pageHistory.at(-1)!
        router.back()
      }
    },
    open(surfaceId, parameters = {}, complete) {
      const instanceId = \`\${surfaceId}-\${nextInstance}\`
      overlays.push({
        instanceId,
        surfaceId,
        parameters: structuredClone(parameters),
      })
      if (complete)
        completions.set(instanceId, complete)
      if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement)
        openers.set(instanceId, document.activeElement)
      nextInstance += 1
    },
    closeCurrent,
    closeAll() {
      const opener = overlays.length > 0 ? openers.get(overlays[0]!.instanceId) : undefined
      overlays.splice(0)
      completions.clear()
      openers.clear()
      restoreFocus(opener)
    },
  }
}

export function provideDemoNavigation(navigation: DemoNavigation): void {
  provide(demoNavigationKey, navigation)
}

export function useDemoNavigation(): DemoNavigation {
  const navigation = inject(demoNavigationKey)
  if (!navigation)
    throw new Error('Demo navigation is not available.')
  return navigation
}
`
}

function controlledLengthSource(length: { value: number, unit: string }): string {
  return `${length.value}${length.unit}`
}

function overlaySource(
  surface: Exclude<SourceSurface, { kind: 'page' }>,
  componentName: string,
  style: SourceStyleBackend,
): string {
  const presentation = surface.presentation
  const size = presentation.kind === 'dialog' ? presentation.width.desktop : presentation.size.desktop
  const classes = style.classes
  const maskClass = presentation.mask ? '' : ` ${classes.overlayUnmasked}`
  const drawerPlacementClass = presentation.kind === 'drawer'
    ? {
        left: classes.overlayPanelDrawerLeft,
        right: classes.overlayPanelDrawerRight,
        top: classes.overlayPanelDrawerTop,
        bottom: classes.overlayPanelDrawerBottom,
      }[presentation.placement]
    : ''
  const panelClass
    = presentation.kind === 'dialog'
      ? `${classes.overlayPanel} ${classes.overlayPanelDialog}`
      : `${classes.overlayPanel} ${classes.overlayPanelDrawer} ${drawerPlacementClass}`
  return `    <dialog
      v-if="overlay.surfaceId === ${sourceAttributeString(surface.id)}"
      class="${classes.overlay}${maskClass}"
      :ref="element => registerOverlayDialog(overlay.instanceId, element)"
      :data-overlay-instance="overlay.instanceId"
      :aria-labelledby="${sourceAttributeString(`demo-overlay-title-${surface.id}-`)} + overlay.instanceId"
      @click.self="dismissOverlay(overlay.instanceId, ${presentation.close.mask})"
      @cancel="handleOverlayCancel($event, overlay.instanceId, ${presentation.close.escape})"
      @close="handleOverlayClose(overlay.instanceId)"
    >
      <div
        class="${panelClass}"
        :style="{ '--demo-overlay-size': ${sourceAttributeString(controlledLengthSource(size))} }"
      >
        <header class="${classes.overlayHeading}">
          <h2${classAttribute(classes.overlayTitle)} :id="${sourceAttributeString(`demo-overlay-title-${surface.id}-`)} + overlay.instanceId">${escapeHtml(presentation.title)}</h2>
          ${presentation.close.button ? `<button type="button" class="${classes.overlayClose}" aria-label="Close ${escapeHtml(presentation.title)}" @click="dismissOverlay(overlay.instanceId, true)">&times;</button>` : ''}
        </header>
        <${componentName} :demo-parameters="overlay.parameters" />
      </div>
    </dialog>`
}

function appSource(context: EmitContext): string {
  const { compilation, surfaceDirectories: directories } = context
  const overlays = compilation.ir.surfaceOrder.flatMap((surfaceId) => {
    const surface = compilation.ir.surfacesById[surfaceId]
    return surface && surface.kind !== 'page' ? [surface] : []
  })
  const usesNavigation = rawNeedsNavigationBridge(context)
  if (!usesNavigation) {
    return `<script setup lang="ts">
import { RouterView } from 'vue-router'
</script>

<template>
  <RouterView />
</template>
`
  }
  const componentNames = new Map(overlays.map((surface, index) => [surface.id, `OverlaySurface${index + 1}`]))
  const overlayImports = overlays.map(
    surface =>
      `import ${componentNames.get(surface.id)} from './surfaces/${directories.get(surface.id)}/Surface.vue'`,
  )
  const renderedOverlays = overlays.map(surface => overlaySource(surface, componentNames.get(surface.id)!, context.style)).join('\n')
  return `<script setup lang="ts">
import { nextTick } from 'vue'
import { RouterView } from 'vue-router'
import { createDemoNavigation, provideDemoNavigation } from './demo-navigation'
import { router } from './router'
${overlayImports.join('\n')}

const navigation = createDemoNavigation(router)
const { currentPage, overlays } = navigation
const overlayDialogs = new Map<string, HTMLDialogElement>()
provideDemoNavigation(navigation)

function registerOverlayDialog(instanceId: string, element: unknown): void {
  if (!(element instanceof HTMLDialogElement)) {
    overlayDialogs.delete(instanceId)
    return
  }
  overlayDialogs.set(instanceId, element)
  void nextTick(() => {
    if (overlayDialogs.get(instanceId) === element && element.isConnected && !element.open)
      element.showModal()
  })
}

function dismissOverlay(instanceId: string, allowed: boolean): void {
  if (allowed && overlays.at(-1)?.instanceId === instanceId)
    navigation.closeCurrent()
}

function handleOverlayCancel(event: Event, instanceId: string, allowed: boolean): void {
  event.preventDefault()
  dismissOverlay(instanceId, allowed)
}

function handleOverlayClose(instanceId: string): void {
  if (overlays.at(-1)?.instanceId === instanceId)
    navigation.closeCurrent()
}
</script>

<template>
  <RouterView v-slot="{ Component }">
    <component :is="Component" :key="currentPage.instanceId" :demo-parameters="currentPage.parameters" />
  </RouterView>
  <Teleport to="body">
    <template v-for="overlay in overlays" :key="overlay.instanceId">
${renderedOverlays}
    </template>
  </Teleport>
</template>
`
}

// The two built-in libraries export components under different names. Keep
// their template prefixes to avoid collisions in projects using both.
function libraryComponents(resolution: SourceComponentResolution): Map<string, string> | undefined {
  const { library, options, tag } = resolution
  if (!library || resolution.render !== 'component')
    return undefined
  const tags = [tag]
  if (options?.mode === 'children' && options.optionTag && options.optionTag !== 'option')
    tags.push(options.optionTag)
  if (library.packageName === 'element-plus' && library.plugin === 'ElementPlus' && tags.every(name => /^el-[a-z][a-z0-9-]*$/u.test(name)))
    return new Map(tags.map(name => [pascalIdentifier(name, ''), pascalIdentifier(name, '')]))
  if (library.packageName === 'ant-design-vue' && library.plugin === 'Antd' && tags.every(name => /^a-[a-z][a-z0-9-]*$/u.test(name)))
    return new Map(tags.map(name => [pascalIdentifier(name, ''), pascalIdentifier(name.slice(2), '')]))
  return undefined
}

function rawMainSource(components: ReadonlyMap<string, SourceComponentResolution>, style: SourceStyleBackend): string {
  const libraries = new Map<string, { plugin?: string, components: Map<string, string> }>()
  const styles = new Set<string>()
  for (const resolution of components.values()) {
    resolution.styleImports.forEach(style => styles.add(style))
    const { library } = resolution
    if (!library)
      continue
    if (library.stylesheet)
      styles.add(library.stylesheet)
    const entry = libraries.get(library.packageName) ?? { components: new Map<string, string>() }
    const names = libraryComponents(resolution)
    if (names)
      names.forEach((exported, name) => entry.components.set(name, exported))
    else
      entry.plugin = library.plugin
    libraries.set(library.packageName, entry)
  }
  const imports: string[] = []
  const registrations = ['.use(router)']
  for (const [packageName, library] of [...libraries].sort(([a], [b]) => a.localeCompare(b))) {
    if (library.plugin) {
      imports.push(`import ${library.plugin} from ${sourceString(packageName)}`)
      registrations.push(`.use(${library.plugin})`)
      continue
    }
    const names = [...library.components].sort(([a], [b]) => a.localeCompare(b))
    const bindings = names.map(([local, exported]) => local === exported ? local : `${exported} as ${local}`)
    imports.push(`import { ${bindings.join(', ')} } from ${sourceString(packageName)}`)
    for (const [local] of names)
      registrations.push(`.component(${sourceString(local)}, ${local})`)
  }
  return [
    'import { createApp } from \'vue\'',
    'import App from \'./App.vue\'',
    'import { router } from \'./router\'',
    ...imports,
    ...[...styles].sort().map(style => `import ${sourceString(style)}`),
    `import './${style.rawStyleFile.slice('src/'.length)}'`,
    '',
    'createApp(App)',
    ...registrations.map(registration => `  ${registration}`),
    '  .mount(\'#app\')',
    '',
  ].join('\n')
}

function sourceSurfaces(context: EmitContext): SourceSurface[] {
  return context.compilation.ir.surfaceOrder.flatMap((surfaceId) => {
    const surface = context.compilation.ir.surfacesById[surfaceId]
    return surface ? [surface] : []
  })
}

function rawNeedsNavigationBridge(context: EmitContext): boolean {
  return sourceSurfaces(context).some(
    surface =>
      surface.kind !== 'page' || surface.parameters.length > 0
      || surface.interactions.some(
        interaction => interaction.kind === 'primaryUiAction'
          && (interaction.action.kind === 'open' || interaction.action.kind === 'closeCurrent' || interaction.action.kind === 'closeAll'
            || (interaction.action.kind === 'navigate' && interaction.action.parameters.length > 0)),
      ),
  )
}

function demoValueFiles(context: EmitContext): SourceTextFile[] {
  const surfaces = sourceSurfaces(context)
  const needsDemoValues = surfaces.some(
    surface =>
      stateInteractions(surface).length > 0
      || valueInteractions(surface).length > 0
      || emittedInteractions(surface, context).some(needsExpressionHelpers),
  )
  if (!needsDemoValues)
    return []
  const interactionFunctions = surfaces
    .map(surface => surfaceInteractionFunctionsSource(surface, context))
    .filter(Boolean)
    .join('\n\n')
  return [textFile('src/demo-values.ts', 'typescript', `${demoValuesSource}\n${interactionFunctions}`)]
}

function rawCommonFiles(context: EmitContext): SourceTextFile[] {
  const { compilation } = context
  const surfaces = sourceSurfaces(context)
  const favicon = projectFavicon(context)
  const needsDemoNavigation = rawNeedsNavigationBridge(context)
  const needsDatasetTable = surfaces.some(surface => surfaceUsesRender(surface, context, 'dataset-table'))
  const needsDatasetList = surfaces.some(surface => surfaceUsesRender(surface, context, 'dataset-list'))
  const needsFieldItem = context.style.target === 'tailwind-v4'
    && surfaces.some(surface => Object.values(surface.nodesById).some(node => node.kind === 'field'))
  const theme = context.style.themeSource(compilation.ir.theme as ProjectTheme)
  return [
    textFile('index.html', 'text', htmlSource(compilation.ir.name, favicon.href)),
    textFile('src/App.vue', 'vue', appSource(context)),
    ...(needsDatasetTable
      ? [textFile('src/components/DemoDatasetTable.vue', 'vue', datasetTableComponentSource(context.style))]
      : []),
    ...(needsDatasetList
      ? [textFile('src/components/DemoDatasetList.vue', 'vue', datasetListComponentSource(context.style))]
      : []),
    ...(needsFieldItem
      ? [textFile('src/components/ConfigFormItem.vue', 'vue', configFormItemComponentSource())]
      : []),
    ...(surfaces.some(surface => surfaceUses(surface, 'datasetBindings'))
      ? [
          textFile(
            'src/data/datasets.ts',
            'typescript',
            `export const datasetViews = ${sourceJson(context.datasets.views as unknown as ModelJsonValue)} as const\n`,
          ),
        ]
      : []),
    ...(surfaces.some(surface => surfaceUses(surface, 'resourceBindings'))
      ? [textFile('src/data/resources.ts', 'typescript', resourcesSource(context.resources))]
      : []),
    ...(needsDemoNavigation ? [textFile('src/demo-navigation.ts', 'typescript', demoNavigationSource(compilation))] : []),
    ...demoValueFiles(context),
    textFile('src/router.ts', 'typescript', routerSource(compilation, context.surfaceDirectories)),
    textFile(context.style.rawStyleFile, 'css', context.style.stylesSource(compilation.ir.theme as ProjectTheme)),
    ...(theme ? [textFile('src/theme.css', 'css', theme)] : []),
    textFile('tsconfig.json', 'json', tsconfig),
    textFile('vite.config.ts', 'typescript', context.style.vitePluginSource),
  ]
}

function bindingCommonFiles(context: BindingEmitContext): SourceTextFile[] {
  const { compilation } = context
  const theme = context.style.themeSource(compilation.ir.theme as ProjectTheme)
  return [
    textFile('src/bindings.ts', 'typescript', bindingEntrySource(context)),
    textFile('src/data/datasets.ts', 'typescript', datasetsSource(context.datasets)),
    textFile('src/data/resources.ts', 'typescript', resourcesSource(context.resources)),
    ...demoValueFiles(context),
    textFile('src/host.ts', 'typescript', bindingHostSource),
    textFile(context.style.bindingStyleFile, 'css', context.style.stylesSource(compilation.ir.theme as ProjectTheme)),
    ...(theme ? [textFile('src/theme.css', 'css', theme)] : []),
    textFile('tsconfig.json', 'json', tsconfig),
    textFile('vite.config.ts', 'typescript', context.style.bindingVitePluginSource),
  ]
}

function assemble<T extends RawSourceFileSetV1 | ConfigBindingFileSetV1>(
  kind: T['kind'],
  entry: string,
  files: readonly SourceFile[],
): T {
  const sorted = [...files].sort((left, right) => left.path.localeCompare(right.path))
  const result = readSourceFileSet({ version: 1, kind, entry, files: sorted })
  if (!result.success)
    throw new Error(result.diagnostics.map(item => item.message).join('; '))
  return result.data as T
}

export function emitRawProject(
  compilation: ProjectCompilation,
  components: ReadonlyMap<string, SourceComponentResolution>,
  dependencies: Readonly<Record<string, string>>,
  datasets: CollectedSourceDatasets,
  resources: CollectedSourceResources,
  validation: SourceValidationEmissionPlan,
  style: SourceStyleBackend,
): RawSourceFileSetV1 {
  const surfaceDirectories = resolveSourceSurfaceDirectories(compilation.ir.surfaceOrder, {
    registryAdapter: compilation.ir.identity.registryAdapter,
    surfacesById: compilation.ir.surfacesById,
  })
  const context: EmitContext = { compilation, components, datasets, resources, surfaceDirectories, validation, style }
  const surfaceFiles = compilation.ir.surfaceOrder.flatMap((surfaceId) => {
    const surface = compilation.ir.surfacesById[surfaceId]
    if (!surface)
      return []
    const directory = surfaceDirectories.get(surfaceId)
    return [
      textFile(`src/surfaces/${directory}/Surface.vue`, 'vue', rawSurfaceSource(surface, context)),
      ...(rawValidatorNames(surface).size > 0
        ? [
            textFile(
              `src/surfaces/${directory}/validation.ts`,
              'typescript',
              rawValidationModuleSource(surface, validationFields(surface, context), {
                includeZod: style.target === 'tailwind-v4',
              }),
            ),
          ]
        : []),
      ...(rawNeedsValidation(surface, context)
        ? [
            textFile(
              `src/surfaces/${directory}/composables/useFormValidation.ts`,
              'typescript',
              rawValidationComposableSource(surface, stateInteractions(surface).length > 0),
            ),
          ]
        : []),
    ]
  })
  return assemble('raw-source', 'src/main.ts', [
    textFile('README.md', 'text', sourceHandoffReadme('raw-source', style.target)),
    ...rawCommonFiles(context),
    ...surfaceFiles,
    ...resources.files,
    ...projectFavicon(context).files,
    textFile(
      'package.json',
      'json',
      packageManifest(
        compilation.ir.name,
        {
          ...dependencies,
          ...(style.target === 'tailwind-v4' && validation.surfaces.some(surface => surface.fields.length > 0)
            ? RAW_ZOD_DEPENDENCY
            : {}),
        },
        true,
        style,
      ),
    ),
    textFile('src/main.ts', 'typescript', rawMainSource(components, style)),
  ])
}

export function emitBindingProject(
  compilation: ProjectCompilation,
  components: ReadonlyMap<string, SourceComponentResolution>,
  binding: SourceConfigFormBindingResolution,
  datasets: CollectedSourceDatasets,
  resources: CollectedSourceResources,
  validation: SourceValidationEmissionPlan,
  style: SourceStyleBackend,
): ConfigBindingFileSetV1 {
  const surfaceDirectories = uniqueSlugs(compilation.ir.surfaceOrder)
  const context: BindingEmitContext = {
    compilation,
    components,
    datasets,
    resources,
    surfaceDirectories,
    binding,
    validation,
    style,
  }
  const surfaceFiles = compilation.ir.surfaceOrder.flatMap((surfaceId) => {
    const surface = compilation.ir.surfacesById[surfaceId]
    if (!surface)
      return []
    const directory = surfaceDirectories.get(surfaceId)
    return [
      textFile(`src/surfaces/${directory}/Surface.vue`, 'vue', bindingSurfaceSource(surface, context)),
      textFile(`src/surfaces/${directory}/config.ts`, 'typescript', bindingConfigSource(surface, context)),
    ]
  })
  return assemble('config-bindings', 'src/bindings.ts', [
    textFile('README.md', 'text', sourceHandoffReadme('config-bindings', style.target)),
    ...bindingCommonFiles(context),
    ...surfaceFiles,
    ...resources.files,
    textFile(
      'package.json',
      'json',
      packageManifest(
        compilation.ir.name,
        {
          ...binding.dependencies,
          ...bindingValidationDependencies(context),
        },
        false,
        style,
      ),
    ),
  ])
}
