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
  TavernAssetMethodMap,
  WorldView,
} from './tavern-assets.js'
import type { ScriptResultView, TavernChatMethodMap } from './tavern-chat.js'
import type { TavernDataBankMethodMap } from './tavern-data-bank.js'
import type { StorageInfo, TavernSettings, TavernSettingsMethodMap } from './tavern-settings.js'

export * from './tavern-assets.js'
export * from './tavern-chat.js'
export * from './tavern-data-bank.js'
export * from './tavern-settings.js'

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
  /** Runs one STscript line; chat actions are applied and reported in the result. */
  readonly 'script.slash': {
    readonly params: { readonly command: string; readonly character: string; readonly chatId: string }
    readonly result: ScriptResultView
  }
}

export type TavernMethodMap = TavernAssetMethodMap &
  TavernChatMethodMap &
  TavernSettingsMethodMap &
  TavernScriptMethodMap &
  TavernDataBankMethodMap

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
  'character.scripts',
  'character.scriptDocument',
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
  'chat.dataBank',
  'chat.compact',
  'chat.swipe',
  'chat.send',
  'chat.regenerate',
  'chat.continue',
  'chat.impersonate',
  'chat.trigger',
  'chat.abort',
  'message.edit',
  'message.delete',
  'message.setHidden',
  'message.move',
  'message.add',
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
  'script.generate',
  'script.abort',
  'script.slash',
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
