import type {
  AgentProvider,
  CanonicalContextInput,
  MainToWorker,
  OpenAiCompatibleProvider,
  TavernMethod,
} from '@dsc/contracts'
import { PROTOCOL_VERSION, isRecord } from '@dsc/contracts'

const requireString = (record: Readonly<Record<string, unknown>>, field: string, context: string): string => {
  const value = record[field]
  if (typeof value !== 'string') {
    throw new Error(`${context}: field "${field}" must be a string`)
  }
  return value
}

const requireNumber = (record: Readonly<Record<string, unknown>>, field: string, context: string): number => {
  const value = record[field]
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${context}: field "${field}" must be a finite number`)
  }
  return value
}

const TAVERN_METHODS = new Set<TavernMethod>([
  'bootstrap',
  'character.import',
  'character.read',
  'character.export',
  'character.raw',
  'character.scripts',
  'character.scriptDocument',
  'template.render',
  'script.generate',
  'script.abort',
  'script.slash',
  'world.import',
  'world.export',
  'preset.import',
  'preset.export',
  'chat.create',
  'chat.list',
  'chat.read',
  'chat.send',
  'chat.abort',
  'chat.regenerate',
  'chat.swipe',
  'chat.continue',
  'chat.impersonate',
  'chat.compact',
  'backup.export',
  'backup.import',
])

const isTavernMethod = (value: string): value is TavernMethod =>
  TAVERN_METHODS.has(value as TavernMethod)

export const parseAgentProvider = (value: unknown): AgentProvider => {
  if (!isRecord(value)) {
    throw new Error('agent.run: provider must be an object')
  }
  const kind = requireString(value, 'kind', 'agent.run.provider')
  if (kind === 'faux') {
    const scenario = requireString(value, 'scenario', 'agent.run.provider')
    if (scenario !== 'tools' && scenario !== 'slow' && scenario !== 'chat') {
      throw new Error(`agent.run.provider: unknown faux scenario "${scenario}"`)
    }
    return { kind: 'faux', scenario }
  }
  if (kind === 'openai-compatible') {
    const provider: OpenAiCompatibleProvider = {
      kind,
      baseUrl: requireString(value, 'baseUrl', 'agent.run.provider'),
      apiKey: requireString(value, 'apiKey', 'agent.run.provider'),
      model: requireString(value, 'model', 'agent.run.provider'),
      temperature: requireNumber(value, 'temperature', 'agent.run.provider'),
      maxTokens: requireNumber(value, 'maxTokens', 'agent.run.provider'),
    }
    if (provider.baseUrl.length === 0 || provider.model.length === 0) {
      throw new Error('agent.run.provider: baseUrl and model must be non-empty')
    }
    if (provider.apiKey.length === 0) {
      throw new Error('agent.run.provider: apiKey is required for OpenAI-compatible endpoints')
    }
    if (!Number.isInteger(provider.maxTokens) || provider.maxTokens <= 0) {
      throw new Error('agent.run.provider: maxTokens must be a positive integer')
    }
    return provider
  }
  throw new Error(`agent.run.provider: unknown kind "${kind}"`)
}

const parseCanonicalContext = (value: unknown): CanonicalContextInput => {
  if (!isRecord(value)) {
    throw new Error('agent.run: canonicalContext must be an object')
  }
  return {
    characterName: requireString(value, 'characterName', 'agent.run.canonicalContext'),
    persona: requireString(value, 'persona', 'agent.run.canonicalContext'),
    worldInfo: requireString(value, 'worldInfo', 'agent.run.canonicalContext'),
    instructions: requireString(value, 'instructions', 'agent.run.canonicalContext'),
  }
}

interface TavernSession {
  readonly character: string
  readonly chatId: string
}

const parseTavernSession = (value: unknown): TavernSession | undefined => {
  if (value === undefined) {
    return undefined
  }
  if (!isRecord(value)) {
    throw new Error('agent.run.tavernSession must be an object')
  }
  return {
    character: requireString(value, 'character', 'agent.run.tavernSession'),
    chatId: requireString(value, 'chatId', 'agent.run.tavernSession'),
  }
}

export const parseMainToWorker = (value: unknown): MainToWorker => {
  if (!isRecord(value)) {
    throw new Error('worker message must be an object')
  }
  if (value.protocol !== PROTOCOL_VERSION) {
    throw new Error(`Unsupported protocol version: ${String(value.protocol)}`)
  }
  const type = requireString(value, 'type', 'worker message')
  if (type === 'agent.run') {
    const tavernSession = parseTavernSession(value['tavernSession'])
    return {
      type,
      protocol: PROTOCOL_VERSION,
      runId: requireString(value, 'runId', 'agent.run'),
      prompt: requireString(value, 'prompt', 'agent.run'),
      provider: parseAgentProvider(value.provider),
      canonicalContext: parseCanonicalContext(value.canonicalContext),
      ...(tavernSession === undefined ? {} : { tavernSession }),
    }
  }
  if (type === 'agent.abort') {
    return {
      type,
      protocol: PROTOCOL_VERSION,
      runId: requireString(value, 'runId', 'agent.abort'),
    }
  }
  if (type === 'storage.probe') {
    return {
      type,
      protocol: PROTOCOL_VERSION,
      probeId: requireString(value, 'probeId', 'storage.probe'),
    }
  }
  if (type === 'tavern.rpc') {
    const method = requireString(value, 'method', 'tavern.rpc')
    if (!isTavernMethod(method)) {
      throw new Error(`Unknown tavern method: ${method}`)
    }
    return {
      type,
      protocol: PROTOCOL_VERSION,
      id: requireString(value, 'id', 'tavern.rpc'),
      method,
      params: value['params'],
    }
  }
  throw new Error(`Unknown worker message type: ${type}`)
}