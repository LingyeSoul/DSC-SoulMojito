/**
 * Chat contracts: the chat transcript as the shell sees it, message and chat
 * mutations, generation requests, and the streamed events a generation emits.
 */

import type { AgentProvider, TokenUsage } from './index.js'
import type { PROTOCOL_VERSION } from './index.js'
import type { ScriptVariableTree } from './tavern-assets.js'

export type ChatVariableValue = string | number | boolean

/** A JSON value as stored in an MVU patch or variable tree. */
export type MvuJsonValue =
  | string
  | number
  | boolean
  | null
  | readonly MvuJsonValue[]
  | { readonly [key: string]: MvuJsonValue }

/** True for values the chat/MVU JSON stores can carry without a lossy conversion. */
export const isMvuJsonValue = (value: unknown): value is MvuJsonValue => {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return true
  }
  if (typeof value === 'number') {
    return Number.isFinite(value)
  }
  if (Array.isArray(value)) {
    return value.every(isMvuJsonValue)
  }
  if (typeof value === 'object') {
    return Object.values(value).every(isMvuJsonValue)
  }
  return false
}

/** One leaf change of a settled MVU patch; an absent side means added or removed. */
export interface MvuChangeView {
  /** Dotted path in the chat variable tree, e.g. `stat_data.属性.生命`. */
  readonly path: string
  readonly before?: MvuJsonValue
  readonly after?: MvuJsonValue
  /** Guard/rule note when a future pass adjusted the value. */
  readonly reason: string | null
}

export type MvuReceiptStatus = 'updated' | 'unchanged' | 'failed'

/** One settled assistant reply; `turnKey` is the message index it belongs to. */
export interface MvuReceiptView {
  readonly at: string
  readonly turnKey: string
  readonly status: MvuReceiptStatus
  readonly changes: readonly MvuChangeView[]
  readonly failures: readonly string[]
  /** Set when this settlement was undone; it stays in the ring as history. */
  readonly undoneAt?: string
}

/** MVU state projected from `chat_metadata.mvu`; receipts are newest first. */
export interface ChatMvuView {
  readonly receipts: readonly MvuReceiptView[]
}

/** Per-swipe metadata recorded when the swipe was generated. */
export interface SwipeInfoView {
  readonly reasoning: string | null
  readonly model: string | null
  readonly tokenCount: number | null
  /** The feedback that produced this swipe; null for plain swipes. */
  readonly feedback: string | null
}

/** One tool call of a managed reply, as it was executed and stored. */
export interface ChatToolStepView {
  readonly callId: string
  readonly toolName: string
  /** The call arguments as JSON text; truncated to the stored preview. */
  readonly args: string
  /** The tool's text result; empty while the call is still running. */
  readonly result: string
  readonly isError: boolean
  /** Milliseconds the tool ran; null when it never executed or the runtime measured none. */
  readonly durationMs: number | null
}

/** One durable chat-scoped memory the tools and the context tab write. */
export interface ChatMemoryView {
  readonly id: string
  readonly text: string
  readonly createdAt: string
}

/** One step of a managed turn in the order it happened: a reasoning segment or a tool call. */
export type ChatTraceEntry =
  | { readonly kind: 'reasoning'; readonly text: string }
  | { readonly kind: 'tool'; readonly step: ChatToolStepView }

export interface ChatMessageView {
  readonly index: number
  readonly name: string
  readonly isUser: boolean
  readonly isSystem: boolean
  readonly isHidden: boolean
  readonly sendDate: string
  /** The stored text of the selected swipe. */
  readonly text: string
  /** The selected swipe after display-only regex scripts ran; what the transcript renders. */
  readonly displayText: string
  readonly swipes: readonly string[]
  readonly swipeId: number
  /** Aligned with `swipes`; null where a swipe has no recorded info. */
  readonly swipeInfo: readonly (SwipeInfoView | null)[]
  /** Reasoning of the selected swipe. */
  readonly reasoning: string | null
  /** Estimated tokens of the selected swipe; null when it was never estimated. */
  readonly tokenCount: number | null
  readonly model: string | null
  /** Provider/service label the selected swipe was generated with. */
  readonly provider: string | null
  /** Tokens the provider reported for the selected swipe; null before usage was recorded. */
  readonly usage: TokenUsage | null
  /** Tool calls a managed generation ran for this message; empty for every other reply. */
  readonly tools: readonly ChatToolStepView[]
  /** Reasoning and tool calls in the order they happened; the reply text itself is not a trace entry. */
  readonly trace: readonly ChatTraceEntry[]
  /** JSR message variables attached to the selected swipe; empty when none were written. */
  readonly variables: ScriptVariableTree
}

