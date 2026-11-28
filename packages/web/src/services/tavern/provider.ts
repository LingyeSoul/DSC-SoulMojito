import type { AgentProvider } from '@dsc/contracts'
import { useSettings } from '../settings.js'

/** Sampling defaults for OpenAI-compatible endpoints. */
export const PROVIDER_TEMPERATURE = 0.8
export const PROVIDER_MAX_TOKENS = 1024
/** Context and response budgets passed to Tavern prompt building. */
export const CHAT_CONTEXT_TOKENS = 8192
export const CHAT_RESPONSE_TOKENS = 1024

/** Builds the Tavern provider from saved settings; null means the form is incomplete. */
export const getAgentProvider = (): AgentProvider | null => {
  const { apiKey, providerBaseUrl, providerModel } = useSettings.getState()
  const baseUrl = providerBaseUrl.trim()
  const model = providerModel.trim()
  if (!apiKey || baseUrl === '' || model === '') {
    return null
  }
  return {
    kind: 'openai-compatible',
    baseUrl,
    apiKey,
    model,
    temperature: PROVIDER_TEMPERATURE,
    maxTokens: PROVIDER_MAX_TOKENS,
  }
}