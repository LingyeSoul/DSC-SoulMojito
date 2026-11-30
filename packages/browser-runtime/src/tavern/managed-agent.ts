/**
 * Managed generation: the same stored request the ST path would send, run as
 * one pi Agent turn so the model can call the chat-scoped tavern tools. The
 * transcript is rebuilt from the stored request every turn: system messages
 * move into the Agent's leading system prompt and the last user message becomes
 * the prompt, so the Agent never replays its own previous tool transcript.
 */

import { Agent } from '@earendil-works/pi-agent-core'
import type {
  AgentLoopTurnUpdate,
  AgentMessage,
  BeforeToolCallResult,
  PrepareNextTurnContext,
  StreamFn,
} from '@earendil-works/pi-agent-core'
import type { AssistantMessage, Model, Usage } from '@earendil-works/pi-ai'
import type {
  AgentModeSettings,
  AgentProvider,
  ChatToolStepView,
  ChatTraceEntry,
  TokenUsage,
} from '@dsc/contracts'
import { isRecord } from '@dsc/contracts'
import { createProviderRuntime } from '../agent/providers.js'
import { createDataBankTool } from './data-bank-context.js'
import { ChatGenerationAborted } from './generate.js'
import type { StreamChatResult } from './generate.js'
import type { SamplingConfig } from './prompt.js'
import type { StoredRequest } from './request/stored.js'
import type { TavernContext } from './store.js'
import { createTavernTools } from './tools.js'

const SCENE_DIRECTIVE = 'Continue the scene from the conversation so far. Output only the next assistant reply.'

/**
 * Appended after the preset system prompt only when tools are offered. The
 * preset's last line asks for a reply alone, so without this the model has no
 * instruction to reach for a tool when the scene depends on missing facts.
 */
export const TOOL_USE_DIRECTIVE =
  'Chat tools are available for this conversation. Call a tool when the next reply depends on a fact that is not already in the transcript or when the chat state should change. Never mention a tool call in the reply; stay in character.'

/** The system prompt of one managed run: the preset prompt plus the tool policy when tools are offered. */
export const managedSystemPromptOf = (
  systemPrompt: string,
  toolCount: number
): string => {
  if (toolCount === 0) {
    return systemPrompt
  }
  return systemPrompt === '' ? TOOL_USE_DIRECTIVE : `${systemPrompt}\n\n${TOOL_USE_DIRECTIVE}`
}

const TOOL_LIMIT_DIRECTIVE =
  'The tool-call limit for this turn is reached. Answer the user now with the information already gathered; do not call tools.'

export interface ManagedToolBudget {
  readonly beforeToolCall: () => Promise<BeforeToolCallResult | undefined>
  readonly prepareNextTurnWithContext: (turn: PrepareNextTurnContext) => AgentLoopTurnUpdate | undefined
}

/**
 * One run's tool-call budget. The first `maxToolCalls` calls pass; the next one
 * is blocked and marks the budget exhausted. The turn after that runs with an
 * empty tool list and a directive, so the model answers instead of looping.
 */
export const createToolBudget = (maxToolCalls: number): ManagedToolBudget => {
  let toolCalls = 0
  let limitReached = false
  return {
    beforeToolCall: async () => {
      if (toolCalls >= maxToolCalls) {
        limitReached = true
        return {
          block: true,
          reason: `tool call limit (${maxToolCalls}) reached; answer with the information already gathered`,
        }
      }
      toolCalls += 1
      return undefined
    },
    prepareNextTurnWithContext: (turn) => {
      if (!limitReached) {
        return undefined
      }
      return {
        context: { messages: turn.context.messages, tools: [] },
        messages: [{ role: 'system', content: TOOL_LIMIT_DIRECTIVE, timestamp: Date.now() }],
      }
    },
  }
}

const EMPTY_USAGE: AssistantMessage['usage'] = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
}

/** The sampling the ST completion applies, carried into the stream the Agent calls. */
const withSampling = (streamFn: StreamFn, sampling: SamplingConfig): StreamFn => {
  const samplingParams: Record<string, number> = {}
  if (sampling.topP !== null) samplingParams['top_p'] = sampling.topP
  if (sampling.topK !== null) samplingParams['top_k'] = sampling.topK
  if (sampling.minP !== null) samplingParams['min_p'] = sampling.minP
  if (sampling.repetitionPenalty !== null) samplingParams['repetition_penalty'] = sampling.repetitionPenalty
  return (model, context, options) =>
    streamFn(model, context, {
      ...(options ?? {}),
      ...(sampling.temperature === null ? {} : { temperature: sampling.temperature }),
      ...(sampling.maxTokens === null ? {} : { maxTokens: sampling.maxTokens }),
      ...(Object.keys(samplingParams).length === 0 ? {} : { samplingParams }),
    })
}

