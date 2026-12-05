import type { ChatDraft, ChatModelChoice, ChatQueueEntry, ChatRun, ChatTurn } from '@moluoxixi/ai-chat'
import type { StudioEditProposal, StudioLayerChatTarget, StudioProposalGuidance } from '@moluoxixi/config-form-studio/client'
import type { PreviewViewport } from '../../../../studio'
import type { AgentApprovalMode } from '../../../types'

export interface AgentRequest extends ChatQueueEntry {
  surfaceId: string
  selectedIds: string[]
  message: string
  target: string
  input: ChatDraft<StudioLayerChatTarget>
  model?: ChatModelChoice
  approvalMode?: AgentApprovalMode
  context: { mode: 'edit' | 'preview' | 'fullscreen', breakpoint: PreviewViewport }
  guidance: StudioProposalGuidance[]
}

export type AgentRun = ChatRun<AgentRequest>

export interface AgentTurn extends ChatTurn<StudioLayerChatTarget> {
  changes?: number
  appliedVersion?: number
  appliedAutomatically?: boolean
  request?: Omit<AgentRequest, 'input'>
  pendingProposal?: { result: StudioEditProposal, base: string }
}
