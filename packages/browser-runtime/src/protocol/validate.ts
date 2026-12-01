import { TAVERN_METHOD_NAMES } from '@dsc/contracts'
import type {
  AgentProvider,
  CanonicalContextInput,
  MainToWorker,
  TavernMethod,
  TavernSandboxWrite,
} from '@dsc/contracts'
import { PROTOCOL_VERSION, isRecord } from '@dsc/contracts'
import { parseAgentProvider } from './provider.js'

const requireString = (record: Readonly<Record<string, unknown>>, field: string): string => {
  const value = record[field]
  if (typeof value !== 'string') {
    throw new Error(`worker message: field "${field}" must be a string`)
  }
  return value
}

const requireBoolean = (record: Readonly<Record<string, unknown>>, field: string): boolean => {
  const value = record[field]
  if (typeof value !== 'boolean') {
    throw new Error(`worker message: field "${field}" must be a boolean`)
  }
  return value
}

const parseSandboxWrites = (value: unknown): readonly TavernSandboxWrite[] => {
  if (!Array.isArray(value)) {
    throw new Error('worker message: field "writes" must be an array')
  }
  return value.map((entry, index) => {
    if (!isRecord(entry)) {
      throw new Error(`worker message: writes[${String(index)}] must be an object`)
    }
    const scope = entry['scope']
    if (scope !== 'chat' && scope !== 'global') {
      throw new Error(`worker message: writes[${String(index)}].scope must be "chat" or "global"`)
    }
    return { scope, name: requireString(entry, 'name'), value: entry['value'] }
  })
}

const isTavernMethod = (value: string): value is TavernMethod =>
  TAVERN_METHOD_NAMES.some((method) => method === value)

const parseCanonicalContext = (value: unknown): CanonicalContextInput => {
  if (!isRecord(value)) {
    throw new Error('agent.run: canonicalContext must be an object')
  }
  return {
    characterName: requireString(value, 'characterName'),
    persona: requireString(value, 'persona'),
    worldInfo: requireString(value, 'worldInfo'),
    instructions: requireString(value, 'instructions'),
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
    character: requireString(value, 'character'),
    chatId: requireString(value, 'chatId'),
  }
}

export const parseMainToWorker = (value: unknown): MainToWorker => {
  if (!isRecord(value)) {
    throw new Error('worker message must be an object')
  }
  if (value.protocol !== PROTOCOL_VERSION) {
    throw new Error(`Unsupported protocol version: ${String(value.protocol)}`)
  }
  const type = requireString(value, 'type')
  if (type === 'agent.run') {
    const tavernSession = parseTavernSession(value.tavernSession)
    return {
      type,
      protocol: PROTOCOL_VERSION,
      runId: requireString(value, 'runId'),
      prompt: requireString(value, 'prompt'),
      provider: parseAgentProvider(value.provider),
      canonicalContext: parseCanonicalContext(value.canonicalContext),
      ...(tavernSession === undefined ? {} : { tavernSession }),
    }
  }
  if (type === 'agent.abort') {
    return {
      type,
      protocol: PROTOCOL_VERSION,
      runId: requireString(value, 'runId'),
    }
  }
  if (type === 'storage.probe') {
    return {
      type,
      protocol: PROTOCOL_VERSION,
      probeId: requireString(value, 'probeId'),
    }
  }
  if (type === 'tavern.sandbox.result') {
    return {
      type,
      protocol: PROTOCOL_VERSION,
      id: requireString(value, 'id'),
      ok: requireBoolean(value, 'ok'),
      text: requireString(value, 'text'),
      writes: parseSandboxWrites(value.writes),
      error: requireString(value, 'error'),
    }
  }
  if (type === 'tavern.rpc') {
    const method = requireString(value, 'method')
    if (!isTavernMethod(method)) {
      throw new Error(`Unknown tavern method: ${method}`)
    }
    return {
      type,
      protocol: PROTOCOL_VERSION,
      id: requireString(value, 'id'),
      method,
      params: value.params,
    }
  }
  throw new Error(`Unknown worker message type: ${type}`)
}
