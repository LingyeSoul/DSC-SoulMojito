/**
 * Wire contract between the main thread and the browser runtime worker.
 * This file is the single source of truth for both sides; bump
 * `PROTOCOL_VERSION` when a message shape changes incompatibly.
 */

import type {
  TavernChatEvent,
  TavernRpcRequest,
  TavernRpcResult,
  TavernSandboxRenderRequest,
  TavernSandboxRenderResult,
  TavernScriptEvent,
} from './tavern.js'

export const PROTOCOL_VERSION = 1 as const

/** The effort values a provider may accept; `off` asks for none. */
export const REASONING_EFFORT_VALUES = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const

/** How much reasoning a model may spend before it answers. `off` asks for none. */
export type ReasoningEffort = (typeof REASONING_EFFORT_VALUES)[number]

export interface OpenAiCompatibleProvider {
  readonly kind: 'openai-compatible'
  readonly baseUrl: string
  readonly apiKey: string
  readonly model: string
  readonly temperature: number
  readonly maxTokens: number
  readonly reasoningEffort: ReasoningEffort
}

/**
 * The endpoint half of an OpenAI-compatible provider. Listing models needs only
 * the address and an optional key, so a model must not be filled in first.
 */
export interface OpenAiCompatibleEndpoint {
  readonly kind: 'openai-compatible'
  readonly baseUrl: string
  readonly apiKey: string
}

export interface FauxProvider {
  readonly kind: 'faux'
  readonly scenario: 'tools' | 'slow' | 'chat' | 'novel' | 'canon'
}

export type AgentProvider = OpenAiCompatibleProvider | FauxProvider

/**
 * Token usage of one generation as reported by the provider. `input` is the
 * uncached prompt; `total` includes cache reads and writes.
 */
export interface TokenUsage {
  readonly input: number
  readonly output: number
  readonly cacheRead: number
  readonly cacheWrite: number
  readonly total: number
}

export interface CanonicalContextInput {
  readonly characterName: string
  readonly persona: string
  readonly worldInfo: string
  readonly instructions: string
}

export interface AgentRunRequest {
  readonly type: 'agent.run'
  readonly protocol: typeof PROTOCOL_VERSION
  readonly runId: string
  readonly prompt: string
  readonly provider: AgentProvider
  readonly canonicalContext: CanonicalContextInput
  readonly tavernSession?: {
    readonly character: string
    readonly chatId: string
  }
}

export interface AgentAbortRequest {
  readonly type: 'agent.abort'
  readonly protocol: typeof PROTOCOL_VERSION
  readonly runId: string
}

export interface StorageProbeRequest {
  readonly type: 'storage.probe'
  readonly protocol: typeof PROTOCOL_VERSION
  readonly probeId: string
}

export type MainToWorker =
  | AgentRunRequest
  | AgentAbortRequest
  | StorageProbeRequest
  | TavernRpcRequest
  | TavernSandboxRenderResult

export type ToolExecutionPhase = 'start' | 'update' | 'end'

export interface ToolExecutionEvent {
  readonly type: 'tool.execution'
  readonly protocol: typeof PROTOCOL_VERSION
  readonly runId: string
  readonly callId: string
  readonly toolName: string
  readonly phase: ToolExecutionPhase
  readonly args: Readonly<Record<string, unknown>>
  readonly partialResult: string | null
  readonly result: string | null
  readonly isError: boolean
  readonly durationMs: number | null
}

export interface AgentTextDelta {
  readonly type: 'agent.text'
  readonly protocol: typeof PROTOCOL_VERSION
  readonly runId: string
  readonly delta: string
}

export interface AgentContextEvent {
  readonly type: 'agent.context'
  readonly protocol: typeof PROTOCOL_VERSION
  readonly runId: string
  readonly canonicalPrompt: string
}

export interface AgentAborted {
  readonly type: 'agent.aborted'
  readonly protocol: typeof PROTOCOL_VERSION
  readonly runId: string
  readonly reason: string
}

export interface AgentFinished {
  readonly type: 'agent.finished'
  readonly protocol: typeof PROTOCOL_VERSION
  readonly runId: string
  readonly text: string
}

export interface AgentFailed {
  readonly type: 'agent.failed'
  readonly protocol: typeof PROTOCOL_VERSION
  readonly runId: string
  readonly message: string
}

export type AgentEvent =
  | ToolExecutionEvent
  | AgentTextDelta
  | AgentContextEvent
  | AgentAborted
  | AgentFinished
  | AgentFailed

export interface StorageProbeCheck {
  readonly name: string
  readonly passed: boolean
  readonly detail: string
}

export interface StorageProbeResult {
  readonly type: 'storage.result'
  readonly protocol: typeof PROTOCOL_VERSION
  readonly probeId: string
  readonly checks: readonly StorageProbeCheck[]
  readonly error: string | null
}

export type WorkerToMain =
  | AgentEvent
  | StorageProbeResult
  | TavernRpcResult
  | TavernChatEvent
  | TavernScriptEvent
  | TavernSandboxRenderRequest

export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

export const hasProtocol = (value: unknown): boolean =>
  isRecord(value) && value.protocol === PROTOCOL_VERSION
export * from './tavern.js'
