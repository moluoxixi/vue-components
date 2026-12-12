import { writeProjectTransfer } from '@moluoxixi/config-form-model'
import { createStudioNode, createStudioProject } from '@moluoxixi/config-form-studio'

// A real, flat Studio page, not the model benchmark's unrenderable test.input.
// Clone two registered prototypes instead of cloning the entire catalog per row.
export async function projectJSON(size: number): Promise<string> {
  const preset = 'studio'
  const document = createStudioProject({ id: 'bench', name: `Workbench ${size}`, preset })
  const { graph } = document.surfacesById[document.homeSurfaceId]!
  const title = createStudioNode({ preset, component: 'native.title', id: 'title' }).nodesById.title!
  const input = createStudioNode({ preset, component: 'native.input', id: 'input', field: 'input' }).nodesById.input!
  for (let index = 0; index < size; index++) {
    const id = `row-${index}`
    const node = structuredClone(index < 4 ? title : input)
    node.id = id
    if (node.kind === 'field') {
      node.field = `field_${index}`
      node.label = `Field ${index}`
    }
    else {
      node.props = { ...node.props, text: `Title ${index}` }
    }
    graph.root.push({ nodeId: id, placement: { span: 24 } })
    graph.nodesById[id] = node
  }
  const transfer = await writeProjectTransfer({ document, readEmbedded: async () => undefined })
  if (!transfer.success)
    throw new Error(JSON.stringify(transfer.diagnostics))
  return JSON.stringify(transfer.data)
}
