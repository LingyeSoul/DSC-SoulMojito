import type { AgentProvider, OpenAiCompatibleProvider, ReasoningEffort } from '@dsc/contracts'
import { REASONING_EFFORT_VALUES } from '@dsc/contracts'
import { isRecord } from '@dsc/contracts'

const isReasoningEffort = (value: string): value is ReasoningEffort =>
  (REASONING_EFFORT_VALUES as readonly string[]).includes(value)

const requireString = (record: Readonly<Record<string, unknown>>, field: string): string => {
  const value = record[field]
  if (typeof value !== 'string') {
    throw new Error(`provider: field "${field}" must be a string`)
  }
  return value
}

const requireNumber = (record: Readonly<Record<string, unknown>>, field: string): number => {
  const value = record[field]
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`provider: field "${field}" must be a finite number`)
  }
  return value
}

export const parseAgentProvider = (value: unknown): AgentProvider => {
  if (!isRecord(value)) {
    throw new Error('provider must be an object')
  }
  const kind = requireString(value, 'kind')
  if (kind === 'faux') {
    const scenario = requireString(value, 'scenario')
    if (scenario !== 'tools' && scenario !== 'slow' && scenario !== 'chat' && scenario !== 'novel' && scenario !== 'canon') {
      throw new Error(`provider: unknown faux scenario "${scenario}"`)
    }
    return { kind: 'faux', scenario }
  }
  if (kind === 'openai-compatible') {
    const reasoningEffort = requireString(value, 'reasoningEffort')
    if (!isReasoningEffort(reasoningEffort)) {
      throw new Error(`provider: unknown reasoningEffort "${reasoningEffort}"`)
    }
    const provider: OpenAiCompatibleProvider = {
      kind,
      baseUrl: requireString(value, 'baseUrl'),
      apiKey: requireString(value, 'apiKey'),
      model: requireString(value, 'model'),
      temperature: requireNumber(value, 'temperature'),
      maxTokens: requireNumber(value, 'maxTokens'),
      reasoningEffort,
    }
    if (provider.baseUrl.length === 0 || provider.model.length === 0) {
      throw new Error('provider: baseUrl and model must be non-empty')
    }
    if (provider.apiKey.length === 0) {
      throw new Error('provider: apiKey is required for OpenAI-compatible endpoints')
    }
    if (!Number.isInteger(provider.maxTokens) || provider.maxTokens <= 0) {
      throw new Error('provider: maxTokens must be a positive integer')
    }
    return provider
  }
  throw new Error(`provider: unknown kind "${kind}"`)
}
