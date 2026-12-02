/**
 * Script Play RPC handlers: the chunked script library, card bindings and the
 * current chat's progress. Generation injects the segment; this surface only
 * manages assets and reads progress.
 */

import type { TavernParams } from '@dsc/contracts'
import type { Decoder } from '../../protocol/decode.js'
import { bytes, decode, literal, nonEmptyString, nullable, object, string, union } from '../../protocol/decode.js'
import {
  applyScriptBinding,
  getScript,
  importScript,
  listScripts,
  scriptBindings,
  scriptProgress,
} from '../script-play.js'
import type { ScriptFormat } from '@dsc/contracts'
import type { TavernHandlerTable } from './context.js'

const formatSchema = nullable(
  union([literal('txt'), literal('md'), literal('epub')], "'txt', 'md' or 'epub'")
)

const importSchema: Decoder<TavernParams<'scriptPlay.import'>> = object({
  name: nonEmptyString,
  text: nullable(string),
  bytes: nullable(bytes),
  format: formatSchema,
})

const readSchema: Decoder<TavernParams<'scriptPlay.read'>> = object({ name: nonEmptyString })

const bindSchema: Decoder<TavernParams<'scriptPlay.bind'>> = object({
  character: nonEmptyString,
  scriptName: nullable(nonEmptyString),
})

const progressSchema: Decoder<TavernParams<'scriptPlay.progress'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
})

export const scriptPlayHandlers: TavernHandlerTable = {
  'scriptPlay.list': async (ctx) => ({
    scripts: await listScripts(ctx),
    bindings: await scriptBindings(ctx),
  }),
  'scriptPlay.import': async (ctx, params) => {
    const input = decode(params, importSchema, 'scriptPlay.import.params')
    return importScript(
      ctx,
      input.name,
      input.text,
      input.bytes,
      input.format as ScriptFormat | null
    )
  },
  'scriptPlay.read': async (ctx, params) => {
    const { name } = decode(params, readSchema, 'scriptPlay.read.params')
    const record = await getScript(ctx, name)
    if (record === undefined) {
      throw new Error(`script '${name}' not found`)
    }
    return {
      name: record.name,
      format: record.source.format,
      importedAt: record.source.importedAt,
      chunkCount: record.chunks.length,
      totalCharacters: record.chunks.reduce((sum, chunk) => sum + chunk.text.length, 0),
      chunks: record.chunks.map((chunk) => ({ index: chunk.index, text: chunk.text })),
    }
  },
  'scriptPlay.bind': async (ctx, params) => {
    const input = decode(params, bindSchema, 'scriptPlay.bind.params')
    return applyScriptBinding(ctx, input.character, input.scriptName)
  },
  'scriptPlay.progress': async (ctx, params) => {
    const input = decode(params, progressSchema, 'scriptPlay.progress.params')
    return scriptProgress(ctx, input.character, input.chatId)
  },
}