export type ChatNoteRole = 'system' | 'user' | 'assistant'
export type ChatNotePosition = 'in_prompt' | 'at_depth'

export interface ChatNoteSettings {
  readonly position: ChatNotePosition
  readonly depth: number
  readonly role: ChatNoteRole
  /** 0 sends the note on every generation; N skips N-1 generations between sends. */
  readonly interval: number
}

export interface ConversationGuideView {
  readonly id: string
  readonly text: string
  readonly createdAt: string
}

/** Chat-scoped notes: author's note, summary and persistent guides. */
export interface ChatNotesView {
  readonly notePrompt: string
  readonly noteSettings: ChatNoteSettings
  readonly summary: string
  readonly guides: readonly ConversationGuideView[]
}

export interface ChatView {
  readonly character: string
  readonly chatId: string
  readonly userName: string
  readonly messages: readonly ChatMessageView[]
  readonly notes: ChatNotesView
  /** World info files that take effect in this chat, after following the card link. */
  readonly worlds: readonly string[]
  readonly preset: string
  readonly variables: Readonly<Record<string, MvuJsonValue>>
  /** MVU settlement receipts, newest first; empty when no reply carried a patch. */
  readonly mvu: ChatMvuView
  /** Durable chat-scoped memories; they reach the prompt as reference data, never as messages. */
  readonly memories: readonly ChatMemoryView[]
  /** Data bank files attached to this chat; their matching excerpts reach the prompt as reference data. */
  readonly dataBankIds: readonly string[]
  /** True when this chat generates through the managed Agent instead of the plain ST completion. */
  readonly agentMode: boolean
  /** The member snapshot of a group chat; null for a single-character chat. */
  readonly group: ChatGroupView | null
}

/** The members a group chat was opened with; the definition may later change. */
export interface ChatGroupView {
  readonly name: string
  readonly members: readonly string[]
  readonly disabledMembers: readonly string[]
}

/** A link back to the chat a branch or checkpoint was copied from. */
export interface ChatLink {
  readonly character: string
  readonly chatId: string
  readonly messageId: number
}

export interface ChatSummaryView {
  readonly character: string
  readonly chatId: string
  /** User-defined title; empty when the chat still shows its date. */
  readonly title: string
  /** One-line plain-text excerpt of the latest message; empty when the chat has none. */
  readonly excerpt: string
  readonly messageCount: number
  readonly updatedAt: string
  readonly bookmarkLink: ChatLink | null
  readonly checkpointParent: ChatLink | null
  readonly worlds: readonly string[]
  readonly preset: string
}

export interface GenerationParams {
  readonly runId: string
  readonly character: string
  readonly chatId: string
  readonly provider: AgentProvider
  readonly maxContextTokens: number
  readonly maxResponseTokens: number
  /** False delivers no deltas: the reply appears once, when it finishes. */
  readonly stream: boolean
  /**
   * Group member a generation must answer as. Absent outside group chats; a
   * member that is not enabled is refused instead of silently replaced.
   */
  readonly triggerMember?: string | null
}

/**
 * The generation a script asked for. `trigger` answers the chat as it stands and appends
 * a new reply; `regenerate` rewrites the last reply; `continue` extends it.
 */
export type ScriptGenerationMode = 'trigger' | 'regenerate' | 'continue'

/** A generation a script asked for; the shell starts it as a streaming request. */
export interface ScriptGenerationRequest {
  readonly mode: ScriptGenerationMode
  /** Group member named by `/trigger`; null outside groups. */
  readonly member: string | null
}

export interface ScriptResultView {
  readonly output: string
  /** The chat after script mutations; null when the script changed nothing. */
  readonly chat: ChatView | null
  readonly generation: ScriptGenerationRequest | null
}

export interface ChatCompactionResult {
  readonly summary: string
  readonly dropped: number
  readonly chat: ChatView
}

