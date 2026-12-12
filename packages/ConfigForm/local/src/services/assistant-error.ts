import { publicChatError } from '@moluoxixi/ai-chat/server'
import { PreviewSessionError } from './preview-sessions'

export function assistantRequestError(error: unknown): PreviewSessionError {
  switch (publicChatError(error)) {
    case 'quota':
      return new PreviewSessionError('AI_QUOTA', '模型额度不足。请检查服务商账户的余额和用量上限，或切换可用的模型。', 429)
    case 'rate-limit':
      return new PreviewSessionError('AI_RATE_LIMIT', '模型请求过于频繁。请稍后重试。', 429)
    case 'limit-unknown':
      return new PreviewSessionError('AI_LIMIT_UNKNOWN', '服务商限制了本次请求，未说明具体原因。请检查额度和请求频率。', 429)
    case 'timeout':
      return new PreviewSessionError('AI_TIMEOUT', '模型响应超时。你可以重试这条消息。', 504)
    case 'network':
      return new PreviewSessionError('AI_NETWORK', '模型连接中断。请检查网络后重试。', 502)
    default:
      return new PreviewSessionError('AI_REQUEST_FAILED', '模型请求未完成。请检查本地服务的模型配置，或重新生成。', 502)
  }
}