/** One request message as the Agent transcript stores it. */
const toAgentMessage = (message: StoredRequest['messages'][number], model: Model<string>): AgentMessage => {
  const timestamp = Date.now()
  if (message.role === 'system') {
    return { role: 'system', content: message.content, timestamp }
  }
  if (message.role === 'user') {
    return { role: 'user', content: message.content, timestamp }
  }
  return {
    role: 'assistant',
    content: [{ type: 'text', text: message.content }],
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: EMPTY_USAGE,
    stopReason: 'stop',
    timestamp,
  }
}

const tokenUsage = (usage: Usage): TokenUsage | null => {
  const total = usage.input + usage.output + usage.cacheRead + usage.cacheWrite
  if (total === 0) {
    return null
  }
  return {
    input: usage.input,
    output: usage.output,
    cacheRead: usage.cacheRead,
    cacheWrite: usage.cacheWrite,
    total: usage.totalTokens > 0 ? usage.totalTokens : total,
  }
}

export interface ManagedSeed {
  /** The text of the leading system run, which already carries the tools. */
  readonly systemPrompt: string
  /** The seeded transcript: depth-injected system messages stay in it. */
  readonly messages: readonly AgentMessage[]
  /** The user text the Agent is prompted with. */
  readonly prompt: string
}

/**
 * The Agent transcript for one request. Only the leading consecutive system run
 * is folded into `systemPrompt`; system messages later in the history (world
 * info, author's note and persona depth injections) stay in the transcript as
 * their own instructions. The tail user message becomes the prompt; a history
 * that ends on an assistant message is continued with a scene directive.
 */
export const managedSeedOf = (
  request: Pick<StoredRequest, 'messages' | 'system'>,
  model: Model<string>
): ManagedSeed => {
  let start = 0
  while (start < request.messages.length && request.messages[start]?.role === 'system') {
    start += 1
  }
  const history = request.messages.slice(start)
  const tail = history.at(-1)
  const continuesScene = tail === undefined || tail.role !== 'user'
  return {
    systemPrompt: request.system ?? '',
    messages: (continuesScene ? history : history.slice(0, -1)).map((message) =>
      toAgentMessage(message, model)
    ),
    prompt: tail !== undefined && tail.role === 'user' ? tail.content : SCENE_DIRECTIVE,
  }
}

export interface ManagedGenerationOptions {
  readonly ctx: TavernContext
  readonly character: string
  readonly chatId: string
  readonly provider: AgentProvider
  readonly request: StoredRequest
  readonly signal: AbortSignal
  /** Tool-call budget, execution order and the enabled tool set. */
  readonly agentMode: AgentModeSettings
  readonly onDelta: (delta: string) => void
  readonly onReasoning: (delta: string) => void
  /** Reports every tool call as it starts and ends, for the live activity view. */
  readonly onTool: (progress: ManagedToolProgress) => void
}

/** One call of one tool, reported while the Agent runs it. */
export interface ManagedToolProgress {
  readonly callId: string
  readonly toolName: string
  readonly phase: 'start' | 'end'
  readonly args: string
  readonly result: string
  readonly isError: boolean
  readonly durationMs: number | null
}

export interface ManagedGenerationResult extends StreamChatResult {
  /** Every tool call of the turn, in start order; what the stored reply keeps. */
  readonly tools: readonly ChatToolStepView[]
  /** Reasoning and tool calls in the order the model produced them. */
  readonly trace: readonly ChatTraceEntry[]
}

/** Longer arguments and results are stored as a preview; the full text never leaves the Agent. */
const TOOL_TEXT_LIMIT = 2000

const truncated = (text: string): string =>
  text.length <= TOOL_TEXT_LIMIT ? text : `${text.slice(0, TOOL_TEXT_LIMIT)}…`

/** The call arguments as JSON text, whatever the Agent handed over. */
export const toolArgsText = (args: unknown): string => {
  if (typeof args === 'string') {
    return truncated(args)
  }
  try {
    return truncated(JSON.stringify(args) ?? String(args))
  } catch {
    return truncated(String(args))
  }
}

/** The text blocks of a tool result joined; anything else falls back to its JSON form. */
export const toolResultText = (result: unknown): string => {
  if (typeof result === 'string') {
    return truncated(result)
  }
  if (isRecord(result)) {
    const content = result['content']
    if (Array.isArray(content)) {
      const text = content
        .flatMap((block) => {
          if (!isRecord(block) || block['type'] !== 'text' || typeof block['text'] !== 'string') {
            return []
          }
          return [block['text']]
        })
        .join('\n')
      if (text !== '') {
        return truncated(text)
      }
    }
  }
  try {
    return truncated(JSON.stringify(result) ?? String(result))
  } catch {
    return truncated(String(result))
  }
}

/**
 * Runs one managed turn over the stored request. The tail user message becomes
 * the Agent prompt; a history that ends on an assistant message is continued
 * with a short scene directive instead.
 */
