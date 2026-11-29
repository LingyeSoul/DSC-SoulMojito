import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core'
import type { CardDataIR, ChatMessage } from '@dsh-soulmojito/format'
import { isRecord } from '@dsc/contracts'
import type { TavernContext } from './store.js'
import { readCharacter, readChat, readWorld } from './store.js'
import { resolveChatWorlds } from './chat-worlds.js'
import { mutateChatMetadata } from './metadata.js'
import { readTavernState } from './state.js'

interface ToolDetails {
  readonly kind: string
  readonly count: number
}

const textResult = (text: string, details: ToolDetails): AgentToolResult<ToolDetails> => ({
  content: [{ type: 'text', text }],
  details,
})

const requireString = (params: unknown, field: string, toolName: string): string => {
  if (!isRecord(params) || typeof params[field] !== 'string' || params[field].length === 0) {
    throw new Error(`${toolName}: parameter "${field}" must be a non-empty string`)
  }
  return params[field]
}

const optionalLimit = (params: unknown, fallback: number): number => {
  if (!isRecord(params) || params['limit'] === undefined) {
    return fallback
  }
  const value = params['limit']
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new Error('limit must be a positive integer')
  }
  return Math.min(value, 50)
}

const cardSummary = (data: CardDataIR): Record<string, unknown> => ({
  name: data.name,
  description: data.description,
  personality: data.personality,
  scenario: data.scenario,
  firstMes: data.firstMes,
  alternateGreetings: data.alternateGreetings,
  systemPrompt: data.systemPrompt,
  postHistoryInstructions: data.postHistoryInstructions,
  tags: data.tags,
})

const variablesOf = (metadata: Record<string, unknown>): Record<string, unknown> => {
  const variables = metadata['variables']
  return isRecord(variables) ? { ...variables } : {}
}

const memoriesOf = (metadata: Record<string, unknown>): unknown[] => {
  const memories = metadata['memories']
  return Array.isArray(memories) ? memories : []
}

const chatContains = (message: ChatMessage, query: string): boolean =>
  message.mes.toLocaleLowerCase().includes(query)

const loreMatches = (entry: Record<string, unknown>, query: string): boolean => {
  const keys = Array.isArray(entry['keys']) ? entry['keys'] : []
  const keyMatch = keys.some((key) => typeof key === 'string' && key.toLocaleLowerCase().includes(query))
  const contentMatch = typeof entry['content'] === 'string' && entry['content'].toLocaleLowerCase().includes(query)
  const commentMatch = typeof entry['comment'] === 'string' && entry['comment'].toLocaleLowerCase().includes(query)
  return keyMatch || contentMatch || commentMatch
}

