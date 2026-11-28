import type { AgentProvider } from './index.js'
import type { PROTOCOL_VERSION } from './index.js'

export interface CharacterView {
  readonly name: string
  readonly fileName: string
  readonly spec: string
  readonly creator: string
  readonly tags: readonly string[]
  readonly description: string
  readonly personality: string
  readonly scenario: string
  readonly firstMes: string
  readonly alternateGreetings: readonly string[]
  readonly systemPrompt: string
  readonly postHistoryInstructions: string
}

export interface CharacterScriptView {
  readonly id: string
  readonly name: string
  readonly content: string
  readonly info: string
  readonly enabled: boolean
}

export interface CharacterScriptsView {
  readonly world: string | null
  readonly scripts: readonly CharacterScriptView[]
}

export interface BackupArchiveView {
  readonly fileName: string
  readonly bytes: Uint8Array
}

export interface WorldView {
  readonly name: string
  readonly fileName: string
  readonly entryCount: number
}

export interface PresetView {
  readonly name: string
  readonly fileName: string
  readonly promptCount: number
}

export interface ChatMessageView {
  readonly index: number
  readonly name: string
  readonly isUser: boolean
  readonly isSystem: boolean
  readonly sendDate: string
  readonly text: string
  readonly swipes: readonly string[]
  readonly swipeId: number
}

export interface ChatView {
  readonly character: string
  readonly chatId: string
  readonly userName: string
  readonly messages: readonly ChatMessageView[]
}

export interface TavernBootstrap {
  readonly userName: string
  readonly persona: string
  readonly characters: readonly CharacterView[]
  readonly worlds: readonly WorldView[]
  readonly presets: readonly PresetView[]
  readonly activeCharacter: string
  readonly activeWorld: string
  readonly activePreset: string
  readonly activeChat: string
  readonly storage: {
    readonly usage: number | null
    readonly quota: number | null
    readonly persisted: boolean
  }
}