/** One proposed next message for the user; a suggestion, never an automatic send. */
export type TurnCandidateKind = 'action' | 'scene'

export interface TurnCandidateView {
  readonly kind: TurnCandidateKind
  readonly text: string
}

export interface TurnCandidatesView {
  readonly items: readonly TurnCandidateView[]
  readonly generatedAt: string
  readonly feedback: string | null
}

/** Rendered card status template; HTML is inert output from the template sandbox. */
export interface ChatStatusView {
  readonly html: string | null
  readonly error: string | null
}

/** One zero-side-effect generation: nothing is stored, settled or consumed. */
export interface ChatPreviewResult {
  readonly text: string
  readonly reasoning: string
  readonly usage: TokenUsage | null
  readonly warnings: readonly string[]
}

export interface TavernChatMethodMap {
  /** Creates a chat with the greeting at `greetingIndex` as its opening message. */
  readonly 'chat.create': {
    readonly params: {
      readonly character: string
      readonly greetingIndex: number
      readonly preset: string
      readonly worlds: readonly string[]
    }
    readonly result: ChatView
  }
  /** Creates a group chat: one opening message per enabled member's group-only greeting. */
  readonly 'chat.createGroup': {
    readonly params: {
      readonly group: string
      readonly preset: string
      readonly worlds: readonly string[]
    }
    readonly result: ChatView
  }
  readonly 'chat.list': { readonly params: { readonly character: string }; readonly result: readonly ChatSummaryView[] }
  readonly 'chat.read': {
    readonly params: { readonly character: string; readonly chatId: string }
    readonly result: ChatView
  }
  /** Sets the user-defined title; an empty string returns the chat to its date title. */
  readonly 'chat.rename': {
    readonly params: { readonly character: string; readonly chatId: string; readonly title: string }
    readonly result: ChatSummaryView
  }
  readonly 'chat.delete': { readonly params: { readonly character: string; readonly chatId: string }; readonly result: null }
  readonly 'chat.duplicate': {
    readonly params: { readonly character: string; readonly chatId: string }
    readonly result: ChatSummaryView
  }
  /** Copies messages `0..messageIndex` into a new chat that links back to this one. */
  readonly 'chat.branch': {
    readonly params: { readonly character: string; readonly chatId: string; readonly messageIndex: number }
    readonly result: ChatSummaryView
  }
  /** Copies the whole chat into a snapshot that links back to this one. */
  readonly 'chat.checkpoint': {
    readonly params: { readonly character: string; readonly chatId: string }
    readonly result: ChatSummaryView
  }
  readonly 'chat.export': {
    readonly params: { readonly character: string; readonly chatId: string }
    readonly result: { readonly fileName: string; readonly bytes: Uint8Array }
  }
  readonly 'chat.import': {
    readonly params: { readonly character: string; readonly bytes: Uint8Array }
    readonly result: ChatSummaryView
  }
  /** Switches the opening message to another greeting swipe. */
  readonly 'chat.greeting': {
    readonly params: { readonly character: string; readonly chatId: string; readonly swipeIndex: number }
    readonly result: ChatView
  }
  readonly 'chat.notes': {
    readonly params: { readonly character: string; readonly chatId: string; readonly notes: ChatNotesView }
    readonly result: ChatView
  }
  /** Overrides the world info files for this chat; an empty list means follow the global selection. */
  readonly 'chat.worlds': {
    readonly params: { readonly character: string; readonly chatId: string; readonly worlds: readonly string[] }
    readonly result: ChatView
  }
  /** Pins the chat to a preset; an empty `preset` releases the pin so the chat follows the global selection. */
  readonly 'chat.preset': {
    readonly params: { readonly character: string; readonly chatId: string; readonly preset: string }
    readonly result: ChatView
  }
  /** Switches this chat between the plain ST completion and the managed Agent. */
  readonly 'chat.agentMode': {
    readonly params: { readonly character: string; readonly chatId: string; readonly enabled: boolean }
    readonly result: ChatView
  }
  /**
   * Replaces the scalar chat-scoped variables. Nested trees written by MVU or
   * other tools survive; a scalar key the caller submits wins over its tree.
   */
  readonly 'chat.variables': {
    readonly params: {
      readonly character: string
      readonly chatId: string
      readonly variables: Readonly<Record<string, MvuJsonValue>>
    }
    readonly result: ChatView
  }
  /** The raw `chat_metadata.variables` tree, nested MVU subtrees included. */
  readonly 'chat.variableTree': {
    readonly params: { readonly character: string; readonly chatId: string }
    readonly result: { readonly variables: Readonly<Record<string, unknown>> }
  }
  /** Replaces the attached data bank files; every id must exist, duplicates collapse and an empty list detaches all. */
  readonly 'chat.dataBank': {
    readonly params: {
      readonly character: string
      readonly chatId: string
      readonly ids: readonly string[]
    }
    readonly result: ChatView
  }
  /** Replaces every chat-scoped memory; ids are unique and `createdAt` is an ISO timestamp. */
  readonly 'chat.memories': {
    readonly params: {
      readonly character: string
      readonly chatId: string
      readonly memories: readonly ChatMemoryView[]
    }
    readonly result: ChatView
  }
  readonly 'chat.status': {
    readonly params: { readonly character: string; readonly chatId: string }
    readonly result: ChatStatusView
  }
  readonly 'chat.compact': {
    readonly params: {
      readonly character: string
      readonly chatId: string
      readonly provider: AgentProvider
      readonly keepRecent: number
      readonly maxTokens: number
    }
    readonly result: ChatCompactionResult
  }
  /** Generates an answer for one typed line without storing anything. */
  readonly 'chat.preview': {
    readonly params: {
      readonly character: string
      readonly chatId: string
      readonly provider: AgentProvider
      readonly maxContextTokens: number
      readonly maxResponseTokens: number
      readonly text: string
    }
    readonly result: ChatPreviewResult
  }
  /** Proposes 3–6 next user messages; feedback asks for a revision of the proposal. */
  readonly 'chat.candidates': {
    readonly params: {
      readonly character: string
      readonly chatId: string
      readonly provider: AgentProvider
      readonly maxContextTokens: number
      readonly maxResponseTokens: number
      readonly feedback: string | null
    }
    readonly result: TurnCandidatesView
  }
  /** Restores the newest un-undone MVU settlement to its before values. */
  readonly 'chat.mvuUndo': {
    readonly params: { readonly character: string; readonly chatId: string }
    readonly result: ChatView
  }
  /**
   * Re-settles a stored reply's `<UpdateVariable>` patch against the current
   * variables. `messageIndex: null` means the last assistant message.
   */
  readonly 'chat.mvuRetry': {
    readonly params: {
      readonly character: string
      readonly chatId: string
      readonly messageIndex: number | null
    }
    readonly result: ChatView
  }
  /** Replaces the whole MVU `stat_data` through the same guard/rule phases as a patch. */
  readonly 'chat.mvuReplace': {
    readonly params: {
      readonly character: string
      readonly chatId: string
      readonly statData: Readonly<Record<string, unknown>>
    }
    readonly result: {
      readonly chat: ChatView
      readonly statData: Readonly<Record<string, unknown>>
    }
  }

