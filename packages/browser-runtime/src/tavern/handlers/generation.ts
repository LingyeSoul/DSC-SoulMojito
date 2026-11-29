/**
 * Generation handlers: send, regenerate, continue and impersonate. Each
 * accepts a request, registers it so an abort can reach it, and reports
 * progress through chat events until the reply is stored. Nothing is written
 * to the chat between the start of the stream and the reply, so an abort leaves
 * the chat as it was.
 */

import type { ChatLogIR, ChatMessage } from '@dsh-soulmojito/format'
import { RegexPlacement } from '@dsh-soulmojito/format'
import type {
  AgentProvider,
  GenerationParams,
  PromptParamValue,
  TavernChatEvent,
  TavernParams,
  TokenUsage,
} from '@dsc/contracts'
import { createProviderRuntime } from '../../agent/providers.js'
import type { Decoder } from '../../protocol/decode.js'
import { decode, nonEmptyString, nullable, object, string } from '../../protocol/decode.js'
import {
  appendAssistantMessage,
  appendAssistantSwipe,
  appendUserSwipe,
  continueAssistantMessage,
} from '../chat-actions.js'
import type { SwipeWrite } from '../chat-actions.js'
import { sameVariables, withVariableChanges } from '../chat-variables.js'
import { FEEDBACK_MAX_LENGTH } from '../request/blocks.js'
import { ChatGenerationAborted, streamChatCompletion } from '../generate.js'
import type { StreamChatOptions, StreamChatResult } from '../generate.js'
import { registerGeneration, releaseGeneration } from '../generation-runs.js'
import type { SamplingConfig } from '../prompt.js'
import { recordPromptView } from '../prompt-views.js'
import type { GenerationMode } from '../request/lore-settings.js'
import { buildStoredRequest } from '../request/stored.js'
import type { StoredRequest } from '../request/stored.js'
import { createWarningSink, regexDeps, runRegexLayer, saveScripts } from '../regex-apply.js'
import { appendMessage, readChat, readCharacter, readTavernState } from '../store.js'
import type { TavernContext } from '../store.js'
import type { TavernHandlerTable, TavernRpcDeps } from './context.js'
import { storedChatView } from './project.js'
import { generationFields } from './schemas.js'

const sendSchema: Decoder<TavernParams<'chat.send'>> = object({
  ...generationFields,
  text: nonEmptyString,
})

const regenerateSchema: Decoder<TavernParams<'chat.regenerate'>> = object({
  ...generationFields,
  feedback: nullable(string),
})

type ChatCompletion = (options: StreamChatOptions) => Promise<StreamChatResult>

/** Lands a finished reply in the chat and returns the chat as stored. */
type ReplyStore = (ctx: TavernContext, text: string, write: SwipeWrite) => Promise<ChatLogIR>

interface GenerationInput {
  readonly params: GenerationParams
  readonly mode: GenerationMode
  /** Trimmed feedback of a rewrite; null for every other generation. */
  readonly feedback: string | null
  /** The history the generation answers. */
  readonly messages: readonly ChatMessage[]
  readonly store: ReplyStore
}

interface FinalReply {
  readonly text: string
  readonly reasoning: string
  /** Regex scripts the executor skipped while saving. */
  readonly warnings: readonly string[]
}

const CONTINUE_DIRECTIVE = 'Continue the last assistant message naturally. Do not repeat text already written.'

/** The provider as stored message metadata names it. */
const providerLabel = (provider: AgentProvider): string =>
  provider.kind === 'openai-compatible' ? 'openai-compatible' : 'faux'

/** Message-level token estimate, the same length-over-3.5 approximation the request budget uses. */
const estimateMessageTokens = (text: string): number => Math.round(text.length / 3.5)

/** The sampling an OpenAI-compatible provider is sent: the preset values, else the provider's own. */
const effectiveSampling = (provider: AgentProvider, sampling: SamplingConfig): SamplingConfig => ({
  ...sampling,
  temperature:
    sampling.temperature ?? (provider.kind === 'openai-compatible' ? provider.temperature : null),
  maxTokens: sampling.maxTokens ?? (provider.kind === 'openai-compatible' ? provider.maxTokens : null),
})

/** The parameters the prompt viewer records: what was sent, never a credential. */
const promptViewParams = (
  provider: AgentProvider,
  sampling: SamplingConfig,
  stream: boolean,
  model: string
): Readonly<Record<string, PromptParamValue>> => {
  const effective = effectiveSampling(provider, sampling)
  return {
    model,
    stream,
    temperature: effective.temperature,
    top_p: effective.topP,
    top_k: effective.topK,
    min_p: effective.minP,
    repetition_penalty: effective.repetitionPenalty,
    max_tokens: effective.maxTokens,
  }
}

/** The reply as it is stored: the save-layer AI_OUTPUT scripts on the text, the REASONING scripts on the reasoning. */
const finalizeReply = (request: StoredRequest, generated: StreamChatResult): FinalReply => {
  const skipped = createWarningSink()
  const deps = regexDeps(request.macro.expand, skipped)
  const save = saveScripts(request.regexScripts)
  return {
    text: runRegexLayer(generated.text, save, RegexPlacement.AI_OUTPUT, deps, null),
    reasoning:
      generated.reasoning === ''
        ? ''
        : runRegexLayer(generated.reasoning, request.regexScripts, RegexPlacement.REASONING, deps, null),
    warnings: skipped.messages(),
  }
}

