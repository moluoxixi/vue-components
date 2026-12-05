export interface ChatAttachment {
  id: string
  name: string
  mediaType: string
  data: string
}

export interface ChatReference<Target = unknown> {
  id: string
  label: string
  target: Target
}

export interface ChatAnnotation<Target = unknown> extends ChatReference<Target> {
  text: string
}

export interface ChatDraft<Target = unknown> {
  text: string
  attachments: ChatAttachment[]
  references: ChatReference<Target>[]
  annotations: ChatAnnotation<Target>[]
  annotationEdits?: ChatAnnotation<Target>[]
}

export type ChatReasoning = 'low' | 'medium' | 'high'

export type ChatWorkspaceLayout = 'bottom' | 'page'

export interface ChatModel {
  id: string
  label?: string
  images: boolean
  tools: boolean
  reasoning: readonly ChatReasoning[]
}

export interface ChatModelProfile {
  id: string
  provider: string
  baseURL?: string
  models: ChatModel[]
  discovery?: 'verified' | 'configured' | 'unavailable'
}

export interface ChatModelChoice {
  profile: string
  model: string
  reasoning?: ChatReasoning
}

export interface ChatUsage {
  input?: number
  output?: number
  total?: number
}

export interface ChatTool {
  id: string
  name: string
  status: 'running' | 'done' | 'error' | 'stopped'
  input?: unknown
  output?: unknown
  durationMs?: number
  error?: string
}

export interface ChatTask {
  id: string
  label: string
  status: 'pending' | 'running' | 'done' | 'error' | 'stopped'
  detail?: string
}

export type ChatProgressEvent
  = { type: 'delta', text: string }
    | { type: 'reset-text' }
    | { type: 'tool', tool: ChatTool }
    | { type: 'task', task: ChatTask }
    | { type: 'usage', usage: ChatUsage }

export type ChatTurnState = 'working' | 'draft' | 'applied' | 'discarded' | 'reverted' | 'done' | 'stopped' | 'interrupted' | 'error'

export interface ChatTurn<Target = unknown> {
  id: string
  prompt: string
  target?: string
  reply?: string
  state: ChatTurnState
  input?: ChatDraft<Target>
  guidance?: { id: string, transcript: string }[]
  tools?: ChatTool[]
  tasks?: ChatTask[]
  usage?: ChatUsage
}

export interface ChatHistoryEntry {
  id: string
  user: string
  assistant: string
}

export interface ChatHistorySummary {
  throughTurnId: string
  text: string
}

export interface ChatQueueEntry {
  id: string
  transcript: string
}

export interface ChatRun<Request extends ChatQueueEntry> {
  id: string
  request: Request
  controller: AbortController
  interruption?: 'stopped' | 'prioritized'
}

export interface ChatStorage {
  read: (key: string) => string | null | Promise<string | null>
  write: (key: string, value: string) => void | Promise<void>
}
