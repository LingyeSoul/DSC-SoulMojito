/**
 * Chat contracts: the chat transcript as the shell sees it, message and chat
 * mutations, generation requests, and the streamed events a generation emits.
 */

import type { AgentProvider, TokenUsage } from './index.js'
import type { PROTOCOL_VERSION } from './index.js'

export type ChatVariableValue = string | number | boolean

/** Per-swipe metadata recorded when the swipe was generated. */
export interface SwipeInfoView {
  readonly reasoning: string | null
  readonly model: string | null
  readonly tokenCount: number | null
  /** The feedback that produced this swipe; null for plain swipes. */
  readonly feedback: string | null
}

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
  readonly variables: Readonly<Record<string, ChatVariableValue>>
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

export type TavernChatEvent =
  | TavernChatDelta
  | TavernChatFinished
  | TavernChatAborted
  | TavernChatFailed
