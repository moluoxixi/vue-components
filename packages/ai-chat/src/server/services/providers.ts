import type { ChatModel, ChatModelChoice, ChatModelProfile, ChatReasoning } from '../../protocol'
import type { ChatProviderConfig, ChatProviderFormat, ResolvedChatModel } from '../types'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogle } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'

const providers = {
  'openai-responses': { name: 'OpenAI', url: 'https://api.openai.com/v1' },
  'openai-chat-completions': { name: 'OpenAI compatible', url: 'https://api.openai.com/v1' },
  'anthropic-messages': { name: 'Anthropic', url: 'https://api.anthropic.com/v1' },
  'gemini': { name: 'Google Gemini', url: 'https://generativelanguage.googleapis.com/v1beta' },
}
const levels: ChatReasoning[] = ['low', 'medium', 'high']

function resolveEndpoint(config: ChatProviderConfig): string {
  const url = new URL(config.baseURL || providers[config.format].url)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
    throw new Error('Model endpoints must be HTTP(S) URLs without credentials, queries, or fragments.')
  return url.toString().replace(/\/$/, '')
}

function inferModel(format: ChatProviderFormat, id: string, label?: string): ChatModel {
  const reasoning = format.startsWith('openai-') && /^(?:gpt-5(?!.*-chat)|o[134](?:-|$))/.test(id)
    ? (id.includes('-pro') ? ['high'] as const : levels)
    : format === 'gemini' && /^gemini-(?:3[.-]|2\.5-)/.test(id)
      ? levels.filter(level => level !== 'medium' || /gemini-(?:2\.5|3.*flash)/.test(id))
      : format === 'anthropic-messages' && /^claude-(?:sonnet|opus)-4-[6-9]/.test(id) ? levels : []
  const images = format === 'gemini' || format === 'anthropic-messages'
    || (/^(?:gpt-(?:4o|4\.1|5)|o[134])/.test(id) && !id.includes('audio'))
  return { id, label, images, reasoning, tools: true }
}

function isChatModel(format: ChatProviderFormat, id: string): boolean {
  if (format.startsWith('openai-')) {
    if (/embedding|moderation|realtime|audio|transcribe|whisper|tts|image|sora|instruct|search|deep-research|computer-use|codex|davinci|babbage/i.test(id))
      return false
    // Compatible servers advertise their own chat model IDs.
    return format === 'openai-chat-completions' || /^(?:gpt-|o[134])/.test(id)
  }
  return format === 'anthropic-messages' ? id.startsWith('claude-') : id.startsWith('gemini-')
}

export function configuredChatProviders(env: Record<string, string | undefined>, prefix: string): ChatProviderConfig[] {
  const entries = env[`${prefix}_PROFILES`]
  if (entries) {
    let parsed: unknown
    try {
      parsed = JSON.parse(entries)
    }
    catch { throw new Error(`${prefix}_PROFILES must be a JSON array.`) }
    if (!Array.isArray(parsed) || !parsed.length || parsed.length > 12 || !parsed.every(isProviderConfig))
      throw new Error(`${prefix}_PROFILES must contain provider profiles with id, format, model and apiKey.`)
    return parsed
  }
  const format = env[`${prefix}_API_FORMAT`]
  const apiKey = env[`${prefix}_API_KEY`]?.trim()
  const model = env[`${prefix}_MODEL`]?.trim()
  const baseURL = env[`${prefix}_BASE_URL`]?.trim()
  if (!format && !apiKey && !model && !baseURL)
    return []
  const entry = { id: 'default', format, apiKey, model, baseURL }
  if (!isProviderConfig(entry))
    throw new Error(`Set ${prefix}_API_FORMAT, ${prefix}_MODEL and ${prefix}_API_KEY to configure a chat model.`)
  return [entry]
}

function isProviderConfig(value: unknown): value is ChatProviderConfig {
  if (!value || typeof value !== 'object')
    return false
  const config = value as Record<string, unknown>
  return typeof config.id === 'string' && /^[\w-]{1,48}$/.test(config.id)
    && typeof config.format === 'string' && Object.hasOwn(providers, config.format)
    && typeof config.apiKey === 'string' && Boolean(config.apiKey.trim())
    && typeof config.model === 'string' && Boolean(config.model.trim())
    && (config.baseURL === undefined || typeof config.baseURL === 'string')
    && (config.label === undefined || typeof config.label === 'string')
}

