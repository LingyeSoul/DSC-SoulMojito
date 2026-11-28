import { Agent } from '@earendil-works/pi-agent-core'
import type { AgentMessage, AgentTool } from '@earendil-works/pi-agent-core'
import type { SystemMessage } from '@earendil-works/pi-ai'
import type { AgentEvent, AgentProvider, CanonicalContextInput } from '@dsc/contracts'
import { isRecord } from '@dsc/contracts'
import type { AtomicWriter } from '../fs/atomic.js'
import type { TavernFs } from '../fs/types.js'
import { buildCanonicalPrompt } from '../context/canonical.js'
import { createProviderRuntime, extractAssistantText, extractText } from './providers.js'
import { createStoreTools } from './tools.js'

export interface AgentSessionOptions {
  readonly provider: AgentProvider
  readonly canonicalContext: CanonicalContextInput
  readonly fs: TavernFs
  readonly writer: AtomicWriter
  readonly basePath: string
  readonly tavernTools?: readonly AgentTool<object>[]
}

interface ActiveRun {
  readonly runId: string
  readonly emit: (event: AgentEvent) => void
  readonly toolArgs: Map<string, Record<string, unknown>>
  contextEmitted: boolean
  abortRequested: boolean
  settled: boolean
  finalText: string
}

/** A per-chat Agent session; one session runs at most one prompt at a time. */
export interface AgentSession {
  readonly agent: Agent
  readonly tools: readonly AgentTool<object>[]
  active: ActiveRun | null
}

export interface AgentRunOptions extends AgentSessionOptions {
  readonly runId: string
  readonly prompt: string
  readonly emit: (event: AgentEvent) => void
  readonly session?: AgentSession
  readonly onSession?: (session: AgentSession) => void
}

export interface AgentRunHandle {
  abort(): void
  readonly done: Promise<void>
}

const toolResultText = (result: unknown): string => {
  if (!isRecord(result) || !Array.isArray(result.content)) {
    return ''
  }
  return extractText(result.content)
}

const settle = (run: ActiveRun, event: AgentEvent): void => {
  if (run.settled) {
    return
  }
  run.settled = true
  run.emit(event)
}

