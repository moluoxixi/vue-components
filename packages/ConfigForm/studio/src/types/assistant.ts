import type { ChatAnnotation, ChatAttachment, ChatHistorySummary, ChatModelProfile, ChatProgressEvent, ChatReference } from '@moluoxixi/ai-chat/protocol'
import type { ProjectDocument, ProjectOperation } from '@moluoxixi/config-form-model'

export interface AssistantMessage {
  id: string
  role: 'user' | 'assistant' | 'update'
  text: string
}

/** Browser-safe session state. Provider secrets and SDK messages stay on the server. */
export interface LivePreviewSession {
  id: string
  document: ProjectDocument
  surfaceId: string
  revision: number
  savedRevision?: number
  dirty: boolean
  busy: boolean
  canUndo: boolean
  messages: AssistantMessage[]
}

export interface AssistantStatus {
  configured: boolean
  provider?: string
  model?: string
  profiles?: ChatModelProfile[]
}

export type AssistantChatEvent
  = { type: 'started', messageId: string }
    | { type: 'preview', revision: number }
    | { type: 'text', text: string }
    | { type: 'done' | 'stopped', message?: string }
    | { type: 'error', message: string }

export interface StudioEditProposal {
  document: ProjectDocument
  operations: ProjectOperation[]
  explanation: string
  removed: string[]
  surfaceId?: string
}

export interface StudioProposalGuidance {
  id: string
  message: string
  annotations?: ChatAnnotation<StudioLayerChatTarget>[]
  references?: ChatReference<StudioLayerChatTarget>[]
  attachments?: ChatAttachment[]
}

export interface StudioLayerChatTarget {
  surfaceId: string
  nodeId: string
  relatedNodeIds?: string[]
}

export type StudioProposalEvent
  = { type: 'progress', stage: 'context' | 'changes', count?: number }
    | ChatProgressEvent
    | { type: 'history-summary', summary: ChatHistorySummary }
    | { type: 'guidance', ids: string[] }
    | { type: 'proposal', data: StudioEditProposal }
    | { type: 'error', message: string, code?: string }