  /** Replaces the text of one message; `swipeIndex: null` edits the selected swipe. */
  readonly 'message.edit': {
    readonly params: {
      readonly character: string
      readonly chatId: string
      readonly messageIndex: number
      readonly text: string
      readonly swipeIndex: number | null
    }
    readonly result: ChatView
  }
  /** Replaces the JSR variable tree of the selected swipe on one message. */
  readonly 'message.variables.replace': {
    readonly params: {
      readonly character: string
      readonly chatId: string
      readonly messageIndex: number
      readonly variables: ScriptVariableTree
    }
    readonly result: { readonly variables: ScriptVariableTree }
  }
  readonly 'message.delete': {
    readonly params: { readonly character: string; readonly chatId: string; readonly messageIndex: number }
    readonly result: ChatView
  }
  readonly 'message.setHidden': {
    readonly params: {
      readonly character: string
      readonly chatId: string
      readonly messageIndex: number
      readonly hidden: boolean
    }
    readonly result: ChatView
  }
  /** Moves one message one step up (-1) or down (1). */
  readonly 'message.move': {
    readonly params: {
      readonly character: string
      readonly chatId: string
      readonly messageIndex: number
      readonly delta: -1 | 1
    }
    readonly result: ChatView
  }
  /** Moves one message to an absolute index; the target is clamped to the chat. */
  readonly 'message.moveTo': {
    readonly params: {
      readonly character: string
      readonly chatId: string
      readonly messageIndex: number
      readonly targetIndex: number
    }
    readonly result: ChatView
  }
  /**
   * Rotates the closed range `[begin, end]` around `middle`: the slice after
   * `middle` comes first, then the slice before it.
   */
  readonly 'chat.rotateMessages': {
    readonly params: {
      readonly character: string
      readonly chatId: string
      readonly begin: number
      readonly middle: number
      readonly end: number
    }
    readonly result: ChatView
  }
  readonly 'message.add': {
    readonly params: {
      readonly character: string
      readonly chatId: string
      readonly text: string
      readonly isUser: boolean
      readonly isSystem: boolean
    }
    readonly result: ChatView
  }
  /** Selects another swipe of one message. */
  readonly 'chat.swipe': {
    readonly params: {
      readonly character: string
      readonly chatId: string
      readonly messageIndex: number
      readonly swipeIndex: number
    }
    readonly result: ChatView
  }

