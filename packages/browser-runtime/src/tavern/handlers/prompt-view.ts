/**
 * Prompt viewer handlers: the in-memory ring buffer of requests exactly as the
 * provider received them (`../prompt-views.ts`).
 */

import type { TavernParams } from '@dsc/contracts'
import type { Decoder } from '../../protocol/decode.js'
import { decode, integer, nonEmptyString, object } from '../../protocol/decode.js'
import { PROMPT_VIEWS_PER_CHAT, PROMPT_VIEWS_TOTAL } from '../prompt-views.js'
import { listPromptViews, readPromptView } from '../prompt-views.js'
import type { TavernHandlerTable } from './context.js'

const listSchema: Decoder<TavernParams<'promptView.list'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
})

const readSchema: Decoder<TavernParams<'promptView.read'>> = object({ seq: integer(1, null) })

export const promptViewHandlers: TavernHandlerTable = {
  'promptView.list': async (_ctx, params) => {
    const { character, chatId } = decode(params, listSchema, 'promptView.list.params')
    return listPromptViews(character, chatId)
  },
  'promptView.read': async (_ctx, params) => {
    const { seq } = decode(params, readSchema, 'promptView.read.params')
    const record = readPromptView(seq)
    if (record === null) {
      throw new Error(
        `Prompt view ${String(seq)} is not recorded: the viewer keeps the latest ${String(PROMPT_VIEWS_PER_CHAT)} requests of a chat and ${String(PROMPT_VIEWS_TOTAL)} in all, and forgets them when the worker stops`
      )
    }
    return record
  },
}