export interface TavernMethodMap {
  readonly bootstrap: { readonly params: null; readonly result: TavernBootstrap }
  readonly 'character.import': {
    readonly params: { readonly bytes: Uint8Array }
    readonly result: CharacterView
  }
  readonly 'character.read': {
    readonly params: { readonly name: string }
    readonly result: CharacterView
  }
  readonly 'character.export': {
    readonly params: { readonly name: string }
    readonly result: { readonly fileName: string; readonly bytes: Uint8Array }
  }
  readonly 'character.raw': {
    readonly params: { readonly name: string }
    readonly result: { readonly fileName: string; readonly json: Readonly<Record<string, unknown>> }
  }
  readonly 'character.scripts': {
    readonly params: { readonly name: string }
    readonly result: CharacterScriptsView
  }
  readonly 'character.scriptDocument': {
    readonly params: { readonly name: string; readonly scriptId: string; readonly token: string }
    readonly result: { readonly html: string }
  }
  readonly 'template.render': {
    readonly params: {
      readonly code: string
      readonly context: Readonly<Record<string, unknown>>
      readonly character: string
      readonly chatId: string
    }
    readonly result: { readonly text: string }
  }
  readonly 'script.generate': {
    readonly params: {
      readonly generationId: string
      readonly provider: AgentProvider
      readonly config: Readonly<Record<string, unknown>>
      readonly character: string
      readonly chatId: string
    }
    readonly result: { readonly text: string }
  }
  readonly 'script.abort': {
    readonly params: { readonly generationId: string }
    readonly result: { readonly stopped: boolean }
  }
  readonly 'script.slash': {
    readonly params: {
      readonly command: string
      readonly character: string
      readonly chatId: string
    }
    readonly result: { readonly output: string }
  }
  readonly 'world.import': {
    readonly params: { readonly name: string; readonly json: Readonly<Record<string, unknown>> }
    readonly result: WorldView
  }
  readonly 'world.export': {
    readonly params: { readonly name: string }
    readonly result: { readonly fileName: string; readonly json: Readonly<Record<string, unknown>> }
  }
  readonly 'preset.import': {
    readonly params: { readonly name: string; readonly json: Readonly<Record<string, unknown>> }
    readonly result: PresetView
  }
  readonly 'preset.export': {
    readonly params: { readonly name: string }
    readonly result: { readonly fileName: string; readonly json: Readonly<Record<string, unknown>> }
  }
  readonly 'chat.create': {
    readonly params: {
      readonly character: string
      readonly chatId: string
      readonly greetingIndex: number
      readonly preset: string
      readonly world: string
    }
    readonly result: ChatView
  }
  readonly 'chat.list': {
    readonly params: { readonly character: string }
    readonly result: readonly ChatView[]
  }
  readonly 'chat.read': {
    readonly params: { readonly character: string; readonly chatId: string }
    readonly result: ChatView
  }
  readonly 'chat.send': {
    readonly params: {
      readonly runId: string
      readonly character: string
      readonly chatId: string
      readonly text: string
      readonly provider: AgentProvider
      readonly maxContextTokens: number
      readonly maxResponseTokens: number
    }
    readonly result: null
  }
  readonly 'chat.abort': {
    readonly params: { readonly runId: string }
    readonly result: null
  }
  readonly 'chat.regenerate': {
    readonly params: {
      readonly runId: string
      readonly character: string
      readonly chatId: string
      readonly provider: AgentProvider
      readonly maxContextTokens: number
      readonly maxResponseTokens: number
    }
    readonly result: null
  }
  readonly 'chat.swipe': {
    readonly params: {
      readonly character: string
      readonly chatId: string
      readonly messageIndex: number
      readonly swipeIndex: number
    }
    readonly result: ChatView
  }
  readonly 'chat.continue': {
    readonly params: {
      readonly runId: string
      readonly character: string
      readonly chatId: string
      readonly provider: AgentProvider
      readonly maxContextTokens: number
      readonly maxResponseTokens: number
    }
    readonly result: null
  }
  readonly 'chat.impersonate': {
    readonly params: {
      readonly runId: string
      readonly character: string
      readonly chatId: string
      readonly provider: AgentProvider
      readonly maxContextTokens: number
      readonly maxResponseTokens: number
    }
    readonly result: null
  }
  readonly 'chat.compact': {
    readonly params: {
      readonly character: string
      readonly chatId: string
      readonly provider: AgentProvider
      readonly keepRecent: number
      readonly maxTokens: number
    }
    readonly result: { readonly summary: string; readonly dropped: number; readonly chat: ChatView }
  }
  readonly 'backup.export': {
    readonly params: null
    readonly result: BackupArchiveView
  }
  readonly 'backup.import': {
    readonly params: { readonly bytes: Uint8Array; readonly replace: boolean }
    readonly result: { readonly imported: number }
  }
}

export type TavernMethod = keyof TavernMethodMap
export type TavernParams<M extends TavernMethod> = TavernMethodMap[M]['params']
export type TavernResult<M extends TavernMethod> = TavernMethodMap[M]['result']

export interface TavernRpcRequest {
  readonly type: 'tavern.rpc'
  readonly protocol: typeof PROTOCOL_VERSION
  readonly id: string
  readonly method: TavernMethod
  readonly params: unknown
}

export interface TavernRpcOk {
  readonly type: 'tavern.rpc.result'
  readonly protocol: typeof PROTOCOL_VERSION
  readonly id: string
  readonly ok: true
  readonly value: unknown
}

export interface TavernRpcError {
  readonly type: 'tavern.rpc.result'
  readonly protocol: typeof PROTOCOL_VERSION
  readonly id: string
  readonly ok: false
  readonly error: string
}

export type TavernRpcResult = TavernRpcOk | TavernRpcError

export interface TavernChatDelta {
  readonly type: 'tavern.chat.delta'
  readonly protocol: typeof PROTOCOL_VERSION
  readonly runId: string
  readonly chatId: string
  readonly delta: string
}

export interface TokenUsage {
  readonly input: number
  readonly output: number
  readonly total: number
}

export interface TavernChatFinished {
  readonly type: 'tavern.chat.finished'
  readonly protocol: typeof PROTOCOL_VERSION
  readonly runId: string
  readonly chatId: string
  readonly text: string
  readonly usage: TokenUsage | null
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