/** The chat variables after the prompt's macros ran; null when they wrote nothing. */
const promptVariables = (request: StoredRequest): Record<string, unknown> | null => {
  const after = request.macro.snapshotVars().local
  return sameVariables(request.variablesBefore, after)
    ? null
    : withVariableChanges(request.storedVariables, request.variablesBefore, after)
}

/**
 * What the stored reply records: the model, the reasoning and a token estimate
 * on the swipe and on the message, the activated lore on the message, and the
 * timed effects of this generation in the header.
 */
const replyWrite = (
  provider: AgentProvider,
  request: StoredRequest,
  reply: FinalReply,
  model: string,
  usage: TokenUsage | null,
  feedback: string | null,
  now: string
): SwipeWrite => {
  const api = providerLabel(provider)
  const reasoning = reply.reasoning === '' ? {} : { reasoning: reply.reasoning }
  const used = usage === null ? {} : { usage }
  const variables = promptVariables(request)
  return {
    sendDate: now,
    extrasOf: (storedText) => ({
      swipe: {
        provider: api,
        model,
        ...reasoning,
        ...used,
        tokenCount: estimateMessageTokens(storedText),
        ...(feedback === null ? {} : { feedback }),
      },
      message: {
        api,
        model,
        ...reasoning,
        ...used,
        tokenCount: estimateMessageTokens(storedText),
        activatedLore: request.lore.activated.map((entry) => entry.entryId),
      },
    }),
    metadata: {
      timedWorldInfo: request.lore.timedState,
      ...(variables === null ? {} : { variables }),
    },
  }
}

const runGeneration = async (
  deps: TavernRpcDeps,
  completion: ChatCompletion,
  input: GenerationInput
): Promise<void> => {
  const { params } = input
  const { runId, character, chatId } = params
  const emit = (event: TavernChatEvent): void => deps.post(event)
  const controller = registerGeneration(runId)
  try {
    const ctx = await deps.getContext()
    const model = createProviderRuntime(params.provider).model.id
    const request = await buildStoredRequest({
      ctx,
      character,
      chatId,
      mode: input.mode,
      messages: input.messages,
      maxContextTokens: params.maxContextTokens,
      maxResponseTokens: params.maxResponseTokens,
      feedback: input.feedback,
      model,
    })
    if (controller.signal.aborted) {
      throw new ChatGenerationAborted()
    }
    // The record is taken right before the stream starts, so it shows exactly what the provider receives.
    recordPromptView(
      {
        character,
        chatId,
        mode: input.mode,
        messages: request.messages,
        system: request.system,
        params: promptViewParams(params.provider, request.sampling, params.stream, model),
        promptTokens: request.stats.promptTokens,
        activated: request.lore.activated,
        warnings: request.warnings,
      },
      deps.logger
    )
    deps.logger.info('chat.generate.start', { runId, chatId, mode: input.mode })
    const generated = await completion({
      provider: params.provider,
      messages: request.messages,
      sampling: request.sampling,
      signal: controller.signal,
      onDelta: (delta) => {
        if (params.stream) {
          emit({ type: 'tavern.chat.delta', protocol: 1, runId, chatId, channel: 'text', delta })
        }
      },
      onReasoning: (delta) => {
        if (params.stream) {
          emit({ type: 'tavern.chat.delta', protocol: 1, runId, chatId, channel: 'reasoning', delta })
        }
      },
    })
    if (generated.text.trim() === '') {
      throw new Error('The model returned no text')
    }
    const reply = finalizeReply(request, generated)
    const write = replyWrite(
      params.provider,
      request,
      reply,
      generated.model,
      generated.usage,
      input.feedback,
      new Date().toISOString()
    )
    const updated = await input.store(ctx, reply.text, write)
    deps.logger.info('chat.generate.finish', { runId, chatId, usage: generated.usage })
    emit({
      type: 'tavern.chat.finished',
      protocol: 1,
      runId,
      chatId,
      text: reply.text,
      reasoning: reply.reasoning,
      usage: generated.usage,
      warnings: [...request.warnings, ...reply.warnings],
      chat: await storedChatView(deps.logger, ctx, character, chatId, updated),
    })
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    deps.logger.warn('chat.generate.failed', { runId, chatId, mode: input.mode, message: detail })
    if (error instanceof ChatGenerationAborted || controller.signal.aborted) {
      emit({ type: 'tavern.chat.aborted', protocol: 1, runId, chatId, reason: detail })
    } else {
      emit({ type: 'tavern.chat.failed', protocol: 1, runId, chatId, message: detail })
    }
  } finally {
    releaseGeneration(runId)
  }
}

const lastMessage = (log: ChatLogIR): ChatMessage => {
  const last = log.messages.at(-1)
  if (last === undefined) {
    throw new Error('The chat has no messages')
  }
  return last
}

