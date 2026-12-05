import type { ChatProgressEvent } from '@moluoxixi/ai-chat/protocol'

export interface CopyTextExample {
  text: string
  copyLabel: string
  copiedLabel: string
}

export type ExampleEvent = ChatProgressEvent
  | { type: 'example', example: CopyTextExample }
  | { type: 'done' }
  | { type: 'error', message: string }
