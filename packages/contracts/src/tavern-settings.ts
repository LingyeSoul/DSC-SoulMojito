/**
 * Workspace contracts: the persisted settings file, storage status, provider
 * probing, the prompt viewer ring buffer, and whole-library backups.
 */

import type { OpenAiCompatibleEndpoint } from './index.js'

/** World info engine defaults; every field is explicit so a missing one is a bug, not a default. */
export interface WorldInfoSettings {
  /** How many recent messages are scanned for keywords. */
  readonly scanDepth: number
  /** Share of the context budget entries may fill, in percent. */
  readonly budgetPercent: number
  /** Hard budget cap in tokens; 0 means percent only. */
  readonly budgetCap: number
  /** Recursion rounds after the first scan; 0 means unlimited. */
  readonly maxRecursionSteps: number
  /** Entries kept from the first scan even when the budget is exceeded. */
  readonly minActivations: number
  /** Scan depth needed before `minActivations` applies. */
  readonly minActivationsDepthMax: number
  readonly recursive: boolean
  readonly caseSensitive: boolean
  readonly matchWholeWords: boolean
  readonly useGroupScoring: boolean
  /** Scan message text with a `Name: ` prefix. */
  readonly includeNames: boolean
}

export const DEFAULT_WORLD_INFO_SETTINGS: WorldInfoSettings = {
  scanDepth: 2,
  budgetPercent: 25,
  budgetCap: 0,
  maxRecursionSteps: 0,
  minActivations: 0,
  minActivationsDepthMax: 0,
  recursive: true,
  caseSensitive: false,
  matchWholeWords: false,
  useGroupScoring: false,
  includeNames: true,
}

/** Tools the managed Agent can expose; the names are the runtime `AgentTool.name` values. */
export const AGENT_TOOL_NAMES = [
  'tavern_character_get',
  'tavern_lore_search',
  'tavern_history_search',
  'variable_list',
  'variable_get',
  'variable_set',
  'memory_search',
  'memory_write',
  'data_bank_search',
  'tavern_script_read',
  'tavern_script_advance',
] as const

export type AgentToolName = (typeof AGENT_TOOL_NAMES)[number]

export type AgentToolExecution = 'sequential' | 'parallel'

/** Largest history window a managed turn may load; the settings decoder and the form share it. */
export const AGENT_HISTORY_ROUNDS_MAX = 500

/** Parameters of one managed turn; applied by the runtime, not just stored. */
export interface AgentModeSettings {
  /** Hard cap on tool calls in one turn; a later call is blocked and the model must answer. */
  readonly maxToolCalls: number
  /**
   * Recent chat rounds loaded into the managed request. A round is one assistant
   * reply plus the messages that followed the previous reply; 0 keeps every
   * message the context budget allows.
   */
  readonly historyRounds: number
  readonly toolExecution: AgentToolExecution
  /** Tools offered to the model, by runtime name; an empty list means no tools. */
  readonly tools: readonly AgentToolName[]
}

export const DEFAULT_AGENT_MODE_SETTINGS: AgentModeSettings = {
  maxToolCalls: 16,
  historyRounds: 0,
  toolExecution: 'sequential',
  tools: [...AGENT_TOOL_NAMES],
}

/** Automatic context compaction: pressure gate and the size of the summary window. */
export interface CompactionSettings {
  /** Compact when the estimated prompt exceeds this share of the context budget. */
  readonly usageThresholdRatio: number
  /** Messages kept verbatim after compaction. */
  readonly keepRecent: number
  /** Maximum output tokens of the summary call. */
  readonly maxTokens: number
}

export const DEFAULT_COMPACTION_SETTINGS: CompactionSettings = {
  usageThresholdRatio: 0.7,
  keepRecent: 20,
  maxTokens: 512,
}

/**
 * Memory retrieval: lexical search is always available. Enabling embeddings
 * sends memory text to the current chat provider's `/embeddings` endpoint; the
 * API key stays on the main thread and is passed per request.
 */
export interface MemoryEmbeddingSettings {
  readonly enabled: boolean
  /** Embedding model id; empty when embeddings are off. */
  readonly model: string
}

export const DEFAULT_MEMORY_EMBEDDING_SETTINGS: MemoryEmbeddingSettings = {
  enabled: false,
  model: '',
}