/** Trimmed feedback, null when empty; a feedback longer than 1000 characters is refused. */
const normalizeFeedback = (feedback: string | null): string | null => {
  const trimmed = feedback?.trim() ?? ''
  if (trimmed.length > FEEDBACK_MAX_LENGTH) {
    throw new Error(
      `chat.regenerate: the feedback is ${String(trimmed.length)} characters long; at most ${String(FEEDBACK_MAX_LENGTH)} are allowed`
    )
  }
  return trimmed === '' ? null : trimmed
}

/** Appends the text as a user message; the stored message keeps exactly what was typed. */
const appendUserMessage = async (ctx: TavernContext, character: string, chatId: string, text: string): Promise<void> => {
  const state = await readTavernState(ctx)
  const { card } = await readCharacter(ctx, character)
  await appendMessage(ctx, {
    character,
    chatId,
    text,
    isUser: true,
    isSystem: false,
    userName: state.userName,
    characterName: card.data.name,
  })
}

/** The one-shot instruction that expresses continue and impersonate without assistant prefill. */
const directive = (mes: string): ChatMessage => ({
  name: 'system',
  is_user: true,
  is_system: false,
  send_date: new Date().toISOString(),
  mes,
})

const swipeStore = (character: string, chatId: string): ReplyStore =>
  (ctx, text, write) => appendAssistantSwipe(ctx, character, chatId, text, write)

/**
 * The generation handlers over one completion function. The worker uses
 * `streamChatCompletion`; tests pass a completion built on a provider of their
 * own without touching the production path.
 */
export const createGenerationHandlers = (completion: ChatCompletion): TavernHandlerTable => {
  const start = (deps: TavernRpcDeps, input: GenerationInput): null => {
    void runGeneration(deps, completion, input)
    return null
  }
  return {
    'chat.send': async (ctx, params, deps) => {
      const { text, ...generation } = decode(params, sendSchema, 'chat.send.params')
      await appendUserMessage(ctx, generation.character, generation.chatId, text)
      const log = await readChat(ctx, generation.character, generation.chatId)
      return start(deps, {
        params: generation,
        mode: 'send',
        feedback: null,
        messages: log.messages,
        store: swipeStore(generation.character, generation.chatId),
      })
    },
    'chat.regenerate': async (ctx, params, deps) => {
      const { feedback, ...generation } = decode(params, regenerateSchema, 'chat.regenerate.params')
      const rewrite = normalizeFeedback(feedback)
      const log = await readChat(ctx, generation.character, generation.chatId)
      const last = lastMessage(log)
      // An assistant reply is rewritten as a new swipe of its own; a chat that
      // ends on anything else gets a reply to the message that is there.
      const target = last.is_user || last.is_system ? null : last
      if (target === null && rewrite !== null) {
        throw new Error(
          'chat.regenerate: feedback rewrites the last reply, but the last message is not an assistant reply'
        )
      }
      return start(deps, {
        params: generation,
        mode: 'regenerate',
        feedback: rewrite,
        messages: target === null ? log.messages : log.messages.slice(0, -1),
        store: swipeStore(generation.character, generation.chatId),
      })
    },
    'chat.continue': async (ctx, params, deps) => {
      const generation = decode(params, object(generationFields), 'chat.continue.params')
      const log = await readChat(ctx, generation.character, generation.chatId)
      const last = lastMessage(log)
      if (last.is_user || last.is_system) {
        throw new Error('chat.continue requires the last message to be an assistant message')
      }
      const { character, chatId } = generation
      return start(deps, {
        params: generation,
        mode: 'continue',
        feedback: null,
        messages: [...log.messages, directive(CONTINUE_DIRECTIVE)],
        store: (ctx, text, write) => continueAssistantMessage(ctx, character, chatId, text, write),
      })
    },
    'chat.impersonate': async (ctx, params, deps) => {
      const generation = decode(params, object(generationFields), 'chat.impersonate.params')
      const log = await readChat(ctx, generation.character, generation.chatId)
      lastMessage(log)
      const state = await readTavernState(ctx)
      const { character, chatId } = generation
      return start(deps, {
        params: generation,
        mode: 'impersonate',
        feedback: null,
        messages: [
          ...log.messages,
          directive(`Write ${state.userName}'s next message as the user. Output only that message.`),
        ],
        store: (ctx, text, write) => appendUserSwipe(ctx, character, chatId, state.userName, text, write),
      })
    },
    'chat.trigger': async (ctx, params, deps) => {
      const generation = decode(params, object(generationFields), 'chat.trigger.params')
      const log = await readChat(ctx, generation.character, generation.chatId)
      lastMessage(log)
      const { character, chatId } = generation
      // A trigger answers the chat as it stands: no user message is appended and
      // the reply opens a new message instead of joining the swipes of the last reply.
      return start(deps, {
        params: generation,
        mode: 'regenerate',
        feedback: null,
        messages: log.messages,
        store: (ctx, text, write) => appendAssistantMessage(ctx, character, chatId, text, write),
      })
    },
  }
}

export const generationHandlers: TavernHandlerTable = createGenerationHandlers(streamChatCompletion)
