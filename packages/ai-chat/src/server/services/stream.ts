import type { LanguageModelUsage, ToolExecutionEndEvent, ToolExecutionStartEvent, UserModelMessage } from 'ai'
import type { ChatAttachment, ChatProgressEvent } from '../../protocol'

function preview(value: unknown): unknown {
  if (value === undefined)
    return undefined
  try {
    const json = JSON.stringify(value)
    return json && json.length > 6000 ? `${json.slice(0, 6000)}…` : value
  }
  catch { return undefined }
}

export function createChatStreamReporter(send: (event: ChatProgressEvent) => void) {
  const usage = { input: 0, output: 0, total: 0 }
  return {
    onToolExecutionStart({ toolCall }: ToolExecutionStartEvent): void {
      send({ type: 'tool', tool: { id: toolCall.toolCallId, name: toolCall.toolName, status: 'running', input: preview(toolCall.input) } })
    },
    onToolExecutionEnd({ toolCall, toolOutput, toolExecutionMs }: ToolExecutionEndEvent): void {
      const output = toolOutput.type === 'tool-result' ? toolOutput.output : undefined
      const failed = toolOutput.type === 'tool-error'
        || (output && typeof output === 'object' && (('success' in output && output.success === false) || 'error' in output))
      send({ type: 'tool', tool: {
        id: toolCall.toolCallId,
        name: toolCall.toolName,
        status: failed ? 'error' : 'done',
        output: preview(output),
        durationMs: toolExecutionMs,
        ...(toolOutput.type === 'tool-error' ? { error: 'Tool execution failed.' } : {}),
      } })
    },
    usage(part: LanguageModelUsage): void {
      usage.input += part.inputTokens ?? 0
      usage.output += part.outputTokens ?? 0
      usage.total += part.totalTokens ?? ((part.inputTokens ?? 0) + (part.outputTokens ?? 0))
      send({ type: 'usage', usage: { ...usage } })
    },
  }
}

export function chatModelContent(text: string, attachments: readonly ChatAttachment[] = [], allowImages = false): UserModelMessage['content'] {
  if (!attachments.length)
    return text
  const parts: Exclude<UserModelMessage['content'], string> = [{ type: 'text', text }]
  let size = 0
  if (attachments.length > 4)
    throw new Error('ATTACHMENT_LIMIT')
  for (const file of attachments) {
    size += file.data.length
    if (size > 2_000_000)
      throw new Error('ATTACHMENT_LIMIT')
    if (file.mediaType.startsWith('image/')) {
      if (!allowImages || !/^image\/(?:jpeg|png|webp|gif)$/.test(file.mediaType) || !/^data:image\/(?:jpeg|png|webp|gif);base64,[+\w/=]+$/i.test(file.data))
        throw new Error('ATTACHMENT_TYPE')
      parts.push({ type: 'image', image: file.data, mediaType: file.mediaType })
    }
    else {
      if (!/^(?:text\/(?:plain|markdown|csv)|application\/json)$/.test(file.mediaType))
        throw new Error('ATTACHMENT_TYPE')
      parts.push({ type: 'text', text: `\nAttached file (data): ${JSON.stringify(file.name)}\n${file.data}` })
    }
  }
  return parts
}

export function publicChatError(cause: unknown): 'rate-limit' | 'timeout' | 'cancelled' | 'network' | 'provider' {
  if (!cause || typeof cause !== 'object')
    return 'provider'
  if ('statusCode' in cause && cause.statusCode === 429)
    return 'rate-limit'
  if ('lastError' in cause && cause.lastError !== cause)
    return publicChatError(cause.lastError)
  if ('name' in cause && cause.name === 'AbortError')
    return 'cancelled'
  if ('name' in cause && cause.name === 'TimeoutError')
    return 'timeout'
  if ('name' in cause && ['AI_DownloadError', 'TypeError'].includes(String(cause.name)))
    return 'network'
  return 'provider'
}
