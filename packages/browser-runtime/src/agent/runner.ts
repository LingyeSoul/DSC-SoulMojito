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

export interface AgentRunOptions {
  readonly runId: string
  readonly prompt: string
  readonly provider: AgentProvider
  readonly canonicalContext: CanonicalContextInput
  readonly fs: TavernFs
  readonly writer: AtomicWriter
  readonly basePath: string
  readonly emit: (event: AgentEvent) => void
  readonly tavernTools?: readonly AgentTool<object>[]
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

export const startAgentRun = (options: AgentRunOptions): AgentRunHandle => {
  const { runId, emit } = options
  const canonicalPrompt = buildCanonicalPrompt(options.canonicalContext)
  const { model, streamFn } = createProviderRuntime(options.provider)
  const { tools: storeTools } = createStoreTools(options.fs, options.writer, options.basePath)
  const tools = [...(options.tavernTools ?? storeTools)]
  let contextEmitted = false
  let abortRequested = false
  let settled = false
  let finalText = ''
  const toolArgs = new Map<string, Record<string, unknown>>()

  const settle = (event: AgentEvent): void => {
    if (settled) {
      return
    }
    settled = true
    emit(event)
  }

  const agent = new Agent({
    initialState: { systemPrompt: canonicalPrompt, model, tools },
    streamFn,
    toolExecution: 'sequential',
    prepareRequest: (request) => {
      if (!contextEmitted) {
        contextEmitted = true
        emit({ type: 'agent.context', protocol: 1, runId, canonicalPrompt })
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
    switch (event.type) {
      case 'message_update':
        if (event.assistantMessageEvent.type === 'text_delta') {
          emit({
            type: 'agent.text',
            protocol: 1,
            runId,
            delta: event.assistantMessageEvent.delta,
          })
        }
        break
      case 'tool_execution_start': {
        const args = isRecord(event.args) ? event.args : {}
        toolArgs.set(event.toolCallId, args)
        emit({
          type: 'tool.execution',
          protocol: 1,
          runId,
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
        emit({
          type: 'tool.execution',
          protocol: 1,
          runId,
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
        const args = toolArgs.get(event.toolCallId) ?? {}
        toolArgs.delete(event.toolCallId)
        emit({
          type: 'tool.execution',
          protocol: 1,
          runId,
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
          finalText = extractAssistantText(event.message)
        }
        break
      case 'agent_end': {
        const last = event.messages.at(-1)
        if (last !== undefined && last.role === 'assistant') {
          finalText = extractAssistantText(last)
          if (abortRequested) {
            settle({ type: 'agent.aborted', protocol: 1, runId, reason: 'aborted by user' })
            break
          }
          if (last.stopReason === 'error') {
            settle({
              type: 'agent.failed',
              protocol: 1,
              runId,
              message: last.errorMessage ?? 'provider returned an error without a message',
            })
            break
          }
          if (last.stopReason === 'aborted') {
            settle({ type: 'agent.aborted', protocol: 1, runId, reason: 'provider aborted the run' })
            break
          }
        }
        settle({ type: 'agent.finished', protocol: 1, runId, text: finalText })
        break
      }
      default:
        break
    }
  })

  const done = (async (): Promise<void> => {
    try {
      await agent.prompt(options.prompt)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (abortRequested) {
        settle({ type: 'agent.aborted', protocol: 1, runId, reason: message })
      } else {
        settle({ type: 'agent.failed', protocol: 1, runId, message })
      }
      return
    }
    if (!settled) {
      if (abortRequested) {
        settle({ type: 'agent.aborted', protocol: 1, runId, reason: 'aborted by user' })
      } else {
        settle({ type: 'agent.finished', protocol: 1, runId, text: finalText })
      }
    }
  })()

  return {
    abort: () => {
      abortRequested = true
      agent.abort()
    },
    done,
  }
}