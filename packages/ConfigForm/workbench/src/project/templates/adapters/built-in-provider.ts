import type { ProjectSurface } from '@moluoxixi/config-form-model'
import type { BuiltInSeedDefinition, ProjectTemplateSeed, TemplateCatalogProvider } from '../types'
import { createBlankGraph, createProfileGraph, createTaskGraph } from './create-seed-graph'

function deepFreeze<T>(value: T): Readonly<T> {
  if (!value || typeof value !== 'object' || Object.isFrozen(value))
    return value
  Object.values(value).forEach(deepFreeze)
  return Object.freeze(value)
}

function createSeed(definition: BuiltInSeedDefinition): ProjectTemplateSeed {
  const base = {
    id: 'template-page',
    name: definition.adapter === 'studio' ? 'Blank page' : definition.task ? `${definition.task} form` : definition.category === 'blank' ? 'Blank form' : 'Profile form',
    graph: definition.task
      ? createTaskGraph(definition.adapter, definition.task)
      : definition.category === 'blank' ? createBlankGraph() : createProfileGraph(definition.adapter),
    parameters: [],
    outputs: [],
    interactions: [],
  }
  const surface: ProjectSurface = definition.kind === 'dialog'
    ? {
        ...base,
        id: 'template-dialog',
        kind: 'dialog',
        name: 'Blank dialog',
        presentation: {
          kind: 'dialog',
          title: 'Dialog title',
          width: { desktop: { value: 560, unit: 'px' }, mobile: { value: 92, unit: 'vw' } },
          mask: true,
          close: { escape: true, mask: true, button: true },
        },
      }
    : definition.kind === 'drawer'
      ? {
          ...base,
          id: 'template-drawer',
          kind: 'drawer',
          name: 'Blank drawer',
          presentation: {
            kind: 'drawer',
            title: 'Drawer title',
            placement: 'right',
            size: { desktop: { value: 480, unit: 'px' }, mobile: { value: 92, unit: 'vw' } },
            mask: true,
            close: { escape: true, mask: true, button: true },
          },
        }
      : {
          ...base,
          kind: 'page',
          route: '/',
        }
  return {
    manifest: {
      id: definition.id,
      version: 1,
      displayName: definition.displayName,
      description: definition.description,
      adapter: definition.adapter,
      category: definition.category,
      order: definition.order,
      tags: [...definition.tags],
      registry: {
        adapter: definition.adapter,
        components: Object.values(surface.graph.nodesById).map(node => ({ key: node.component })),
      },
      preview: { preferredViewport: 'desktop', surfaceId: surface.id },
    },
    surface,
  }
}

const BUILT_IN_TEMPLATE_SEEDS = deepFreeze([
  createSeed({
    adapter: 'element-plus',
    category: 'blank',
    description: 'An empty Element Plus form with responsive layout settings.',
    displayName: 'Element Plus blank form',
    id: 'element-blank',
    order: 10,
    tags: ['Element Plus', 'blank', 'empty'],
  }),
  createSeed({
    adapter: 'element-plus',
    category: 'blank',
    description: 'An empty reusable Element Plus dialog Surface.',
    displayName: 'Element Plus blank dialog',
    id: 'element-dialog',
    kind: 'dialog',
    order: 25,
    tags: ['Element Plus', 'dialog', 'overlay'],
  }),
  createSeed({
    adapter: 'element-plus',
    category: 'blank',
    description: 'An empty reusable Element Plus drawer Surface.',
    displayName: 'Element Plus blank drawer',
    id: 'element-drawer',
    kind: 'drawer',
    order: 26,
    tags: ['Element Plus', 'drawer', 'overlay'],
  }),
  createSeed({
    adapter: 'element-plus',
    category: 'starter',
    description: 'A responsive Element Plus profile form with name, role, and active fields.',
    displayName: 'Element Plus profile form',
    id: 'element-profile',
    order: 20,
    tags: ['Element Plus', 'profile', 'starter'],
  }),
  createSeed({
    adapter: 'antd-vue',
    category: 'blank',
    description: 'An empty Ant Design Vue form with responsive layout settings.',
    displayName: 'Ant Design Vue blank form',
    id: 'antd-blank',
    order: 30,
    tags: ['Ant Design Vue', 'blank', 'empty'],
  }),
  createSeed({
    adapter: 'antd-vue',
    category: 'starter',
    description: 'A responsive Ant Design Vue profile form with name, role, and active fields.',
    displayName: 'Ant Design Vue profile form',
    id: 'antd-profile',
    order: 40,
    tags: ['Ant Design Vue', 'profile', 'starter'],
  }),
  createSeed({
    adapter: 'antd-vue',
    category: 'blank',
    description: 'An empty reusable Ant Design Vue dialog Surface.',
    displayName: 'Ant Design Vue blank dialog',
    id: 'antd-dialog',
    kind: 'dialog',
    order: 45,
    tags: ['Ant Design Vue', 'dialog', 'overlay'],
  }),
  createSeed({
    adapter: 'antd-vue',
    category: 'blank',
    description: 'An empty reusable Ant Design Vue drawer Surface.',
    displayName: 'Ant Design Vue blank drawer',
    id: 'antd-drawer',
    kind: 'drawer',
    order: 46,
    tags: ['Ant Design Vue', 'drawer', 'overlay'],
  }),
  ...(['element-plus', 'antd-vue'] as const).flatMap((adapter, index) =>
    (['approval', 'survey'] as const).map((task, taskIndex) =>
      createSeed({
        adapter,
        category: 'starter',
        task,
        description:
          task === 'approval'
            ? 'A request form with required fields, amount limits and contextual help.'
            : 'A feedback form with rating, optional email and validation.',
        displayName: `${adapter === 'element-plus' ? 'Element Plus' : 'Ant Design Vue'} ${task} form`,
        id: `${adapter === 'element-plus' ? 'element' : 'antd'}-${task}`,
        order: 50 + index * 10 + taskIndex,
        tags: [task, 'task', 'validation', 'responsive', 'starter'],
      }),
    ),
  ),
] satisfies ProjectTemplateSeed[])

export function createStudioBlankSeed(kind: ProjectSurface['kind']): ProjectTemplateSeed {
  return createSeed({
    adapter: 'studio',
    category: 'blank',
    description: 'An empty canvas with built-in components and responsive layout.',
    displayName: kind === 'page' ? 'Blank page' : kind === 'dialog' ? 'Blank dialog' : 'Blank drawer',
    id: `studio-${kind}`,
    kind,
    order: 1,
    tags: ['blank', 'layout'],
  })
}

export function getBuiltInTemplateSeed(id: string): ProjectTemplateSeed | undefined {
  const seed = BUILT_IN_TEMPLATE_SEEDS.find(candidate => candidate.manifest.id === id)
  return seed ? structuredClone(seed) : undefined
}

export const builtInTemplateCatalogProvider: TemplateCatalogProvider = Object.freeze({
  id: 'built-in',
  async list() {
    return structuredClone(BUILT_IN_TEMPLATE_SEEDS)
  },
})
