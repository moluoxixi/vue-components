import type { ProjectOperation } from '@moluoxixi/config-form-model'
import type { StudioEditProposal } from '@moluoxixi/config-form-studio/client'
import type { AgentApprovalMode } from '../types'
import { Hand } from '@lucide/vue'

export const AGENT_APPROVAL_PREFERENCE = 'moluoxixi.config-form.workbench.agent-approval'

export function resolveAgentApprovalMode(value: unknown): AgentApprovalMode {
  return value === 'smart' || value === 'automatic' ? value : 'review'
}

export function agentApprovalChoices(chinese: boolean) {
  return {
    label: chinese ? 'Agent 审批级别' : 'Agent approval level',
    options: [
      {
        value: 'review',
        label: chinese ? '每次审批' : 'Review every change',
        description: chinese ? '每次改动先审批' : 'Approve each change',
        icon: Hand,
      },
      {
        value: 'smart',
        label: chinese ? '智能审批' : 'Smart approval',
        description: chinese ? '属性和布局自动应用' : 'Auto-apply properties and layout',
      },
      {
        value: 'automatic',
        label: chinese ? '自动应用' : 'Apply automatically',
        description: chinese ? '全部改动，含交互和删除' : 'All edits, including deletions',
        tone: 'warning',
      },
    ] as const,
  }
}

const propertyAndLayoutChanges = new Set<ProjectOperation['type']>([
  'node.props',
  'node.placement',
  'surface.form',
  'surface.props',
])

export function canAutoApplyAgentProposal(
  requestedMode: AgentApprovalMode | undefined,
  currentMode: AgentApprovalMode,
  proposal: StudioEditProposal,
): boolean {
  const requested = resolveAgentApprovalMode(requestedMode)
  if (requested === 'review' || currentMode === 'review' || !proposal.operations.length)
    return false
  if (requested === 'automatic' && currentMode === 'automatic')
    return true
  return !proposal.removed.length && proposal.operations.every(operation => propertyAndLayoutChanges.has(operation.type))
}
