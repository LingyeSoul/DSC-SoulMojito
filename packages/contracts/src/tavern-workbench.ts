/**
 * Card workbench: a plan-first character editor. The model proposes field
 * changes, the user reviews the diff, and only an approved plan writes a card.
 */

import type { AgentProvider } from './index.js'
import type { CharacterSummary } from './tavern-assets.js'

export type WorkbenchAssetKind = 'character' | 'world' | 'preset' | 'mvu'
export type WorkbenchPlanAction = 'create' | 'update'

export interface WorkbenchFieldChange {
  readonly field: string
  readonly before: unknown
  readonly after: unknown
}

export interface WorkbenchToolTraceView {
  readonly toolName: string
  readonly args: string
  readonly result: string
  readonly isError: boolean
}

export interface WorkbenchChatMessageView {
  readonly id: string
  readonly role: 'user' | 'assistant'
  readonly text: string
  readonly createdAt: string
  readonly tools: readonly WorkbenchToolTraceView[]
}

export interface WorkbenchNativeStateView {
  readonly messages: readonly WorkbenchChatMessageView[]
  readonly plans: readonly WorkbenchPlanView[]
}

export interface WorkbenchPlanView {
  readonly id: string
  readonly asset: WorkbenchAssetKind
  readonly action: WorkbenchPlanAction
  /** Current card name for an update; null for a new card. */
  readonly character: string | null
  readonly name: string
  readonly instructions: string
  readonly createdAt: string
  /** The proposed card fields; only the fields present are changed. */
  readonly fields: Readonly<Record<string, unknown>>
  readonly changes: readonly WorkbenchFieldChange[]
}

export interface TavernWorkbenchMethodMap {
  /** The cards a plan can target. */
  readonly 'workbench.inventory': {
    readonly params: null
    readonly result: {
      readonly characters: readonly CharacterSummary[]
      readonly worlds: readonly { readonly name: string; readonly entryCount: number }[]
      readonly presets: readonly { readonly name: string; readonly promptCount: number }[]
    }
  }
  readonly 'workbench.plans': {
    readonly params: null
    readonly result: readonly WorkbenchPlanView[]
  }
  /** The persisted native workbench conversation and its pending plans. */
  readonly 'workbench.native.state': {
    readonly params: null
    readonly result: WorkbenchNativeStateView
  }
  /** One AgentLoop turn with inventory/read/propose tools; it never applies a plan. */
  readonly 'workbench.native.run': {
    readonly params: {
      readonly provider: AgentProvider
      readonly prompt: string
      readonly maxResponseTokens: number
    }
    readonly result: WorkbenchNativeStateView
  }
  readonly 'workbench.native.reset': {
    readonly params: null
    readonly result: null
  }
  /** Asks the model for a plan; nothing is written to the card yet. */
  readonly 'workbench.plan': {
    readonly params: {
      readonly asset: WorkbenchAssetKind
      readonly character: string | null
      readonly instructions: string
      readonly provider: AgentProvider
      readonly maxResponseTokens: number
    }
    readonly result: WorkbenchPlanView
  }
  readonly 'workbench.apply': {
    readonly params: { readonly id: string }
    readonly result: { readonly name: string }
  }
  readonly 'workbench.reject': { readonly params: { readonly id: string }; readonly result: null }
  /** One in-character audition of a card; no chat or card write. */
  readonly 'workbench.audition': {
    readonly params: {
      readonly character: string
      readonly scenario: string
      readonly provider: AgentProvider
      readonly maxResponseTokens: number
    }
    readonly result: { readonly text: string }
  }
}