export function createChatModelRegistry(configs: readonly ChatProviderConfig[], request: typeof fetch = fetch) {
  const entries = new Map(configs.map((config) => {
    const baseURL = resolveEndpoint(config)
    const initial = { ...inferModel(config.format, config.model), ...config.capabilities, id: config.model }
    const profile: ChatModelProfile = { id: config.id, provider: config.label ?? providers[config.format].name, baseURL, models: [initial], discovery: 'configured' }
    return [config.id, { config, baseURL, profile, initial }] as const
  }))
  if (entries.size !== configs.length)
    throw new Error('Model profile IDs must be unique.')

  const first = entries.values().next().value
  let freshUntil = 0
  let update: Promise<ChatModelProfile[]> | undefined
  const profiles = () => [...entries.values()].map(entry => entry.profile)

  async function refreshModels(force = false): Promise<ChatModelProfile[]> {
    if (update)
      return update
    if (!force && Date.now() < freshUntil)
      return profiles()
    update = Promise.all([...entries.values()].map(async ({ config, baseURL, profile, initial }) => {
      try {
        const response = await request(`${baseURL}/models`, {
          headers: config.format === 'gemini'
            ? { 'x-goog-api-key': config.apiKey }
            : config.format === 'anthropic-messages'
              ? { 'x-api-key': config.apiKey, 'anthropic-version': '2023-06-01' }
              : { Authorization: `Bearer ${config.apiKey}` },
          redirect: 'error',
          signal: AbortSignal.timeout(5000),
        })
        if (!response.ok)
          throw new Error('Model discovery failed')
        const result = await response.json() as {
          data?: { id: string, display_name?: string }[]
          models?: { name: string, displayName?: string, supportedGenerationMethods?: string[] }[]
        }
        const choices = config.format === 'gemini'
          ? result.models?.filter(item => item.supportedGenerationMethods?.includes('generateContent')).map(item => ({ id: item.name?.replace(/^models\//, ''), label: item.displayName }))
          : result.data?.map(item => ({ id: item.id, label: item.display_name }))
        if (!choices)
          throw new Error('Model discovery returned an invalid catalogue')
        const allowed = new Map(choices.filter(item => typeof item.id === 'string' && isChatModel(config.format, item.id))
          .sort((left, right) => left.id.localeCompare(right.id))
          .map(item => [item.id, inferModel(config.format, item.id, item.label)]))
        allowed.delete(initial.id)
        profile.models = [initial, ...allowed.values()]
        profile.discovery = 'verified'
      }
      catch {
        profile.discovery = 'unavailable'
      }
      return profile
    })).finally(() => {
      freshUntil = Date.now() + 300_000
      update = undefined
    })
    return update
  }

  function resolve(choice?: ChatModelChoice): ResolvedChatModel | undefined {
    const entry = choice ? entries.get(choice.profile) : first
    if (!entry)
      return undefined
    const capabilities = choice ? entry.profile.models.find(item => item.id === choice.model) : entry.initial
    if (!capabilities || (choice?.reasoning && !capabilities.reasoning.includes(choice.reasoning)))
      return undefined
    const { apiKey, format } = entry.config
    const settings = { apiKey, baseURL: entry.baseURL }
    const effort = choice?.reasoning
    switch (format) {
      case 'openai-responses':
      case 'openai-chat-completions': {
        const provider = createOpenAI(settings)
        return { model: format === 'openai-responses' ? provider.responses(capabilities.id) : provider.chat(capabilities.id), capabilities, ...(effort ? { providerOptions: { openai: { reasoningEffort: effort } } } : {}) }
      }
      case 'anthropic-messages':
        return { model: createAnthropic(settings)(capabilities.id), capabilities, ...(effort ? { providerOptions: { anthropic: { effort, thinking: { type: 'adaptive' } } } } : {}) }
      case 'gemini': {
        const thinkingConfig: Record<string, string | number> | undefined = capabilities.id.startsWith('gemini-2.5')
          ? { thinkingBudget: effort === 'high' ? 8192 : effort === 'medium' ? 4096 : 1024 }
          : effort ? { thinkingLevel: effort } : undefined
        return { model: createGoogle(settings)(capabilities.id), capabilities, ...(effort && thinkingConfig ? { providerOptions: { google: { thinkingConfig } } } : {}) }
      }
    }
  }
  return { profiles, refreshModels, resolve }
}
