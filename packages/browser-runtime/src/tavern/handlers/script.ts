/**
 * Script handlers: STscript lines typed in the composer, card script generation
 * requests proxied through the worker, and EJS template rendering.
 */

import type { AgentProvider, ChatVariableValue, TavernParams, TavernSandboxWrite } from '@dsc/contracts'
import { isRecord, PROTOCOL_VERSION } from '@dsc/contracts'
import type { Decoder } from '../../protocol/decode.js'
import {
  array,
  DecodeError,
  decode,
  nonEmptyString,
  nullable,
  object,
  rawObject,
  string,
} from '../../protocol/decode.js'
import { resolveChatPresetName } from '../chat-preset.js'
import { readTavernState, updateTavernState } from '../state.js'
import { toPresetSampler } from '../preset-format.js'
import { readChat, readPreset } from '../store.js'
import type { TavernContext } from '../store.js'
import { renderChatTemplate, applyChatTemplateWrites, prepareChatTemplate } from '../../template/render.js'
import { streamChatCompletion } from '../generate.js'
import { abortScriptGeneration, registerScriptGeneration, releaseScriptGeneration } from '../script-generations.js'
import { runTavernScript } from '../stscript.js'
import type { TavernHandlerTable } from './context.js'
import { providerSchema } from './schemas.js'

const slashSchema: Decoder<TavernParams<'script.slash'>> = object({
  command: nonEmptyString,
  character: nonEmptyString,
  chatId: nonEmptyString,
})

const templateSchema: Decoder<TavernParams<'template.render'>> = object({
  code: string,
  context: rawObject,
  character: nonEmptyString,
  chatId: nonEmptyString,
})

const sandboxWriteSchema: Decoder<TavernSandboxWrite> = {
  read: (input, path) => {
    if (!isRecord(input)) {
      throw new DecodeError(path, 'an object with scope, name and value')
    }
    const scope = input['scope']
    if (scope !== 'chat' && scope !== 'global') {
      throw new DecodeError(`${path}.scope`, '"chat" or "global"')
    }
    const name = input['name']
    if (typeof name !== 'string' || name === '') {
      throw new DecodeError(`${path}.name`, 'a non-empty string')
    }
    return { scope, name, value: input['value'] }
  },
}

const templateApplySchema: Decoder<TavernParams<'template.apply'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
  writes: array(sandboxWriteSchema),
})

const generateSchema: Decoder<TavernParams<'script.generate'>> = object({
  generationId: nonEmptyString,
  provider: providerSchema,
  config: rawObject,
  character: nonEmptyString,
  chatId: nonEmptyString,
})

const scriptAbortSchema: Decoder<TavernParams<'script.abort'>> = object({
  generationId: nonEmptyString,
})

const variableMapSchema: Decoder<Readonly<Record<string, ChatVariableValue>>> = {
  read: (input, path) => {
    if (!isRecord(input)) {
      throw new DecodeError(path, 'an object of string, number or boolean variables')
    }
    const variables: Record<string, ChatVariableValue> = {}
    for (const [name, entry] of Object.entries(input)) {
      if (typeof entry !== 'string' && typeof entry !== 'number' && typeof entry !== 'boolean') {
        throw new DecodeError(`${path}.${name}`, 'a string, number or boolean')
      }
      variables[name] = entry
    }
    return variables
  },
}

const scriptVariablesSchema: Decoder<TavernParams<'script.variables.replace'>> = object({
  scriptId: nullable(nonEmptyString),
  variables: variableMapSchema,
})

const globalTreesPutSchema: Decoder<TavernParams<'script.globalTrees.put'>> = object({
  scriptTrees: array(rawObject),
})

interface ScriptMessage {
  readonly role: 'system' | 'user' | 'assistant'
  readonly content: string
}

/** Chat messages of a card script generation: an explicit `messages` array, or a system prompt plus one user turn. */
const parseScriptMessages = (config: Readonly<Record<string, unknown>>): readonly ScriptMessage[] => {
  const rawMessages = config.messages
  if (Array.isArray(rawMessages)) {
    return rawMessages.map((entry, index) => {
      if (!isRecord(entry) || typeof entry.content !== 'string') {
        throw new Error(`script.generate: messages[${String(index)}] must be an object with a string "content"`)
      }
      const role = entry.role
      if (role !== 'system' && role !== 'user' && role !== 'assistant') {
        throw new Error(
          `script.generate: messages[${String(index)}].role "${String(role)}" is not system, user or assistant`
        )
      }
      return { role, content: entry.content }
    })
  }
  const system = typeof config.system_prompt === 'string' ? config.system_prompt.trim() : ''
  const prompt =
    typeof config.prompt === 'string'
      ? config.prompt
      : typeof config.user_input === 'string'
        ? config.user_input
        : ''
  if (prompt.trim() === '') {
    throw new Error('script.generate requires "messages" or a non-empty "prompt" / "user_input"')
  }
  return [
    ...(system === '' ? [] : [{ role: 'system' as const, content: system }]),
    { role: 'user', content: prompt },
  ]
}

