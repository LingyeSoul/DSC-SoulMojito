/**
 * Frontend document contract: the shell detects complete HTML documents in a
 * message, and the worker assembles each one into a sandboxed srcdoc with the
 * TavernHelper runtime. Keeping the assembly in the worker keeps the JSR prelude
 * (hundreds of kilobytes of source text) out of the shell bundle.
 */
export interface FrontendDocumentInput {
  readonly kind: 'document' | 'fragment'
  readonly html: string
}

/** One enabled card script injected into the shared frontend document. */
export interface FrontendScriptInput {
  readonly id: string
  readonly name: string
  readonly info: string
  readonly content: string
}

export interface FrontendDocumentBuildParams {
  /** Scopes helper postMessage traffic; also written into the height reports. */
  readonly token: string
  /** Message floor the document belongs to; -1 outside a transcript. */
  readonly messageId: number
  readonly documents: readonly FrontendDocumentInput[]
  /** Scripts injected into the document at `scriptHostIndex`; empty for a plain frontend. */
  readonly scripts: readonly FrontendScriptInput[]
  /** Index of the document that hosts the shared scripts; -1 when there is none. */
  readonly scriptHostIndex: number
  /** Persisted localStorage entries the iframe starts from. */
  readonly storageSeed: Readonly<Record<string, string>>
  /** Allow scripts/styles from arbitrary HTTPS origins in addition to the bundled CDNs. */
  readonly externalResources: boolean
  /** Concrete host canvas color; the iframe paints it behind transparent cards. */
  readonly hostBackground: string
}

export interface FrontendMethodMap {
  /** Assembles the sandboxed srcdoc for each detected document, sharing one helper token. */
  readonly 'frontend.document': {
    readonly params: FrontendDocumentBuildParams
    readonly result: { readonly documents: readonly string[] }
  }
}
