/**
 * Tavern RPC contract between the shell and the browser runtime worker.
 *
 * Method maps are split by domain (`tavern-assets`, `tavern-chat`,
 * `tavern-settings`) and composed here into the single `TavernMethodMap` both
 * sides type against. Bump `PROTOCOL_VERSION` in `index.js` when a message shape
 * changes incompatibly.
 */

import type { AgentProvider } from './index.js'
import type { PROTOCOL_VERSION } from './index.js'
import type {
  CharacterSummary,
  GroupSummaryView,
  PersonaView,
  PresetView,
  ScriptTreeNode,
  TavernAssetMethodMap,
  WorldView,
} from './tavern-assets.js'
export { DEFAULT_PRESET_NAME } from './tavern-assets.js'
export type {
  CharacterSummary,
  GroupSummaryView,
  PersonaView,
  PresetView,
  ScriptTreeNode,
  ScriptVariableTree,
  TavernAssetMethodMap,
  WorldView,
} from './tavern-assets.js'
import type { ChatVariableValue, ScriptResultView, TavernChatMethodMap } from './tavern-chat.js'
import type { TavernDataBankMethodMap } from './tavern-data-bank.js'
import type { FrontendMethodMap } from './tavern-frontend.js'
import type { StorageInfo, TavernSettings, TavernSettingsMethodMap } from './tavern-settings.js'
import type { TavernScriptPlayMethodMap } from './tavern-script-play.js'
import type { TavernWorkbenchMethodMap } from './tavern-workbench.js'
import type { TavernNovelMethodMap } from './tavern-novel.js'

export * from './tavern-assets.js'
export * from './tavern-chat.js'
export * from './tavern-data-bank.js'
export * from './tavern-frontend.js'
export * from './tavern-settings.js'
export * from './tavern-script-play.js'
export * from './tavern-workbench.js'
export * from './tavern-novel.js'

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

/** Everything the shell needs to render the first frame. */
export interface TavernBootstrap {
  readonly settings: TavernSettings
  readonly characters: readonly CharacterSummary[]
  readonly worlds: readonly WorldView[]
  readonly presets: readonly PresetView[]
  readonly personas: readonly PersonaView[]
  readonly groups: readonly GroupSummaryView[]
  readonly storage: StorageInfo
}

