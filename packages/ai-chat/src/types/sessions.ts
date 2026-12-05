import type { ChatHistorySummary, ChatStorage, ChatTurn } from './chat'

export interface ChatSession<Turn extends ChatTurn, Draft, Pending> {
  id: string
  created: number
  archived?: boolean
  turns: Turn[]
  historySummary?: ChatHistorySummary
  draft: Draft
  pending: Pending[]
}

export interface ChatSessionOptions<Turn extends ChatTurn, Draft, Pending> {
  key: string
  newDraft: () => Draft
  storage?: ChatStorage
  onStorageError?: () => void
  /** Hosts can discard ephemeral data, for example attachment bytes in finished turns. */
  serialize?: (sessions: ChatSession<Turn, Draft, Pending>[]) => ChatSession<Turn, Draft, Pending>[]
}
