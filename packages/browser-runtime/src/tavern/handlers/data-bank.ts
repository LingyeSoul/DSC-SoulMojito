/**
 * Data bank handlers: list, import, delete and search uploaded reference text
 * files. Storage and the lexical core live behind `data-bank-store.ts`; this
 * module only decodes the wire params and projects the contract views.
 */

import type {
  DataBankImportView,
  DataBankSearchView,
  DataBankSummaryView,
  TavernParams,
} from '@dsc/contracts'
import type { Decoder } from '../../protocol/decode.js'
import { decode, integer, literal, nonEmptyString, nullable, object, string, union, bytes } from '../../protocol/decode.js'
import { DATA_BANK_SEARCH_LIMIT_MAX } from '../data-bank-core.js'
import {
  chatDataBankIds,
  deleteDataBank,
  importDataBankText,
  listDataBank,
  searchDataBank,
} from '../data-bank-store.js'
import { readChat } from '../store.js'
import type { TavernContext } from '../store.js'
import type { TavernHandlerTable } from './context.js'

const importSchema: Decoder<TavernParams<'dataBank.import'>> = object({
  name: nonEmptyString,
  mime: nullable(string),
  bytes,
})

const deleteSchema: Decoder<TavernParams<'dataBank.delete'>> = object({ id: nonEmptyString })

const searchSchema: Decoder<TavernParams<'dataBank.search'>> = object({
  query: nonEmptyString,
  limit: integer(1, DATA_BANK_SEARCH_LIMIT_MAX),
  scope: union([literal('all'), literal('chat')], "'all' or 'chat'"),
  character: nullable(string),
  chatId: nullable(string),
})

/** Only a chat-scoped search reads the chat; every other scope searches the whole bank. */
const searchIdsOf = async (
  ctx: TavernContext,
  params: TavernParams<'dataBank.search'>
): Promise<readonly string[] | null> => {
  if (params.scope === 'all') {
    return null
  }
  if (
    params.character === null ||
    params.character === '' ||
    params.chatId === null ||
    params.chatId === ''
  ) {
    throw new Error('dataBank.search: chat scope requires character and chatId')
  }
  const log = await readChat(ctx, params.character, params.chatId)
  return chatDataBankIds(log.header.chat_metadata)
}

export const dataBankHandlers: TavernHandlerTable = {
  'dataBank.list': async (ctx) => {
    const files: readonly DataBankSummaryView[] = await listDataBank(ctx)
    return files
  },
  'dataBank.import': async (ctx, params) => {
    const input = decode(params, importSchema, 'dataBank.import.params')
    const imported = await importDataBankText(ctx, input)
    const view: DataBankImportView = { file: imported.file, created: imported.created }
    return view
  },
  'dataBank.delete': async (ctx, params) => {
    const { id } = decode(params, deleteSchema, 'dataBank.delete.params')
    await deleteDataBank(ctx, id)
    return null
  },
  'dataBank.search': async (ctx, params) => {
    const input = decode(params, searchSchema, 'dataBank.search.params')
    const ids = await searchIdsOf(ctx, input)
    const found: DataBankSearchView = await searchDataBank(ctx, input.query, input.limit, ids)
    return found
  },
}