/** Roleplay tools scoped to one character + chat; model args cannot change identity. */
export const createTavernTools = (
  ctx: TavernContext,
  character: string,
  chatId: string
): AgentTool<object, ToolDetails>[] => {
  const characterGet: AgentTool<object, ToolDetails> = {
    name: 'tavern_character_get',
    label: 'Character get',
    description: 'Returns the active character card fields. Takes no identity arguments.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    execute: async () => {
      const { card } = await readCharacter(ctx, character)
      return textResult(JSON.stringify(cardSummary(card.data)), {
        kind: 'character',
        count: 1,
      })
    },
  }

  const loreSearch: AgentTool<object, ToolDetails> = {
    name: 'tavern_lore_search',
    label: 'Lore search',
    description:
      'Searches the active world book and the card character book for a literal query and returns matching entries without activating them.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Case-insensitive literal query' },
        limit: { type: 'integer', description: 'Maximum results (1-50, default 8)' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    execute: async (_toolCallId, params) => {
      const query = requireString(params, 'query', 'tavern_lore_search').toLocaleLowerCase()
      const limit = optionalLimit(params, 8)
      const log = await readChat(ctx, character, chatId)
      const worldNames = resolveChatWorlds(await readTavernState(ctx), log.header.chat_metadata)
      const results: Record<string, unknown>[] = []
      for (const worldName of worldNames) {
        const world = await readWorld(ctx, worldName)
        for (const entry of world.entries) {
          if (results.length >= limit) break
          if (loreMatches(entry as unknown as Record<string, unknown>, query)) {
            results.push({
              name: entry.comment,
              keys: entry.key,
              content: entry.content,
              position: entry.position,
            })
          }
        }
      }
      const { card } = await readCharacter(ctx, character)
      const book = card.data.characterBook
      if (book !== undefined) {
        for (const entry of book.entries) {
          if (results.length >= limit) break
          if (loreMatches(entry as unknown as Record<string, unknown>, query)) {
            results.push({ name: entry.name ?? entry.comment, keys: entry.keys, content: entry.content })
          }
        }
      }
      return textResult(JSON.stringify(results), { kind: 'lore', count: results.length })
    },
  }

  const historySearch: AgentTool<object, ToolDetails> = {
    name: 'tavern_history_search',
    label: 'History search',
    description: 'Searches the active chat history for a literal query and returns the most recent matches.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Case-insensitive literal query' },
        limit: { type: 'integer', description: 'Maximum results (1-50, default 8)' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    execute: async (_toolCallId, params) => {
      const query = requireString(params, 'query', 'tavern_history_search').toLocaleLowerCase()
      const limit = optionalLimit(params, 8)
      const log = await readChat(ctx, character, chatId)
      const matches = log.messages
        .map((message, index) => ({ index, message }))
        .filter((entry) => chatContains(entry.message, query))
        .slice(-limit)
        .map((entry) => ({
          index: entry.index,
          name: entry.message.name,
          isUser: entry.message.is_user,
          text: entry.message.mes,
        }))
      return textResult(JSON.stringify(matches), { kind: 'history', count: matches.length })
    },
  }

  const variableList: AgentTool<object, ToolDetails> = {
    name: 'variable_list',
    label: 'Variable list',
    description: 'Lists all chat-scoped variables.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    execute: async () => {
      const log = await readChat(ctx, character, chatId)
      const variables = variablesOf(log.header.chat_metadata)
      return textResult(JSON.stringify(variables), {
        kind: 'variable',
        count: Object.keys(variables).length,
      })
    },
  }

  const variableGet: AgentTool<object, ToolDetails> = {
    name: 'variable_get',
    label: 'Variable get',
    description: 'Reads one chat-scoped variable by name.',
    parameters: {
      type: 'object',
      properties: { name: { type: 'string', description: 'Variable name' } },
      required: ['name'],
      additionalProperties: false,
    },
    execute: async (_toolCallId, params) => {
      const name = requireString(params, 'name', 'variable_get')
      const log = await readChat(ctx, character, chatId)
      const variables = variablesOf(log.header.chat_metadata)
      const value = variables[name]
      return textResult(JSON.stringify({ name, value: value ?? null }), {
        kind: 'variable',
        count: value === undefined ? 0 : 1,
      })
    },
  }

  const variableSet: AgentTool<object, ToolDetails> = {
    name: 'variable_set',
    label: 'Variable set',
    description: 'Writes one chat-scoped variable. Values must be strings, numbers, or booleans.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Variable name' },
        value: { description: 'String, number, or boolean value' },
      },
      required: ['name', 'value'],
      additionalProperties: false,
    },
    execute: async (_toolCallId, params) => {
      const name = requireString(params, 'name', 'variable_set')
      if (!isRecord(params)) {
        throw new Error('variable_set: params must be an object')
      }
      const value = params['value']
      if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
        throw new Error('variable_set: value must be a string, number, or boolean')
      }
      const log = await mutateChatMetadata(ctx, character, chatId, (metadata) => ({
        ...metadata,
        variables: { ...variablesOf(metadata), [name]: value },
      }))
      return textResult(JSON.stringify({ name, saved: true, messageCount: log.messages.length }), {
        kind: 'variable',
        count: 1,
      })
    },
  }

  const memorySearch: AgentTool<object, ToolDetails> = {
    name: 'memory_search',
    label: 'Memory search',
    description: 'Searches chat-scoped saved memories for a literal query.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Case-insensitive literal query' },
        limit: { type: 'integer', description: 'Maximum results (1-50, default 8)' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    execute: async (_toolCallId, params) => {
      const query = requireString(params, 'query', 'memory_search').toLocaleLowerCase()
      const limit = optionalLimit(params, 8)
      const log = await readChat(ctx, character, chatId)
      const matches = memoriesOf(log.header.chat_metadata)
        .flatMap((entry) => {
          if (!isRecord(entry) || typeof entry['text'] !== 'string') {
            return []
          }
          return entry['text'].toLocaleLowerCase().includes(query) ? [entry] : []
        })
        .slice(-limit)
      return textResult(JSON.stringify(matches), { kind: 'memory', count: matches.length })
    },
  }

  const memoryWrite: AgentTool<object, ToolDetails> = {
    name: 'memory_write',
    label: 'Memory write',
    description: 'Appends one durable chat-scoped memory with a generated id.',
    parameters: {
      type: 'object',
      properties: { text: { type: 'string', description: 'Memory text' } },
      required: ['text'],
      additionalProperties: false,
    },
    execute: async (_toolCallId, params) => {
      const text = requireString(params, 'text', 'memory_write')
      const entry = { id: crypto.randomUUID(), text, createdAt: new Date().toISOString() }
      const log = await mutateChatMetadata(ctx, character, chatId, (metadata) => ({
        ...metadata,
        memories: [...memoriesOf(metadata), entry],
      }))
      return textResult(JSON.stringify({ saved: true, id: entry.id, messageCount: log.messages.length }), {
        kind: 'memory',
        count: 1,
      })
    },
  }

  return [
    characterGet,
    loreSearch,
    historySearch,
    variableList,
    variableGet,
    variableSet,
    memorySearch,
    memoryWrite,
  ]
}