/**
 * Generation handlers: send, regenerate, continue and impersonate. Each
 * accepts a request, registers it so an abort can reach it, and reports
 * progress through chat events until the reply is stored. Nothing is written
 * to the chat between the start of the stream and the reply, so an abort leaves
 * the chat as it was.
 */

import type { ChatLogIR, ChatMessage } from '@dsh-soulmojito/format'
import { RegexPlacement } from '@dsh-soulmojito/format'
import { PROTOCOL_VERSION } from '@dsc/contracts'
import type {
  AgentProvider,
  ChatPreviewResult,
  ChatToolStepView,
  ChatTraceEntry,
  GenerationParams,
  PromptParamValue,
  TavernChatEvent,
  TavernParams,
  TokenUsage,
} from '@dsc/contracts'
import { runCandidateGeneration } from '../candidates.js'
import { createProviderRuntime } from '../../agent/providers.js'
import type { Decoder } from '../../protocol/decode.js'
import { DecodeError, decode, integer, nonEmptyString, nullable, object, string } from '../../protocol/decode.js'
import {
  appendAssistantMessage,
  appendAssistantSwipe,
  appendUserSwipe,
  continueAssistantMessage,
} from '../chat-actions.js'
import type { SwipeWrite } from '../chat-actions.js'
import { sameVariables, withVariableChanges } from '../chat-variables.js'
import { compactChat } from '../compaction.js'
import { mvuReceiptsOf, mvuStoredText, settleMvuReply, withMvuReceipts } from '../mvu.js'
import { FEEDBACK_MAX_LENGTH } from '../request/blocks.js'
import { ChatGenerationAborted, streamChatCompletion } from '../generate.js'
import type { StreamChatOptions, StreamChatResult } from '../generate.js'
import { registerGeneration, releaseGeneration } from '../generation-runs.js'
import { resolveGroupSpeaker } from '../group-turn.js'
import { runManagedGeneration } from '../managed-agent.js'
import type { ManagedToolProgress } from '../managed-agent.js'
import type { SamplingConfig } from '../prompt.js'
import { recordPromptView } from '../prompt-views.js'
import type { GenerationMode } from '../request/lore-settings.js'
import { buildStoredRequest } from '../request/stored.js'
import type { StoredRequest } from '../request/stored.js'
import { createWarningSink, regexDeps, runRegexLayer, saveScripts } from '../regex-apply.js'
import { mutateChatMetadata } from '../metadata.js'
import { appendMessage, readChat, readCharacter, readTavernState } from '../store.js'
import type { TavernContext } from '../store.js'
import { selectMemories } from '../memory-hybrid.js'
import { scriptTurnForTurn } from '../script-play.js'
import { agentModeOf, chatGroupSnapshotOf, chatMemoriesOf } from '../views.js'
import type { TavernHandlerTable, TavernRpcDeps } from './context.js'
import { storedChatView } from './project.js'
import { generationFields, providerSchema } from './schemas.js'

const sendSchema: Decoder<TavernParams<'chat.send'>> = object({
  ...generationFields,
  text: nonEmptyString,
})

const regenerateSchema: Decoder<TavernParams<'chat.regenerate'>> = object({
  ...generationFields,
  feedback: nullable(string),
})

const previewSchema: Decoder<TavernParams<'chat.preview'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
  provider: providerSchema,
  maxContextTokens: integer(1, null),
  maxResponseTokens: integer(1, null),
  text: nonEmptyString,
})

const candidatesSchema: Decoder<TavernParams<'chat.candidates'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
  provider: providerSchema,
  maxContextTokens: integer(1, null),
  maxResponseTokens: integer(1, null),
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
  /** Group member the generation must answer as; null lets the strategy choose. */
  readonly triggerMember: string | null
  /** Regenerate and continue keep the member that spoke last. */
  readonly preferLastSpeaker: boolean
}

/**
 * The optional `triggerMember` of a generation request. A group member must be
 * a non-empty name; absent and null both mean "let the group decide".
 */
const triggerMemberOf = (params: unknown, path: string): string | null => {
  if (typeof params !== 'object' || params === null || Array.isArray(params)) {
    return null
  }
  const raw = (params as Record<string, unknown>)['triggerMember']
  if (raw === undefined || raw === null) {
    return null
  }
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new DecodeError(`${path}.triggerMember`, 'a non-empty string or null')
  }
  return raw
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

