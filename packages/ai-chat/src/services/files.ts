import type { ChatAttachment } from '../types'

const validTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'text/plain', 'text/markdown', 'text/csv', 'application/json'])
const imageExtensions = /\.(?:png|webp|jpe?g|gif)$/i
const textExtensions = /\.(?:md|txt|csv|json|vue|ts|js|css|html)$/i

export async function prepareChatFiles(files: readonly File[], current: readonly ChatAttachment[], allowImages: boolean): Promise<ChatAttachment[]> {
  let size = current.reduce((total, file) => total + file.data.length, 0)
  if (current.length + files.length > 4)
    throw new Error('ATTACHMENT_LIMIT')
  const result: ChatAttachment[] = []
  for (const file of files) {
    const mediaType = validTypes.has(file.type) ? file.type : textExtensions.test(file.name) ? 'text/plain' : ''
    if (!mediaType || (!allowImages && (mediaType.startsWith('image/') || imageExtensions.test(file.name))))
      throw new Error('ATTACHMENT_TYPE')
    if (file.size > 1_500_000)
      throw new Error('ATTACHMENT_LIMIT')
    const data = mediaType.startsWith('image/')
      ? await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.addEventListener('load', () => resolve(String(reader.result)), { once: true })
          reader.addEventListener('error', () => reject(new Error('ATTACHMENT_READ')), { once: true })
          reader.readAsDataURL(file)
        })
      : await file.text()
    size += data.length
    if (size > 2_000_000)
      throw new Error('ATTACHMENT_LIMIT')
    result.push({ id: crypto.randomUUID(), name: file.name || 'attachment', mediaType, data })
  }
  return result
}