export interface TavernScriptMethodMap {
  readonly bootstrap: { readonly params: null; readonly result: TavernBootstrap }
  readonly 'character.scripts': {
    readonly params: { readonly name: string }
    readonly result: CharacterScriptsView
  }
  /** Replaces the card's `extensions.tavern_helper.scripts` tree (folders included). */
  readonly 'character.scripts.put': {
    readonly params: { readonly name: string; readonly scripts: readonly Readonly<Record<string, unknown>>[] }
    readonly result: { readonly scripts: readonly Readonly<Record<string, unknown>>[] }
  }
  /** Shallow-merges a patch into one script node, found recursively by id. */
  readonly 'character.scripts.patch': {
    readonly params: {
      readonly name: string
      readonly scriptId: string
      readonly patch: Readonly<Record<string, unknown>>
    }
    readonly result: { readonly scripts: readonly Readonly<Record<string, unknown>>[] }
  }
  readonly 'character.scriptDocument': {
    readonly params: {
      readonly name: string
      readonly scriptId: string
      readonly token: string
      readonly storageSeed: Readonly<Record<string, string>>
    }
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
  /** Gathers the data-only payload; the card iframe evaluates it locally. */
  readonly 'template.prepare': {
    readonly params: {
      readonly code: string
      readonly context: Readonly<Record<string, unknown>>
      readonly character: string
      readonly chatId: string
    }
    readonly result: TavernTemplatePayload
  }
  /** Persists the writes a card-iframe evaluation returned. */
  readonly 'template.apply': {
    readonly params: {
      readonly character: string
      readonly chatId: string
      readonly writes: readonly TavernSandboxWrite[]
    }
    readonly result: { readonly applied: number }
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
  /** Runs one STscript line; chat actions are applied and reported in the result. */
  readonly 'script.slash': {
    readonly params: { readonly command: string; readonly character: string; readonly chatId: string }
    readonly result: ScriptResultView
  }
  /** The workspace-wide JSR script tree. */
  readonly 'script.globalTrees': {
    readonly params: null
    readonly result: { readonly scriptTrees: readonly ScriptTreeNode[] }
  }
  /** Replaces the workspace-wide JSR script tree. */
  readonly 'script.globalTrees.put': {
    readonly params: { readonly scriptTrees: readonly ScriptTreeNode[] }
    readonly result: { readonly scriptTrees: readonly ScriptTreeNode[] }
  }
  /** Global STscript variables and per-script variable tables, for the JSR bridge snapshot. */
  readonly 'script.variables': {
    readonly params: null
    readonly result: {
      readonly globals: Readonly<Record<string, ChatVariableValue>>
      readonly locals: Readonly<Record<string, Readonly<Record<string, ChatVariableValue>>>>
    }
  }
  /** Replaces the global table (`scriptId: null`) or one script's table. */
  readonly 'script.variables.replace': {
    readonly params: {
      readonly scriptId: string | null
      readonly variables: Readonly<Record<string, ChatVariableValue>>
    }
    readonly result: { readonly variables: Readonly<Record<string, ChatVariableValue>> }
  }
}

export type TavernMethodMap = TavernAssetMethodMap &
  TavernChatMethodMap &
  TavernSettingsMethodMap &
  TavernScriptMethodMap &
  TavernScriptPlayMethodMap &
  TavernWorkbenchMethodMap &
  TavernNovelMethodMap &
  TavernDataBankMethodMap &
  FrontendMethodMap

export type TavernMethod = keyof TavernMethodMap
export type TavernParams<M extends TavernMethod> = TavernMethodMap[M]['params']
export type TavernResult<M extends TavernMethod> = TavernMethodMap[M]['result']

/** Every method name, kept in lockstep with `TavernMethodMap` by the type below. */
export const TAVERN_METHOD_NAMES = [
  'bootstrap',
  'character.list',
  'character.read',
  'character.import',
  'character.create',
  'character.update',
  'character.avatar',
  'character.avatar.set',
  'character.duplicate',
  'character.favorite',
  'character.export',
  'character.raw',
  'character.original',
  'character.restore',
  'character.delete',
  'character.createFromSt',
  'character.replaceFromSt',
  'character.deleteAsset',
  'character.variables',
  'character.variables.replace',
  'character.scripts',
  'character.scripts.put',
  'character.scripts.patch',
  'character.scriptDocument',
  'frontend.document',
  'world.list',
  'world.create',
  'world.import',
  'world.read',
  'world.update',
  'world.rename',
  'world.delete',
  'world.export',
  'preset.list',
  'preset.import',
  'preset.read',
  'preset.update',
  'preset.rename',
  'preset.duplicate',
  'preset.delete',
  'preset.export',
  'preset.scripts',
  'preset.scripts.put',
  'persona.list',
  'persona.create',
  'persona.update',
  'persona.delete',
  'persona.activate',
  'persona.avatar',
  'persona.avatar.set',
  'persona.import',
  'regex.list',
  'regex.save',
  'regex.saveSource',
  'regex.import',
  'regex.export',
  'quickReplies.list',
  'quickReplies.save',
  'group.list',
  'group.read',
  'group.create',
  'group.update',
  'group.delete',
  'group.import',
  'group.export',
  'chat.create',
  'chat.createGroup',
  'chat.list',
  'chat.read',
  'chat.rename',
  'chat.delete',
  'chat.duplicate',
  'chat.branch',
  'chat.checkpoint',
  'chat.export',
  'chat.import',
  'chat.greeting',
  'chat.notes',
  'chat.worlds',
  'chat.preset',
  'chat.agentMode',
  'chat.variables',
  'chat.variableTree',
  'chat.memories',
  'chat.dataBank',
  'chat.compact',
  'chat.preview',
  'chat.candidates',
  'chat.status',
  'chat.mvuUndo',
  'chat.mvuRetry',
  'chat.mvuReplace',
  'chat.swipe',
  'chat.send',
  'chat.regenerate',
  'chat.continue',
  'chat.impersonate',
  'chat.trigger',
  'chat.abort',
  'message.edit',
  'message.variables.replace',
  'message.delete',
  'message.setHidden',
  'message.move',
  'message.moveTo',
  'message.add',
  'chat.rotateMessages',
  'dataBank.list',
  'dataBank.import',
  'dataBank.delete',
  'dataBank.search',
  'settings.read',
  'settings.update',
  'storage.info',
  'storage.persist',
  'provider.models',
  'promptView.list',
  'promptView.read',
  'backup.export',
  'backup.import',
  'template.render',
  'template.prepare',
  'template.apply',
  'script.generate',
  'script.abort',
  'script.slash',
  'script.globalTrees',
  'script.globalTrees.put',
  'script.variables',
  'script.variables.replace',
  'scriptPlay.list',
  'scriptPlay.import',
  'scriptPlay.read',
  'scriptPlay.bind',
  'scriptPlay.progress',
  'workbench.inventory',
  'workbench.plans',
  'workbench.plan',
  'workbench.apply',
  'workbench.reject',
  'workbench.audition',
  'workbench.native.state',
  'workbench.native.run',
  'workbench.native.reset',
  'novel.list',
  'novel.create',
  'novel.read',
  'novel.writeNext',
  'novel.importSource',
  'novel.reviseScene',
  'novel.schedule',
  'novel.pause',
  'novel.setConcurrency',
  'novel.canonMerge',
  'novel.canonRemove',
  'novel.canonExtract',
  'novel.canonApply',
  'novel.canonDiscard',
  'novel.resume',
  'novel.stop',
  'novel.applyRevision',
  'novel.discardRevision',
  'novel.delete',
] as const

type DeclaredMethod = (typeof TAVERN_METHOD_NAMES)[number]
type MethodMissingFromList = Exclude<TavernMethod, DeclaredMethod>
type NameMissingFromMap = Exclude<DeclaredMethod, TavernMethod>

/** Fails to compile when `TAVERN_METHOD_NAMES` and `TavernMethodMap` drift apart. */
export type TavernMethodNamesMatchMap = [MethodMissingFromList, NameMissingFromMap] extends [never, never]
  ? true
  : never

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

/** Host/frame channels for the EJS evaluator injected into card iframes. */
export const TEMPLATE_EJS_MESSAGE = 'soulmojito:ejs'
export const TEMPLATE_EJS_RESULT_MESSAGE = 'soulmojito:ejs-result'

/**
 * Data-only template input shared by the worker, the page and the sandboxed
 * iframe. Provider endpoints and API keys are deliberately absent.
 */
export interface TavernTemplatePayload {
  /** Compiled body from the runtime's EJS syntax pass. */
  readonly body: string
  readonly where: string
  readonly values: Readonly<Record<string, unknown>>
  readonly variables: Readonly<Record<string, unknown>>
  readonly globalVariables: Readonly<Record<string, unknown>>
  readonly worlds: readonly TavernSandboxWorldEntry[]
  readonly presets: readonly TavernSandboxPresetPrompt[]
  readonly character: unknown
  readonly characterName: string
  readonly allowWrites: boolean
}

/**
 * One EJS render handed to a sandboxed iframe. The payload is a deliberate
 * whitelist: template input, chat variables, world entries and preset prompts
 * only. Provider endpoints and API keys never belong here.
 */
export interface TavernSandboxRenderRequest extends TavernTemplatePayload {
  readonly type: 'tavern.sandbox'
  readonly protocol: typeof PROTOCOL_VERSION
  readonly id: string
}

export interface TavernSandboxWorldEntry {
  readonly book: string
  readonly uid: number
  readonly comment: string
  readonly content: string
}

export interface TavernSandboxPresetPrompt {
  readonly name: string
  readonly content: string
}

export interface TavernSandboxWrite {
  readonly scope: 'chat' | 'global'
  readonly name: string
  readonly value: unknown
}

/** The sandbox's answer; `writes` is non-empty only when `allowWrites` was true. */
export interface TavernSandboxRenderResult {
  readonly type: 'tavern.sandbox.result'
  readonly protocol: typeof PROTOCOL_VERSION
  readonly id: string
  readonly ok: boolean
  readonly text: string
  readonly writes: readonly TavernSandboxWrite[]
  readonly error: string
}

/** One card-script generation progress event, posted while `script.generate` runs. */
export interface TavernScriptEvent {
  readonly type: 'tavern.script.event'
  readonly protocol: typeof PROTOCOL_VERSION
  readonly generationId: string
  readonly event: 'started' | 'delta' | 'done' | 'stopped' | 'error'
  readonly text: string | null
  readonly message: string | null
}
