import type { ChatAnnotation } from '@moluoxixi/ai-chat'
import type { StudioLayerChatTarget } from '@moluoxixi/config-form-studio/client'

export interface CanvasAnnotationTarget {
  target: StudioLayerChatTarget
  anchor: { getBoundingClientRect: () => DOMRect, contextElement: HTMLElement, focus: (options?: FocusOptions) => void }
}

export type CanvasAnnotationMarker = ChatAnnotation<StudioLayerChatTarget> & { number: number }
