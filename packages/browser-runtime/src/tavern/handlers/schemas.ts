/**
 * Decoder schemas shared by more than one handler module. Each schema is
 * annotated with the contract type it decodes, so a schema that drifts from the
 * contract fails to compile.
 */

import type { AgentProvider, GenerationParams, TavernParams } from '@dsc/contracts'
import type { Decoder } from '../../protocol/decode.js'
import { boolean, DecodeError, integer, literal, nonEmptyString, object, string, union } from '../../protocol/decode.js'
import { parseAgentProvider } from '../../protocol/provider.js'

export const characterChatSchema: Decoder<TavernParams<'chat.read'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
})

export const chatListSchema: Decoder<TavernParams<'chat.list'>> = object({ character: nonEmptyString })

/** Addresses one message of one chat. */
export const messageSchema: Decoder<TavernParams<'message.delete'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
  messageIndex: integer(0, null),
})

export const setHiddenSchema: Decoder<TavernParams<'message.setHidden'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
  messageIndex: integer(0, null),
  hidden: boolean,
})

/** One step up or down; any other distance is not a move this runtime offers. */
export const moveSchema: Decoder<TavernParams<'message.move'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
  messageIndex: integer(0, null),
  delta: union([literal(-1), literal(1)], '-1 or 1'),
})

export const providerSchema: Decoder<AgentProvider> = {
  read: (input, path) => {
    try {
      return parseAgentProvider(input)
    } catch (error) {
      throw new DecodeError(path, error instanceof Error ? error.message : 'a provider')
    }
  },
}

/** Token budgets, provider and streaming flag shared by every generation request. */
export const generationFields = {
  runId: nonEmptyString,
  character: nonEmptyString,
  chatId: nonEmptyString,
  provider: providerSchema,
  maxContextTokens: integer(1, null),
  maxResponseTokens: integer(1, null),
  stream: boolean,
} as const

export const generationParamsSchema: Decoder<GenerationParams> = object(generationFields)
