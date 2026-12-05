import type { ModelMessage } from 'ai'
import type { ChatHistoryEntry, ChatHistorySummary } from '../../protocol'
import { Buffer } from 'node:buffer'

const summaryBatchTokens = 24_000
const summaryOutputTokens = 1_800

export function estimateChatTokens(text: string): number {
  return Math.ceil(Buffer.byteLength(text) / 3)
}

export async function prepareChatHistory(options: {
  history: readonly ChatHistoryEntry[]
  summary?: ChatHistorySummary
  tokenBudget: number
  summarize: (entries: readonly ChatHistoryEntry[], previous?: string) => Promise<string>
  onSummary: (summary: ChatHistorySummary) => void
}): Promise<ModelMessage[]> {
  const { history, tokenBudget, summarize, onSummary } = options
  let summary = options.summary
  const sizes = history.map(entry => estimateChatTokens(entry.user) + estimateChatTokens(entry.assistant) + 12)
  const summarySize = summary ? estimateChatTokens(summary.text) + 24 : 0
  let remaining = history
  if (sizes.reduce((total, size) => total + size, summarySize) > tokenBudget) {
    const recentBudget = Math.min(tokenBudget - summaryOutputTokens - 24, Math.max(Math.floor(tokenBudget / 2), sizes.at(-1) ?? 0))
    let boundary = sizes.length
    let recentSize = 0
    while (boundary > 0 && recentSize + sizes[boundary - 1]! <= recentBudget) {
      boundary--
      recentSize += sizes[boundary]!
    }
    remaining = history.slice(boundary)
    // Emit each complete prefix so a later timeout can resume from the last saved summary.
    for (let start = 0; start < boundary;) {
      let end = start + 1
      let batchSize = sizes[start]!
      while (end < boundary && batchSize + sizes[end]! <= summaryBatchTokens) {
        batchSize += sizes[end]!
        end++
      }
      const text = (await summarize(history.slice(start, end), summary?.text)).trim()
      if (!text || estimateChatTokens(text) > summaryOutputTokens)
        throw new Error('The conversation summary was empty or too long.')
      summary = { throughTurnId: history[end - 1]!.id, text }
      onSummary(summary)
      start = end
    }
  }

  const messages = remaining.flatMap<ModelMessage>(entry => [
    { role: 'user', content: entry.user },
    { role: 'assistant', content: entry.assistant },
  ])
  if (summary)
    messages.unshift({ role: 'user', content: `Earlier conversation summary for reference:\n${summary.text}` })
  return messages
}