export const runManagedGeneration = async (
  options: ManagedGenerationOptions
): Promise<ManagedGenerationResult> => {
  const runtime = createProviderRuntime(options.provider)
  const model = runtime.model
  const seed = managedSeedOf(options.request, model)
  const enabledTools = new Set<string>(options.agentMode.tools)
  const tools = [
    ...createTavernTools(options.ctx, options.character, options.chatId, options.request.speaker),
    createDataBankTool(options.ctx),
  ].filter((tool) => enabledTools.has(tool.name))
  // One counter per run: a turn that asks for tool N+1 is blocked and the next
  // request runs without tools, so the model must answer instead of looping.
  const agent = new Agent({
    initialState: {
      systemPrompt: managedSystemPromptOf(seed.systemPrompt, tools.length),
      model,
      messages: [...seed.messages],
      tools,
    },
    streamFn: withSampling(runtime.streamFn, options.request.sampling),
    toolExecution: options.agentMode.toolExecution,
    ...createToolBudget(options.agentMode.maxToolCalls),
  })
  const terminal: { final: AssistantMessage | null } = { final: null }
  // Calls in start order; the end event fills the entry its call id opened.
  const steps: ChatToolStepView[] = []
  const stepAt = new Map<string, number>()
  // Reasoning and tool calls in the order the model produced them.
  const trace: ChatTraceEntry[] = []
  const traceAt = new Map<string, number>()
  const setTraceTool = (step: ChatToolStepView): void => {
    const at = traceAt.get(step.callId)
    if (at === undefined) {
      traceAt.set(step.callId, trace.length)
      trace.push({ kind: 'tool', step: { ...step } })
      return
    }
    trace[at] = { kind: 'tool', step: { ...step } }
  }
  agent.subscribe((event) => {
    if (event.type === 'message_update') {
      const update = event.assistantMessageEvent
      if (update.type === 'text_delta') {
        options.onDelta(update.delta)
      } else if (update.type === 'thinking_delta') {
        options.onReasoning(update.delta)
      }
      return
    }
    if (event.type === 'tool_execution_start') {
      const step: ChatToolStepView = {
        callId: event.toolCallId,
        toolName: event.toolName,
        args: toolArgsText(event.args),
        result: '',
        isError: false,
        durationMs: null,
      }
      stepAt.set(event.toolCallId, steps.length)
      steps.push(step)
      setTraceTool(step)
      options.onTool({ ...step, phase: 'start' })
      return
    }
    if (event.type === 'tool_execution_end') {
      const result = toolResultText(event.result)
      const durationMs =
        typeof event.durationMs === 'number' && Number.isFinite(event.durationMs) && event.durationMs >= 0
          ? Math.round(event.durationMs)
          : null
      const at = stepAt.get(event.toolCallId)
      // An end without a start should not happen; recording it keeps the reply truthful if it does.
      const step: ChatToolStepView = {
        callId: event.toolCallId,
        toolName: event.toolName,
        args: at === undefined ? '' : (steps[at]?.args ?? ''),
        result,
        isError: event.isError,
        durationMs,
      }
      if (at === undefined) {
        stepAt.set(event.toolCallId, steps.length)
        steps.push(step)
      } else {
        steps[at] = step
      }
      setTraceTool(step)
      options.onTool({ ...step, phase: 'end' })
      return
    }
    if (event.type === 'message_end' && event.message.role === 'assistant') {
      // The assistant message already carries thinking and toolCall blocks in
      // output order; append them here so the trace matches what the model did.
      for (const block of event.message.content) {
        if (block.type === 'thinking') {
          if (block.thinking.trim() !== '') {
            trace.push({ kind: 'reasoning', text: block.thinking })
          }
        } else if (block.type === 'toolCall') {
          setTraceTool({
            callId: block.id,
            toolName: block.name,
            args: toolArgsText(block.arguments),
            result: '',
            isError: false,
            durationMs: null,
          })
        }
      }
      terminal.final = event.message
    }
  })
  if (options.signal.aborted) {
    throw new ChatGenerationAborted()
  }
  const abort = (): void => agent.abort()
  options.signal.addEventListener('abort', abort, { once: true })
  try {
    await agent.prompt(seed.prompt)
  } catch (error) {
    if (options.signal.aborted) {
      throw new ChatGenerationAborted()
    }
    throw error
  } finally {
    options.signal.removeEventListener('abort', abort)
  }
  if (options.signal.aborted) {
    throw new ChatGenerationAborted()
  }
  const message = terminal.final
  if (message === null) {
    throw new Error('The managed agent finished without an assistant message')
  }
  if (message.stopReason === 'aborted') {
    throw new ChatGenerationAborted()
  }
  if (message.stopReason === 'error') {
    throw new Error(message.errorMessage ?? 'The managed agent failed without a message')
  }
  return {
    text: message.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join(''),
    reasoning: message.content
      .filter((block) => block.type === 'thinking')
      .map((block) => block.thinking)
      .join(''),
    model: message.model === '' ? model.id : message.model,
    usage: tokenUsage(message.usage),
    tools: steps.map((step) => ({ ...step })),
    trace: trace.map((entry) =>
      entry.kind === 'reasoning'
        ? { kind: 'reasoning', text: entry.text }
        : { kind: 'tool', step: { ...entry.step } }
    ),
  }
}