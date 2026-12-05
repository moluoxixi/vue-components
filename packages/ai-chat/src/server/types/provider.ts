import type { LanguageModel } from 'ai'
import type { ChatModel } from '../../protocol'

export type ChatProviderFormat = 'openai-responses' | 'openai-chat-completions' | 'anthropic-messages' | 'gemini'

export interface ChatProviderConfig {
  id: string
  format: ChatProviderFormat
  apiKey: string
  model: string
  label?: string
  baseURL?: string
  capabilities?: Partial<Omit<ChatModel, 'id'>>
}

export interface ResolvedChatModel {
  model: Exclude<LanguageModel, string>
  providerOptions?: { [provider: string]: { [key: string]: string | number | boolean | { [key: string]: string | number | boolean } } }
  capabilities: ChatModel
}
