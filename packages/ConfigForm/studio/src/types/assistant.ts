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

export type StudioProposalEvent
  = { type: 'progress', stage: 'context' | 'changes', count?: number }
    | { type: 'proposal', data: StudioEditProposal }
    | { type: 'error', message: string }
