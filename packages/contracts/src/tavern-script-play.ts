/**
 * Script Play: imported long-form source text, chunked for staged reference.
 * A character card binds at most one script; progress is chat-scoped.
 */

export type ScriptFormat = 'txt' | 'md' | 'epub'

export interface ScriptSummaryView {
  readonly name: string
  readonly format: ScriptFormat
  readonly importedAt: string
  readonly chunkCount: number
  readonly totalCharacters: number
}

export interface ScriptChunkView {
  readonly index: number
  readonly text: string
}

export interface ScriptDetailView extends ScriptSummaryView {
  readonly chunks: readonly ScriptChunkView[]
}

export interface ScriptProgressView {
  readonly scriptName: string
  readonly chunkIndex: number
  readonly chunkCount: number
  readonly currentPreview: string
  readonly nextPreview: string
  readonly alignedAt: string
  readonly done: boolean
}

export interface TavernScriptPlayMethodMap {
  /** The library plus the character → script bindings currently in effect. */
  readonly 'scriptPlay.list': {
    readonly params: null
    readonly result: {
      readonly scripts: readonly ScriptSummaryView[]
      readonly bindings: Readonly<Record<string, string>>
    }
  }
  /** Imports text or EPUB bytes; a repeated name replaces the stored script. */
  readonly 'scriptPlay.import': {
    readonly params: {
      readonly name: string
      readonly text: string | null
      readonly bytes: Uint8Array | null
      readonly format: ScriptFormat | null
    }
    readonly result: ScriptDetailView
  }
  readonly 'scriptPlay.read': {
    readonly params: { readonly name: string }
    readonly result: ScriptDetailView
  }
  /** Binds one script to a character, or removes the binding with null. */
  readonly 'scriptPlay.bind': {
    readonly params: { readonly character: string; readonly scriptName: string | null }
    readonly result: { readonly scriptId: string | null }
  }
  /** The current segment and preview for one chat; null when the card has no script. */
  readonly 'scriptPlay.progress': {
    readonly params: { readonly character: string; readonly chatId: string }
    readonly result: ScriptProgressView | null
  }
}