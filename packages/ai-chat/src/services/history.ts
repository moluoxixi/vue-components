import type { ChatHistoryEntry, ChatHistorySummary, ChatTurn, ChatTurnState } from '../types'

const completedStates = new Set<ChatTurnState>(['applied', 'discarded', 'done', 'reverted'])

export function buildChatHistory(turns: readonly ChatTurn[], savedSummary?: ChatHistorySummary): {
  history: ChatHistoryEntry[]
  historySummary?: ChatHistorySummary
} {
  const through = savedSummary ? turns.findIndex(turn => turn.id === savedSummary.throughTurnId) : -1
  const history = turns.slice(through + 1).flatMap((turn) => {
    if (!turn.reply || !completedStates.has(turn.state))
      return []
    const input = turn.input
    return [{
      id: turn.id,
      user: [
        turn.prompt,
        ...(input?.annotations.map(note => note.text) ?? []),
        ...(input?.references.map(reference => `@${reference.label}`) ?? []),
        ...(input?.attachments.map(file => `Attachment: ${file.name}`) ?? []),
        ...(turn.guidance ?? []).map(note => note.transcript),
      ].filter(Boolean).join('\n'),
      assistant: `[${turn.state}] ${turn.reply}`,
    }]
  })
  return { history, historySummary: through >= 0 ? savedSummary : undefined }
}
