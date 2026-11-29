/**
 * Data bank contracts: uploaded reference text files, their search hits and the
 * RPC methods that manage them. The runtime stores one record per file; a chat
 * attaches records by id and the request carries only matching excerpts.
 */

/** One stored reference text file as the shell lists it. */
export interface DataBankSummaryView {
  readonly id: string
  readonly name: string
  readonly mime: string
  /** Original UTF-8 byte length. */
  readonly size: number
  readonly createdAt: string
  /** Number of searchable chunks. */
  readonly chunks: number
}

export interface DataBankImportView {
  readonly file: DataBankSummaryView
  /** False when the same bytes were already stored; the existing record is returned. */
  readonly created: boolean
}

/** One matching passage of one file. */
export interface DataBankHitView {
  readonly id: string
  readonly name: string
  readonly chunkIndex: number
  readonly text: string
  readonly score: number
}

/** Search is lexical only, stated explicitly so the shell never implies vectors. */
export interface DataBankSearchView {
  readonly mode: 'lexical'
  readonly hits: readonly DataBankHitView[]
}

export interface TavernDataBankMethodMap {
  readonly 'dataBank.list': { readonly params: null; readonly result: readonly DataBankSummaryView[] }
  /** Stores one UTF-8 text file; identical bytes are the same record under the first name. */
  readonly 'dataBank.import': {
    readonly params: {
      readonly name: string
      readonly mime: string | null
      readonly bytes: Uint8Array
    }
    readonly result: DataBankImportView
  }
  /** A missing id is an error, not a silent success. */
  readonly 'dataBank.delete': { readonly params: { readonly id: string }; readonly result: null }
  /**
   * Searches every stored file (`scope: 'all'`) or only the files the chat
   * attached (`scope: 'chat'`, which requires `character` and `chatId`).
   */
  readonly 'dataBank.search': {
    readonly params: {
      readonly query: string
      readonly limit: number
      readonly scope: 'all' | 'chat'
      readonly character: string | null
      readonly chatId: string | null
    }
    readonly result: DataBankSearchView
  }
}
