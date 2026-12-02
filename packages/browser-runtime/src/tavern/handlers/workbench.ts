/** Card workbench RPC handlers: inventory, plans, apply/reject and audition. */

import type { TavernParams } from '@dsc/contracts'
import type { Decoder } from '../../protocol/decode.js'
import { decode, integer, literal, nonEmptyString, nullable, object, union } from '../../protocol/decode.js'
import { readNativeWorkbench, resetNativeWorkbench, runNativeWorkbench } from '../native-workbench.js'
import {
  applyWorkbenchPlan,
  auditionCharacter,
  createWorkbenchPlan,
  listWorkbenchPlans,
  rejectWorkbenchPlan,
  workbenchInventory,
} from '../workbench.js'
import type { TavernHandlerTable } from './context.js'
import { providerSchema } from './schemas.js'

const assetSchema = union(
  [literal('character'), literal('world'), literal('preset'), literal('mvu')],
  '"character", "world", "preset" or "mvu"'
)

const planSchema: Decoder<TavernParams<'workbench.plan'>> = object({
  asset: assetSchema,
  character: nullable(nonEmptyString),
  instructions: nonEmptyString,
  provider: providerSchema,
  maxResponseTokens: integer(1, null),
})

const idSchema: Decoder<TavernParams<'workbench.apply'>> = object({ id: nonEmptyString })

const auditionSchema: Decoder<TavernParams<'workbench.audition'>> = object({
  character: nonEmptyString,
  scenario: nonEmptyString,
  provider: providerSchema,
  maxResponseTokens: integer(1, null),
})

const nativeRunSchema: Decoder<TavernParams<'workbench.native.run'>> = object({
  provider: providerSchema,
  prompt: nonEmptyString,
  maxResponseTokens: integer(1, null),
})

export const workbenchHandlers: TavernHandlerTable = {
  'workbench.inventory': async (ctx) => workbenchInventory(ctx),
  'workbench.plans': async (ctx) => listWorkbenchPlans(ctx),
  'workbench.plan': async (ctx, params) => {
    const input = decode(params, planSchema, 'workbench.plan.params')
    return createWorkbenchPlan(
      ctx,
      input.asset,
      input.character,
      input.instructions,
      input.provider,
      input.maxResponseTokens
    )
  },
  'workbench.apply': async (ctx, params) => {
    const { id } = decode(params, idSchema, 'workbench.apply.params')
    return applyWorkbenchPlan(ctx, id)
  },
  'workbench.reject': async (ctx, params) => {
    const { id } = decode(params, idSchema, 'workbench.reject.params')
    return rejectWorkbenchPlan(ctx, id)
  },
  'workbench.native.state': async (ctx) => readNativeWorkbench(ctx),
  'workbench.native.run': async (ctx, params) => {
    const input = decode(params, nativeRunSchema, 'workbench.native.run.params')
    return runNativeWorkbench({
      ctx,
      provider: input.provider,
      prompt: input.prompt,
      maxResponseTokens: input.maxResponseTokens,
    })
  },
  'workbench.native.reset': async (ctx) => resetNativeWorkbench(ctx),
  'workbench.audition': async (ctx, params) => {
    const input = decode(params, auditionSchema, 'workbench.audition.params')
    return {
      text: await auditionCharacter(
        ctx,
        input.character,
        input.scenario,
        input.provider,
        input.maxResponseTokens
      ),
    }
  },
}