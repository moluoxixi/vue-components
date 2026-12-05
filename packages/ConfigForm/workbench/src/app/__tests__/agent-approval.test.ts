import type { ProjectOperation } from '@moluoxixi/config-form-model'
import type { StudioEditProposal } from '@moluoxixi/config-form-studio/client'
import { createStudioProject } from '@moluoxixi/config-form-studio'
import { describe, expect, it } from 'vitest'
import { canAutoApplyAgentProposal, resolveAgentApprovalMode } from '../services/agent-approval'

const document = createStudioProject({ id: 'approval', name: 'Approval', preset: 'studio' })
const surfaceId = document.homeSurfaceId
const surface = document.surfacesById[surfaceId]!
surface.graph.root = [{ nodeId: 'button', placement: {} }]
surface.graph.nodesById.button = { id: 'button', kind: 'element', component: 'native.button', props: { text: 'Send' } }
surface.interactions = [{ kind: 'primaryUiAction', id: 'notice', nodeId: 'button', trigger: 'activate', action: { kind: 'notify', message: 'Sent' } }]

function proposal(operations: ProjectOperation[], removed: string[] = []): StudioEditProposal {
  return { document, operations, explanation: '', removed }
}

describe('agent approval policy', () => {
  it('defaults to review and respects both the submitted and current level', () => {
    const change = proposal([{ type: 'node.props', surfaceId, nodeId: 'button', props: { text: 'Continue' } }])
    expect(resolveAgentApprovalMode('unknown')).toBe('review')
    expect(canAutoApplyAgentProposal(undefined, 'automatic', change)).toBe(false)
    expect(canAutoApplyAgentProposal('review', 'automatic', change)).toBe(false)
    expect(canAutoApplyAgentProposal('automatic', 'review', change)).toBe(false)
    expect(canAutoApplyAgentProposal('smart', 'smart', change)).toBe(true)
    expect(canAutoApplyAgentProposal('automatic', 'automatic', proposal([]))).toBe(false)
  })

  it('requires the highest level for structural and interaction edits', () => {
    const move = proposal([{ type: 'node.move', surfaceId, nodeId: 'button', target: { parentId: null, index: 0 } }])
    const interactions = proposal([{ type: 'surface.interactions', surfaceId, interactions: [...surface.interactions] }])
    for (const change of [move, interactions]) {
      expect(canAutoApplyAgentProposal('smart', 'automatic', change)).toBe(false)
      expect(canAutoApplyAgentProposal('automatic', 'smart', change)).toBe(false)
      expect(canAutoApplyAgentProposal('automatic', 'automatic', change)).toBe(true)
    }
  })

  it('fully applies validated deletions and replacements in automatic mode', () => {
    const changes = [
      proposal([{ type: 'node.remove', surfaceId, nodeId: 'button' }], ['Send']),
      proposal([{ type: 'node.settings', surfaceId, nodeId: 'button', settings: { kind: 'element', component: 'native.text' } }]),
      proposal([{ type: 'surface.interactions', surfaceId, interactions: [] }], ['Removed one interaction rule']),
    ]
    for (const change of changes) {
      expect(canAutoApplyAgentProposal('automatic', 'automatic', change)).toBe(true)
      expect(canAutoApplyAgentProposal('automatic', 'smart', change)).toBe(false)
    }
  })
})
