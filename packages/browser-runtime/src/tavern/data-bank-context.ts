/**
 * The two ways stored reference text reaches a model: a per-turn block for the
 * chat's attached files, and the `data_bank_search` tool for the managed Agent.
 * Both use the pure lexical core; neither writes to the chat.
 */

import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core'
import type { ChatMessage } from '@dsh-soulmojito/format'
import { isRecord } from '@dsc/contracts'
import {
  DATA_BANK_SEARCH_LIMIT,
  DATA_BANK_SEARCH_LIMIT_MAX,
  DATA_BANK_ST_BLOCK_CHARS,
  formatDataBankBlock,
} from './data-bank-core.js'
import { chatDataBankIds, searchDataBank } from './data-bank-store.js'
import type { TavernContext } from './store.js'

interface DataBankToolDetails {
  readonly kind: 'data-bank'
  readonly count: number
}

const textResult = (
  text: string,
  details: DataBankToolDetails
): AgentToolResult<DataBankToolDetails> => ({
  content: [{ type: 'text', text }],
  details,
})

const requireString = (params: unknown, field: string, toolName: string): string => {
  if (!isRecord(params) || typeof params[field] !== 'string' || params[field].trim() === '') {
    throw new Error(`${toolName}: parameter "${field}" must be a non-empty string`)
  }
  return params[field].trim()
}

const limitOf = (params: unknown): number => {
  if (!isRecord(params) || params['limit'] === undefined) {
    return DATA_BANK_SEARCH_LIMIT
  }
  const value = params['limit']
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new Error('data_bank_search: limit must be a positive integer')
  }
  return Math.min(value, DATA_BANK_SEARCH_LIMIT_MAX)
}

const lastUserText = (messages: readonly ChatMessage[]): string => {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message !== undefined && message.is_user === true && message.is_system !== true) {
      return message.mes
    }
  }
  return ''
}

/**
 * The reference block for this turn: the last user message is the query, and
 * only the files this chat attached are searched. Absent attachments or no
 * lexical hit returns undefined so the request stays byte-identical.
 */
export const dataBankRequestBlock = async (
  ctx: TavernContext,
  metadata: Readonly<Record<string, unknown>>,
  messages: readonly ChatMessage[]
): Promise<string | undefined> => {
  const ids = chatDataBankIds(metadata)
  const query = lastUserText(messages)
  if (ids.length === 0 || query.trim() === '') {
    return undefined
  }
  const found = await searchDataBank(ctx, query, DATA_BANK_SEARCH_LIMIT, ids)
  return formatDataBankBlock(found.hits, DATA_BANK_ST_BLOCK_CHARS, 'Data bank excerpts for this turn')
}

/**
 * The managed Agent's search tool. It reads every uploaded file, not only the
 * chat's attachments: an explicit tool call is a search, not an injection.
 */
export const createDataBankTool = (ctx: TavernContext): AgentTool<object, DataBankToolDetails> => ({
  name: 'data_bank_search',
  label: 'Data bank search',
  description:
    'Searches uploaded reference text files by lexical query and returns the best matching passages with their file names.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Words to find in the uploaded reference files' },
      limit: { type: 'integer', description: 'Maximum hits (1-20, default 6)' },
    },
    required: ['query'],
    additionalProperties: false,
  },
  execute: async (_toolCallId, params) => {
    const query = requireString(params, 'query', 'data_bank_search')
    const limit = limitOf(params)
    const found = await searchDataBank(ctx, query, limit, null)
    const hits = found.hits.map((hit) => ({
      file: hit.name,
      chunk: hit.chunkIndex + 1,
      score: hit.score,
      text: hit.text,
    }))
    return textResult(JSON.stringify(hits), { kind: 'data-bank', count: hits.length })
  },
})