  readonly 'chat.send': {
    readonly params: GenerationParams & { readonly text: string }
    readonly result: null
  }
  readonly 'chat.regenerate': {
    readonly params: GenerationParams & { readonly feedback: string | null }
    readonly result: null
  }
  readonly 'chat.continue': { readonly params: GenerationParams; readonly result: null }
  readonly 'chat.impersonate': { readonly params: GenerationParams; readonly result: null }
  /**
   * Generates a reply without appending a user message first, and appends it as a new
   * assistant message instead of rewriting the last one. STscript `/trigger` and `/send` use it.
   */
  readonly 'chat.trigger': { readonly params: GenerationParams; readonly result: null }
  readonly 'chat.abort': { readonly params: { readonly runId: string }; readonly result: null }
}

export type ChatStreamChannel = 'text' | 'reasoning'

/** The user's floor as stored, emitted before the reply stream starts. */
export interface TavernChatUser {
  readonly type: 'tavern.chat.user'
  readonly protocol: typeof PROTOCOL_VERSION
  readonly runId: string
  readonly chatId: string
  readonly chat: ChatView
}

export interface TavernChatDelta {
  readonly type: 'tavern.chat.delta'
  readonly protocol: typeof PROTOCOL_VERSION
  readonly runId: string
  readonly chatId: string
  readonly channel: ChatStreamChannel
  readonly delta: string
}

export interface TavernChatFinished {
  readonly type: 'tavern.chat.finished'
  readonly protocol: typeof PROTOCOL_VERSION
  readonly runId: string
  readonly chatId: string
  readonly text: string
  readonly reasoning: string
  readonly usage: TokenUsage | null
  /** Warnings raised while building the request, such as dropped sampler fields. */
  readonly warnings: readonly string[]
  readonly chat: ChatView
}

export interface TavernChatAborted {
  readonly type: 'tavern.chat.aborted'
  readonly protocol: typeof PROTOCOL_VERSION
  readonly runId: string
  readonly chatId: string
  readonly reason: string
}

export interface TavernChatFailed {
  readonly type: 'tavern.chat.failed'
  readonly protocol: typeof PROTOCOL_VERSION
  readonly runId: string
  readonly chatId: string
  readonly message: string
}

/** A tool call of a managed generation starting or finishing; emitted before the reply is stored. */
export interface TavernChatTool {
  readonly type: 'tavern.chat.tool'
  readonly protocol: typeof PROTOCOL_VERSION
  readonly runId: string
  readonly chatId: string
  readonly callId: string
  readonly toolName: string
  readonly phase: 'start' | 'end'
  /** The call arguments as JSON text. */
  readonly args: string
  /** The tool's text result; empty while the call is still running. */
  readonly result: string
  readonly isError: boolean
  /** Measured run time of the call; null when it did not execute. */
  readonly durationMs: number | null
}

export type TavernChatEvent =
  | TavernChatUser
  | TavernChatDelta
  | TavernChatTool
  | TavernChatFinished
  | TavernChatAborted
  | TavernChatFailed