/** The macro writes of this prompt run; null when the prompt changed no scalar. */
const promptVariableChange = (request: StoredRequest) => {
  const after = request.macro.snapshotVars().local
  return sameVariables(request.variablesBefore, after)
    ? null
    : { before: request.variablesBefore, after }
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
  now: string,
  tools: readonly ChatToolStepView[],
  trace: readonly ChatTraceEntry[],
  /** The group member the reply is stored as; null keeps the header's character name. */
  messageName: string | null,
  /** False for an impersonated user message: only an assistant floor settles MVU. */
  settlesMvu: boolean
): SwipeWrite => {
  const api = providerLabel(provider)
  const reasoning = reply.reasoning === '' ? {} : { reasoning: reply.reasoning }
  const used = usage === null ? {} : { usage }
  /**
   * Rebuilt against the log each CAS attempt takes: a managed run's tools may
   * have written variables while the reply streamed, and the MVU patch must see
   * those values rather than the request's starting tree.
   */
  const metadataOf = (log: ChatLogIR): Readonly<Record<string, unknown>> => {
    const change = promptVariableChange(request)
    const fresh = log.header.chat_metadata['variables']
    const variables =
      change === null ? fresh : withVariableChanges(fresh, change.before, change.after)
    const settlement = settlesMvu
      ? settleMvuReply({
          text: reply.text,
          variables,
          card: request.card,
          // The write lands this reply on the last message (swipe or new floor).
          turnKey: String(log.messages.length - 1),
          at: now,
          receipts: mvuReceiptsOf(log.header.chat_metadata),
          initialVariables: log.header.chat_metadata['initial_variables'],
          allowRuleScripts: request.allowMvuRuleScripts,
        })
      : null
    const metadata: Record<string, unknown> = { timedWorldInfo: request.lore.timedState }
    if (change !== null || (settlement !== null && settlement.receipt !== null)) {
      metadata['variables'] = settlement === null ? variables : settlement.variables
    }
    if (settlement !== null && settlement.receipt !== null) {
      metadata['mvu'] = withMvuReceipts(log.header.chat_metadata, settlement.receipts)
    }
    return metadata
  }
  return {
    sendDate: now,
    ...(messageName === null ? {} : { messageName }),
    extrasOf: (storedText) => ({
      swipe: {
        provider: api,
        model,
        ...reasoning,
        ...used,
        tokenCount: estimateMessageTokens(storedText),
        ...(feedback === null ? {} : { feedback }),
        // Only a managed run calls tools; the ST path stores nothing. The steps belong
        // to the swipe that produced them, so switching versions never shows another's.
        ...(tools.length === 0 ? {} : { tools }),
        ...(trace.length === 0 ? {} : { trace }),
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
    metadata: { timedWorldInfo: request.lore.timedState },
    metadataOf,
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
    const log = await readChat(ctx, character, chatId)
    const group = chatGroupSnapshotOf(log.header.chat_metadata)
    if (group === null && input.triggerMember !== null) {
      throw new Error('triggerMember names a group member, but this chat is not a group chat')
    }
    const speaker =
      group === null
        ? character
        : await resolveGroupSpeaker({
            ctx,
            groupName: character,
            members: group.members,
            disabledMembers: group.disabledMembers,
            log,
            preferLastSpeaker: input.preferLastSpeaker,
            triggerMember: input.triggerMember,
          })
    // Managed mode owns its history window; the ST path keeps the full request.
    const state = await readTavernState(ctx)
    const managedSettings = agentModeOf(log.header.chat_metadata) ? state.agentMode : null
    const memorySelection = await selectMemories({
      ctx,
      character,
      chatId,
      provider: params.provider,
      settings: state.memoryEmbedding,
      memories: chatMemoriesOf(log.header.chat_metadata),
      query: memoryQueryOf(input.messages),
      limit: 20,
    })
    const withMemoryWarning = (built: StoredRequest): StoredRequest =>
      memorySelection.warning === null
        ? built
        : { ...built, warnings: [...built.warnings, memorySelection.warning] }
    const scriptTurn = await scriptTurnForTurn({
      ctx,
      character,
      cardCharacter: group === null ? character : speaker,
      chatId,
      messages: input.messages,
    })
    const scriptBlock = scriptTurn.block
    let request = withScriptBlock(withMemoryWarning(
      await buildStoredRequest({
        ctx,
        character,
        chatId,
        speaker,
        mode: input.mode,
        messages: input.messages,
        historyRounds: managedSettings === null ? 0 : managedSettings.historyRounds,
        maxContextTokens: params.maxContextTokens,
        maxResponseTokens: params.maxResponseTokens,
        feedback: input.feedback,
        memories: memorySelection.memories,
        model,
        consumeInjections: true,
      })
    ), scriptBlock)
    // Usage pressure gate: an oversized prompt is compacted once before it is
    // sent. A compaction failure must not lose the user's turn; it becomes a
    // visible warning on the reply instead of a silent fallback.
    const compaction = (await readTavernState(ctx)).compaction
    if (request.stats.promptTokens > params.maxContextTokens * compaction.usageThresholdRatio) {
      try {
        await compactChat({
          ctx,
          character,
          chatId,
          provider: params.provider,
          keepRecent: compaction.keepRecent,
          maxTokens: compaction.maxTokens,
        })
        request = withScriptBlock(
          withMemoryWarning(
            await buildStoredRequest({
              ctx,
              character,
              chatId,
              speaker,
              mode: input.mode,
              messages: input.messages,
              historyRounds: managedSettings === null ? 0 : managedSettings.historyRounds,
              maxContextTokens: params.maxContextTokens,
              maxResponseTokens: params.maxResponseTokens,
              feedback: input.feedback,
              memories: memorySelection.memories,
              model,
              consumeInjections: true,
            })
          ),
          scriptBlock
        )
      } catch (error) {
        request = {
          ...request,
          warnings: [
            ...request.warnings,
            `Automatic context compaction was skipped: ${error instanceof Error ? error.message : String(error)}`,
          ],
        }
      }
    }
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
    const onDelta = (delta: string): void => {
      if (params.stream) {
        emit({ type: 'tavern.chat.delta', protocol: 1, runId, chatId, channel: 'text', delta })
      }
    }
    const onReasoning = (delta: string): void => {
      if (params.stream) {
        emit({ type: 'tavern.chat.delta', protocol: 1, runId, chatId, channel: 'reasoning', delta })
      }
    }
    const onTool = (progress: ManagedToolProgress): void => {
      emit({
        type: 'tavern.chat.tool',
        protocol: 1,
        runId,
        chatId,
        callId: progress.callId,
        toolName: progress.toolName,
        phase: progress.phase,
        args: progress.args,
        result: progress.result,
        isError: progress.isError,
        durationMs: progress.durationMs,
      })
    }
    let generated: StreamChatResult
    let tools: readonly ChatToolStepView[] = []
    let trace: readonly ChatTraceEntry[] = []
    if (managedSettings !== null) {
      const managed = await runManagedGeneration({
        ctx,
        character,
        chatId,
        provider: params.provider,
        request,
        signal: controller.signal,
        agentMode: managedSettings,
        onDelta,
        onReasoning,
        onTool,
      })
      generated = managed
      tools = managed.tools
      trace = managed.trace
    } else {
      generated = await completion({
        provider: params.provider,
        messages: request.messages,
        sampling: request.sampling,
        signal: controller.signal,
        onDelta,
        onReasoning,
      })
    }
    if (generated.text.trim() === '') {
      throw new Error('The model returned no text')
    }
    const finalized = finalizeReply(request, generated)
    // Stored text keeps the MVU block; the transcript strips it when projecting.
    // An impersonated message is not an assistant floor, so it gets no policy.
    const reply = {
      ...finalized,
      text: input.mode === 'impersonate' ? finalized.text : mvuStoredText(finalized.text, request.card),
    }
    // A managed run's tools and the MVU settlement both read the chat the write
    // lands on (see SwipeWrite.metadataOf), so neither overwrites the other.
    const write = replyWrite(
      params.provider,
      request,
      reply,
      generated.model,
      generated.usage,
      input.feedback,
      new Date().toISOString(),
      tools,
      trace,
      group === null ? null : speaker,
      input.mode !== 'impersonate'
    )
    const updated = await input.store(ctx, reply.text, write)
    if (scriptTurn.progress !== null) {
      try {
        await mutateChatMetadata(ctx, character, chatId, (metadata) => ({
          ...metadata,
          scriptProgress: scriptTurn.progress,
        }))
      } catch (error) {
        deps.logger.warn('chat.generate.script-progress-failed', {
          runId,
          chatId,
          message: error instanceof Error ? error.message : String(error),
        })
      }
    }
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
  const log = await readChat(ctx, character, chatId)
  // A group chat has no card under its name; the header names the owner instead.
  const characterName =
    chatGroupSnapshotOf(log.header.chat_metadata) === null
      ? (await readCharacter(ctx, character)).card.data.name
      : log.header.character_name
  await appendMessage(ctx, {
    character,
    chatId,
    text,
    isUser: true,
    isSystem: false,
    userName: state.userName,
    characterName,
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

/** The line that steers memory retrieval: the newest user message, else the newest reply. */
const memoryQueryOf = (messages: readonly ChatMessage[]): string => {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message !== undefined && message.mes.trim() !== '') {
      return message.mes
    }
  }
  return ''
}

/** Prepends the script reference as the first system block. */
const withScriptBlock = (built: StoredRequest, block: string | undefined): StoredRequest =>
  block === undefined
    ? built
    : {
        ...built,
        messages: [{ role: 'system', content: block }, ...built.messages],
        system: built.system === null ? block : `${block}\n\n${built.system}`,
      }

/** One typed line as a stored user message; it is never appended to the chat. */
const previewMessageOf = (userName: string, text: string): ChatMessage => ({
  name: userName,
  is_user: true,
  is_system: false,
  send_date: new Date().toISOString(),
  mes: text,
})

const runPreview = async (
  completion: ChatCompletion,
  ctx: TavernContext,
  input: TavernParams<'chat.preview'>
): Promise<ChatPreviewResult> => {
  const state = await readTavernState(ctx)
  const log = await readChat(ctx, input.character, input.chatId)
  const model = createProviderRuntime(input.provider).model.id
  const memorySelection = await selectMemories({
    ctx,
    character: input.character,
    chatId: input.chatId,
    provider: input.provider,
    settings: state.memoryEmbedding,
    memories: chatMemoriesOf(log.header.chat_metadata),
    query: input.text,
    limit: 20,
  })
  const previewMessages = [...log.messages, previewMessageOf(state.userName, input.text)]
  const scriptBlock = (await scriptTurnForTurn({
    ctx,
    character: input.character,
    cardCharacter: input.character,
    chatId: input.chatId,
    messages: previewMessages,
  })).block
  const request = withScriptBlock(
    await buildStoredRequest({
      ctx,
      character: input.character,
      chatId: input.chatId,
      mode: 'send',
      messages: previewMessages,
      historyRounds: 0,
      maxContextTokens: input.maxContextTokens,
      maxResponseTokens: input.maxResponseTokens,
      feedback: null,
      memories: memorySelection.memories,
      model,
      consumeInjections: false,
    }),
    scriptBlock
  )
  const generated = await completion({
    provider: input.provider,
    messages: request.messages,
    sampling: request.sampling,
    signal: new AbortController().signal,
    onDelta: () => undefined,
    onReasoning: () => undefined,
  })
  if (generated.text.trim() === '') {
    throw new Error('The model returned no preview text')
  }
  return {
    text: generated.text,
    reasoning: generated.reasoning,
    usage: generated.usage,
    warnings: memorySelection.warning === null ? request.warnings : [...request.warnings, memorySelection.warning],
  }
}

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
      // The user floor is stored now; tell the shell before the stream starts so
      // a slow, failed or detached run still shows what was sent. A projection
      // failure must not block the send itself; the pending row still covers it.
      try {
        deps.post({
          type: 'tavern.chat.user',
          protocol: PROTOCOL_VERSION,
          runId: generation.runId,
          chatId: generation.chatId,
          chat: await storedChatView(deps.logger, ctx, generation.character, generation.chatId, log),
        })
      } catch (cause) {
        deps.logger.warn('chat.send.user_view_failed', {
          message: cause instanceof Error ? cause.message : String(cause),
        })
      }
      return start(deps, {
        params: generation,
        mode: 'send',
        feedback: null,
        messages: log.messages,
        store: swipeStore(generation.character, generation.chatId),
        triggerMember: triggerMemberOf(params, 'chat.send.params'),
        preferLastSpeaker: false,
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
        triggerMember: triggerMemberOf(params, 'chat.regenerate.params'),
        preferLastSpeaker: true,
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
        triggerMember: triggerMemberOf(params, 'chat.continue.params'),
        preferLastSpeaker: true,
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
        triggerMember: triggerMemberOf(params, 'chat.impersonate.params'),
        preferLastSpeaker: true,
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
        triggerMember: triggerMemberOf(params, 'chat.trigger.params'),
        preferLastSpeaker: false,
      })
    },
    'chat.preview': async (ctx, params) => {
      const input = decode(params, previewSchema, 'chat.preview.params')
      return runPreview(completion, ctx, input)
    },
    'chat.candidates': async (ctx, params) => {
      const input = decode(params, candidatesSchema, 'chat.candidates.params')
      return runCandidateGeneration({
        ctx,
        character: input.character,
        chatId: input.chatId,
        provider: input.provider,
        maxContextTokens: input.maxContextTokens,
        maxResponseTokens: input.maxResponseTokens,
        feedback: input.feedback,
      })
    },
  }
}

export const generationHandlers: TavernHandlerTable = createGenerationHandlers(streamChatCompletion)