/** Build a reusable Agent and bind its events to whichever run is active. */
export const createAgentSession = (options: AgentSessionOptions): AgentSession => {
  const canonicalPrompt = buildCanonicalPrompt(options.canonicalContext)
  const { model, streamFn } = createProviderRuntime(options.provider)
  const { tools: storeTools } = createStoreTools(options.fs, options.writer, options.basePath)
  const tools = [...(options.tavernTools ?? storeTools)]
  let session: AgentSession

  const active = (): ActiveRun | null => session.active

  const agent = new Agent({
    initialState: { systemPrompt: canonicalPrompt, model, tools },
    streamFn,
    toolExecution: 'sequential',
    prepareRequest: (request) => {
      const run = active()
      if (run !== null && !run.contextEmitted) {
        run.contextEmitted = true
        run.emit({ type: 'agent.context', protocol: 1, runId: run.runId, canonicalPrompt })
      }
      const firstSystem = request.context.messages.findIndex((message) => message.role === 'system')
      const messages: AgentMessage[] =
        firstSystem === -1
          ? [
              { role: 'system', content: canonicalPrompt, timestamp: Date.now() } satisfies SystemMessage,
              ...request.context.messages,
            ]
          : request.context.messages.map((message, index) => {
              if (index !== firstSystem || message.role !== 'system') {
                return message
              }
              return { ...message, content: canonicalPrompt }
            })
      return { context: { ...request.context, messages } }
    },
  })

  agent.subscribe((event) => {
    const run = active()
    if (run === null) {
      return
    }
    switch (event.type) {
      case 'message_update':
        if (event.assistantMessageEvent.type === 'text_delta') {
          run.emit({
            type: 'agent.text',
            protocol: 1,
            runId: run.runId,
            delta: event.assistantMessageEvent.delta,
          })
        }
        break
      case 'tool_execution_start': {
        const args = isRecord(event.args) ? event.args : {}
        run.toolArgs.set(event.toolCallId, args)
        run.emit({
          type: 'tool.execution',
          protocol: 1,
          runId: run.runId,
          callId: event.toolCallId,
          toolName: event.toolName,
          phase: 'start',
          args,
          partialResult: null,
          result: null,
          isError: false,
          durationMs: null,
        })
        break
      }
      case 'tool_execution_update': {
        const args = isRecord(event.args) ? event.args : {}
        run.emit({
          type: 'tool.execution',
          protocol: 1,
          runId: run.runId,
          callId: event.toolCallId,
          toolName: event.toolName,
          phase: 'update',
          args,
          partialResult: toolResultText(event.partialResult),
          result: null,
          isError: false,
          durationMs: null,
        })
        break
      }
      case 'tool_execution_end': {
        const args = run.toolArgs.get(event.toolCallId) ?? {}
        run.toolArgs.delete(event.toolCallId)
        run.emit({
          type: 'tool.execution',
          protocol: 1,
          runId: run.runId,
          callId: event.toolCallId,
          toolName: event.toolName,
          phase: 'end',
          args,
          partialResult: null,
          result: toolResultText(event.result),
          isError: event.isError,
          durationMs: event.durationMs ?? null,
        })
        break
      }
      case 'message_end':
        if (event.message.role === 'assistant') {
          run.finalText = extractAssistantText(event.message)
        }
        break
      case 'agent_end': {
        const last = event.messages.at(-1)
        if (last !== undefined && last.role === 'assistant') {
          run.finalText = extractAssistantText(last)
          if (run.abortRequested) {
            settle(run, { type: 'agent.aborted', protocol: 1, runId: run.runId, reason: 'aborted by user' })
            break
          }
          if (last.stopReason === 'error') {
            settle(run, {
              type: 'agent.failed',
              protocol: 1,
              runId: run.runId,
              message: last.errorMessage ?? 'provider returned an error without a message',
            })
            break
          }
          if (last.stopReason === 'aborted') {
            settle(run, {
              type: 'agent.aborted',
              protocol: 1,
              runId: run.runId,
              reason: 'provider aborted the run',
            })
            break
          }
        }
        settle(run, { type: 'agent.finished', protocol: 1, runId: run.runId, text: run.finalText })
        break
      }
      default:
        break
    }
  })

  session = { agent, tools, active: null }
  return session
}

export const startAgentRun = (options: AgentRunOptions): AgentRunHandle => {
  const session = options.session ?? createAgentSession(options)
  if (session.active !== null) {
    throw new Error(`Agent session already has an active run: ${session.active.runId}`)
  }
  const run: ActiveRun = {
    runId: options.runId,
    emit: options.emit,
    toolArgs: new Map(),
    contextEmitted: false,
    abortRequested: false,
    settled: false,
    finalText: '',
  }
  session.active = run

  const done = (async (): Promise<void> => {
    try {
      await session.agent.prompt(options.prompt)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (run.abortRequested) {
        settle(run, { type: 'agent.aborted', protocol: 1, runId: run.runId, reason: message })
      } else {
        settle(run, { type: 'agent.failed', protocol: 1, runId: run.runId, message })
      }
      return
    } finally {
      if (session.active === run) {
        session.active = null
      }
      options.onSession?.(session)
    }
    if (!run.settled) {
      if (run.abortRequested) {
        settle(run, { type: 'agent.aborted', protocol: 1, runId: run.runId, reason: 'aborted by user' })
      } else {
        settle(run, { type: 'agent.finished', protocol: 1, runId: run.runId, text: run.finalText })
      }
    }
  })()

  return {
    abort: () => {
      run.abortRequested = true
      session.agent.abort()
    },
    done,
  }
}