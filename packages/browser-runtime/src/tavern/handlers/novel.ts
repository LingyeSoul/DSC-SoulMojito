/** AgentNovel RPC handlers: outline planning, committed prose and deletion. */

import type { TavernParams } from '@dsc/contracts'
import type { Decoder } from '../../protocol/decode.js'
import { array, decode, integer, nonEmptyString, object, string } from '../../protocol/decode.js'
import {
  applyNovelCanon,
  applyRevision,
  createNovel,
  deleteNovel,
  discardNovelCanon,
  discardRevision,
  extractNovelCanon,
  importNovelSource,
  listNovels,
  mergeNovelCanon,
  pauseNovel,
  removeNovelCanon,
  readNovel,
  resumeNovel,
  reviseScene,
  scheduleNovel,
  setNovelConcurrency,
  stopNovel,
  writeNextScene,
} from '../novel.js'
import type { TavernHandlerTable } from './context.js'
import { providerSchema } from './schemas.js'

const createSchema: Decoder<TavernParams<'novel.create'>> = object({
  title: nonEmptyString,
  premise: nonEmptyString,
  style: string,
  chapterCount: integer(1, 50),
  provider: providerSchema,
  maxResponseTokens: integer(1, null),
})

const idSchema: Decoder<TavernParams<'novel.read'>> = object({ id: nonEmptyString })

const writeSchema: Decoder<TavernParams<'novel.writeNext'>> = object({
  id: nonEmptyString,
  provider: providerSchema,
  maxResponseTokens: integer(1, null),
})

const scheduleSchema: Decoder<TavernParams<'novel.schedule'>> = object({
  id: nonEmptyString,
  provider: providerSchema,
  maxResponseTokens: integer(1, null),
})

const concurrencySchema: Decoder<TavernParams<'novel.setConcurrency'>> = object({
  id: nonEmptyString,
  concurrency: integer(1, 4),
})

const canonMergeSchema: Decoder<TavernParams<'novel.canonMerge'>> = object({
  id: nonEmptyString,
  sourceId: nonEmptyString,
})

const canonRemoveSchema: Decoder<TavernParams<'novel.canonRemove'>> = object({
  id: nonEmptyString,
  entryId: nonEmptyString,
})

const canonExtractSchema: Decoder<TavernParams<'novel.canonExtract'>> = object({
  id: nonEmptyString,
  provider: providerSchema,
  maxResponseTokens: integer(1, null),
})

const canonApplySchema: Decoder<TavernParams<'novel.canonApply'>> = object({
  id: nonEmptyString,
  factIds: array(nonEmptyString),
})

const canonDiscardSchema: Decoder<TavernParams<'novel.canonDiscard'>> = object({
  id: nonEmptyString,
})

const importSchema: Decoder<TavernParams<'novel.importSource'>> = object({
  title: nonEmptyString,
  sourceText: nonEmptyString,
  style: string,
  provider: providerSchema,
  maxResponseTokens: integer(1, null),
})

const reviseSchema: Decoder<TavernParams<'novel.reviseScene'>> = object({
  id: nonEmptyString,
  sceneId: nonEmptyString,
  instructions: nonEmptyString,
  provider: providerSchema,
  maxResponseTokens: integer(1, null),
})

export const novelHandlers: TavernHandlerTable = {
  'novel.list': async (ctx) => listNovels(ctx),
  'novel.create': async (ctx, params) => {
    const input = decode(params, createSchema, 'novel.create.params')
    return createNovel(
      ctx,
      input.title,
      input.premise,
      input.style,
      input.chapterCount,
      input.provider,
      input.maxResponseTokens,
      ''
    )
  },
  'novel.importSource': async (ctx, params) => {
    const input = decode(params, importSchema, 'novel.importSource.params')
    return importNovelSource(
      ctx,
      input.title,
      input.sourceText,
      input.style,
      input.provider,
      input.maxResponseTokens
    )
  },
  'novel.reviseScene': async (ctx, params) => {
    const input = decode(params, reviseSchema, 'novel.reviseScene.params')
    return reviseScene(
      ctx,
      input.id,
      input.sceneId,
      input.instructions,
      input.provider,
      input.maxResponseTokens
    )
  },
  'novel.applyRevision': async (ctx, params) =>
    applyRevision(ctx, decode(params, idSchema, 'novel.applyRevision.params').id),
  'novel.discardRevision': async (ctx, params) =>
    discardRevision(ctx, decode(params, idSchema, 'novel.discardRevision.params').id),
  'novel.read': async (ctx, params) => readNovel(ctx, decode(params, idSchema, 'novel.read.params').id),
  'novel.schedule': async (ctx, params) => {
    const input = decode(params, scheduleSchema, 'novel.schedule.params')
    return scheduleNovel(ctx, input.id, input.provider, input.maxResponseTokens)
  },
  'novel.pause': async (ctx, params) =>
    pauseNovel(ctx, decode(params, idSchema, 'novel.pause.params').id),
  'novel.setConcurrency': async (ctx, params) => {
    const input = decode(params, concurrencySchema, 'novel.setConcurrency.params')
    return setNovelConcurrency(ctx, input.id, input.concurrency)
  },
  'novel.canonMerge': async (ctx, params) => {
    const input = decode(params, canonMergeSchema, 'novel.canonMerge.params')
    return mergeNovelCanon(ctx, input.id, input.sourceId)
  },
  'novel.canonRemove': async (ctx, params) => {
    const input = decode(params, canonRemoveSchema, 'novel.canonRemove.params')
    return removeNovelCanon(ctx, input.id, input.entryId)
  },
  'novel.canonExtract': async (ctx, params) => {
    const input = decode(params, canonExtractSchema, 'novel.canonExtract.params')
    return extractNovelCanon(ctx, input.id, input.provider, input.maxResponseTokens)
  },
  'novel.canonApply': async (ctx, params) => {
    const input = decode(params, canonApplySchema, 'novel.canonApply.params')
    return applyNovelCanon(ctx, input.id, input.factIds)
  },
  'novel.canonDiscard': async (ctx, params) => {
    const input = decode(params, canonDiscardSchema, 'novel.canonDiscard.params')
    return discardNovelCanon(ctx, input.id)
  },
  'novel.resume': async (ctx, params) => {
    const input = decode(params, scheduleSchema, 'novel.resume.params')
    return resumeNovel(ctx, input.id, input.provider, input.maxResponseTokens)
  },
  'novel.stop': async (ctx, params) =>
    stopNovel(ctx, decode(params, idSchema, 'novel.stop.params').id),
  'novel.writeNext': async (ctx, params) => {
    const input = decode(params, writeSchema, 'novel.writeNext.params')
    return writeNextScene(ctx, input.id, input.provider, input.maxResponseTokens)
  },
  'novel.delete': async (ctx, params) => deleteNovel(ctx, decode(params, idSchema, 'novel.delete.params').id),
}