/** The active preset's response cap, or the workspace default when the preset sets none. */
const presetMaxTokensFor = async (
  ctx: TavernContext,
  character: string,
  chatId: string
): Promise<number> => {
  const state = await readTavernState(ctx)
  const log = await readChat(ctx, character, chatId)
  const presetName = resolveChatPresetName(log.header.chat_metadata, state.activePreset)
  const preset = await readPreset(ctx, presetName)
  return toPresetSampler(preset.sampler).maxResponseTokens ?? state.defaultResponseTokens
}

/** One card script generation; deltas become progress events for the bridge. */
const runScriptGenerate = async (
  provider: AgentProvider,
  config: Readonly<Record<string, unknown>>,
  controller: AbortController,
  onDelta: (delta: string) => void,
  maxTokens: number
): Promise<string> => {
  const generated = await streamChatCompletion({
    provider,
    messages: parseScriptMessages(config),
    sampling: {
      temperature: provider.kind === 'openai-compatible' ? provider.temperature : null,
      maxTokens,
      topP: null,
      topK: null,
      minP: null,
      repetitionPenalty: null,
      warnings: [],
    },
    signal: controller.signal,
    onDelta,
    onReasoning: () => undefined,
  })
  return generated.text
}

export const scriptHandlers: TavernHandlerTable = {
  'template.render': async (ctx, params) =>
    renderChatTemplate(ctx, decode(params, templateSchema, 'template.render.params')),
  'template.prepare': async (ctx, params) =>
    prepareChatTemplate(ctx, decode(params, templateSchema, 'template.prepare.params')),
  'template.apply': async (ctx, params) => {
    const { character, chatId, writes } = decode(
      params,
      templateApplySchema,
      'template.apply.params'
    )
    return { applied: await applyChatTemplateWrites(ctx, character, chatId, writes) }
  },
  'script.generate': async (ctx, params, deps) => {
    const { generationId, provider, config, character, chatId } = decode(
      params,
      generateSchema,
      'script.generate.params'
    )
    // An explicit card config wins; otherwise the active preset's response cap
    // keeps the card's "anti-truncation" advice effective for script generation.
    const explicitMaxTokens =
      typeof config.max_tokens === 'number' && Number.isFinite(config.max_tokens)
        ? config.max_tokens
        : typeof config.max_response_length === 'number' && Number.isFinite(config.max_response_length)
          ? config.max_response_length
          : null
    const maxTokens = explicitMaxTokens ?? (await presetMaxTokensFor(ctx, character, chatId))
    const controller = registerScriptGeneration(generationId)
    const post = (
      event: 'started' | 'delta' | 'done' | 'stopped' | 'error',
      text: string | null,
      message: string | null
    ): void => {
      deps.post({
        type: 'tavern.script.event',
        protocol: PROTOCOL_VERSION,
        generationId,
        event,
        text,
        message,
      })
    }
    post('started', null, null)
    try {
      const text = await runScriptGenerate(
        provider,
        config,
        controller,
        (delta) => post('delta', delta, null),
        maxTokens
      )
      post('done', text, null)
      return { text }
    } catch (error) {
      post(
        controller.signal.aborted ? 'stopped' : 'error',
        null,
        error instanceof Error ? error.message : String(error)
      )
      throw error
    } finally {
      releaseScriptGeneration(generationId)
    }
  },
  'script.abort': async (_ctx, params) => {
    const { generationId } = decode(params, scriptAbortSchema, 'script.abort.params')
    return { stopped: abortScriptGeneration(generationId) }
  },
  'script.slash': async (ctx, params, deps) => {
    const { command, character, chatId } = decode(params, slashSchema, 'script.slash.params')
    return runTavernScript({ ctx, character, chatId, logger: deps.logger }, command)
  },
  'script.globalTrees': async (ctx) => {
    const state = await readTavernState(ctx)
    return { scriptTrees: state.globalScriptTrees }
  },
  'script.globalTrees.put': async (ctx, params) => {
    const { scriptTrees } = decode(params, globalTreesPutSchema, 'script.globalTrees.put.params')
    await updateTavernState(ctx, (state) => ({
      ...state,
      globalScriptTrees: structuredClone(scriptTrees),
    }))
    return { scriptTrees }
  },
  'script.variables': async (ctx) => {
    const state = await readTavernState(ctx)
    return { globals: state.scriptGlobals, locals: state.scriptLocals }
  },
  'script.variables.replace': async (ctx, params) => {
    const { scriptId, variables } = decode(params, scriptVariablesSchema, 'script.variables.replace.params')
    await updateTavernState(ctx, (state) =>
      scriptId === null
        ? { ...state, scriptGlobals: variables }
        : { ...state, scriptLocals: { ...state.scriptLocals, [scriptId]: variables } }
    )
    return { variables }
  },
}