/** The persisted workspace settings (`state.json`), always complete on the wire. */
export interface TavernSettings {
  readonly userName: string
  readonly activeCharacter: string
  readonly activeWorlds: readonly string[]
  readonly activePreset: string
  /** Name of the active persona; empty when none is selected. */
  readonly activePersona: string
  /** Card-linked worlds the user switched off. */
  readonly disabledAutoWorlds: readonly string[]
  /** True when a card's linked world info is active in that card's chats. */
  readonly worldFollowsCharacter: boolean
  readonly worldInfo: WorldInfoSettings
  readonly quickRepliesEnabled: boolean
  readonly characterFavorites: readonly string[]
  readonly defaultContextTokens: number
  readonly defaultResponseTokens: number
  readonly streamReplies: boolean
  /** Inject the card's enabled TavernHelper scripts into the newest message frontend. */
  readonly cardScriptsAutoRun: boolean
  /** Allow scripts/styles from arbitrary HTTPS origins inside message frontends. */
  readonly frontendExternalResources: boolean
  /** Execute EJS inside preset prompt content; off by default, like the v1 spec. */
  readonly allowPresetTemplates: boolean
  /** Evaluate MVU `$rules` when/then as arbitrary JavaScript instead of the documented subset. */
  readonly allowMvuRuleScripts: boolean
  /** Let a message frontend call the full TavernHelper surface, not just snapshot/frame.prefs. */
  readonly allowMessageFrontendWrites: boolean
  /** New chats start in the managed Agent mode instead of the plain ST completion. */
  readonly defaultAgentMode: boolean
  /** Managed-turn parameters; used whenever a chat runs in that mode. */
  readonly agentMode: AgentModeSettings
  readonly compaction: CompactionSettings
  readonly memoryEmbedding: MemoryEmbeddingSettings
}

/** A partial settings update; absent keys keep their stored value. */
export interface TavernSettingsPatch {
  readonly userName?: string
  readonly activeCharacter?: string
  readonly activeWorlds?: readonly string[]
  readonly activePreset?: string
  readonly activePersona?: string
  readonly disabledAutoWorlds?: readonly string[]
  readonly worldFollowsCharacter?: boolean
  readonly worldInfo?: WorldInfoSettings
  readonly quickRepliesEnabled?: boolean
  readonly characterFavorites?: readonly string[]
  readonly defaultContextTokens?: number
  readonly defaultResponseTokens?: number
  readonly streamReplies?: boolean
  readonly cardScriptsAutoRun?: boolean
  readonly frontendExternalResources?: boolean
  readonly allowPresetTemplates?: boolean
  readonly allowMvuRuleScripts?: boolean
  readonly allowMessageFrontendWrites?: boolean
  readonly defaultAgentMode?: boolean
  readonly agentMode?: AgentModeSettings
  readonly compaction?: CompactionSettings
  readonly memoryEmbedding?: MemoryEmbeddingSettings
}

export interface StorageInfo {
  readonly usage: number | null
  readonly quota: number | null
  readonly persisted: boolean
  /** False when the browser does not expose `navigator.storage.persist`. */
  readonly persistable: boolean
}

export interface PromptViewSummary {
  readonly seq: number
  readonly at: string
  /** Generation mode that produced the request: send, regenerate, continue, impersonate. */
  readonly mode: string
  readonly promptTokens: number
  readonly messageCount: number
}

export interface PromptLoreTraceEntry {
  readonly world: string
  readonly uid: number
  readonly name: string
  readonly matchedKeys: readonly string[]
  readonly position: number
  readonly depth: number
  readonly order: number
  readonly reason: string
  readonly constant: boolean
}

export type PromptParamValue = number | string | boolean | null

/** One recorded request: exactly what the provider received, plus how world info was activated. */
export interface PromptViewRecord {
  readonly seq: number
  readonly at: string
  readonly mode: string
  readonly character: string
  readonly chatId: string
  readonly system: string | null
  readonly messages: readonly {
    readonly role: 'system' | 'user' | 'assistant'
    readonly content: string
  }[]
  readonly params: Readonly<Record<string, PromptParamValue>>
  readonly promptTokens: number
  readonly loreTrace: readonly PromptLoreTraceEntry[] | null
  readonly warnings: readonly string[]
}

export interface BackupArchiveView {
  readonly fileName: string
  readonly bytes: Uint8Array
}

export interface TavernSettingsMethodMap {
  readonly 'settings.read': { readonly params: null; readonly result: TavernSettings }
  readonly 'settings.update': {
    readonly params: { readonly patch: TavernSettingsPatch }
    readonly result: TavernSettings
  }
  readonly 'storage.info': { readonly params: null; readonly result: StorageInfo }
  /** Requests the persistent-storage grant; the result reports whether it was already or is now granted. */
  readonly 'storage.persist': { readonly params: null; readonly result: { readonly persisted: boolean } }
  /** Lists model ids from `GET {baseUrl}/models`; CORS and auth failures surface as errors with status and body. */
  readonly 'provider.models': {
    readonly params: { readonly endpoint: OpenAiCompatibleEndpoint }
    readonly result: { readonly models: readonly string[] }
  }
  readonly 'promptView.list': {
    readonly params: { readonly character: string; readonly chatId: string }
    readonly result: readonly PromptViewSummary[]
  }
  readonly 'promptView.read': { readonly params: { readonly seq: number }; readonly result: PromptViewRecord }
  readonly 'backup.export': { readonly params: null; readonly result: BackupArchiveView }
  readonly 'backup.import': {
    readonly params: { readonly bytes: Uint8Array; readonly replace: boolean }
    readonly result: { readonly imported: number }
  }
}
