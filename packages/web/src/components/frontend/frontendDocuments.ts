/**
 * Complete-document detection for assistant messages, ported from the plugin's
 * `frontend-documents.ts` (src/frontend-documents.ts) and the Web client's
 * inline renderer (`client-src/10-frontend-frame.js`):
 *
 * - a doctype anywhere, or a `<head>`/`<body>` element, marks a document;
 * - markdown fences win over the raw message: every fenced candidate is tested
 *   and the prose around it stays visible beside the frames;
 * - an explicit ```html fence is the author saying the payload is HTML, so a
 *   block with any tag previews as a fragment even without document markers;
 * - without a fenced document, the whole message is the document only when it
 *   itself carries one of those markers.
 */
export type FrontendDocumentKind = 'document' | 'fragment'

export interface FrontendDocument {
  readonly kind: FrontendDocumentKind
  /** The HTML handed to the iframe: the fence body or the raw message. */
  readonly html: string
}

const FENCED_DOCUMENT = /```([^\n]*)\n([\s\S]*?)```/g
const DOCTYPE = /<!doctype\s+html\b/i
const HEAD_OR_BODY = /<(?:head|body)(?:\s[^>]*)?>/i
const HTML_ROOT = /<html(?:\s[^>]*)?>/i
const HAS_TAG = /<[a-z][\s\S]*>/i
const UPDATE_VARIABLE_BLOCK =
  /<UpdateVariable(?:Variable)?\b[^>]*>[\s\S]*?<\/UpdateVariable(?:Variable)?\s*>/gi
const UPDATE_VARIABLE_CLOSE = /<\/UpdateVariable(?:Variable)?\s*>/gi
const STATUS_PLACEHOLDER = /<StatusPlaceHolder(?:Impl|READY)\s*\/?>/gi
const MVU_OK_COMMENT = /<!--\s*MVU:OK\s*-->/gi

/** Mirrors upstream `isFrontendDocument`: a doctype or a head/body element. */
const isFrontendDocument = (value: string): boolean => DOCTYPE.test(value) || HEAD_OR_BODY.test(value)

/** A fence body that is a document, or an `html` fence with any tag. */
const fencedDocument = (info: string, body: string): FrontendDocument | null => {
  const html = body.trim()
  if (html === '') {
    return null
  }
  // `<html>` roots keep their own document; everything else is wrapped as a fragment.
  const kind: FrontendDocumentKind = HTML_ROOT.test(html) ? 'document' : 'fragment'
  if (isFrontendDocument(html)) {
    return { kind, html }
  }
  const language = (info.trim().split(/\s+/)[0] ?? '').toLowerCase()
  return language === 'html' && HAS_TAG.test(html) ? { kind: 'fragment', html } : null
}

/** Documents a settled message should frame, in source order. */
export const extractFrontendDocuments = (value: unknown): readonly FrontendDocument[] => {
  const text = typeof value === 'string' ? value : ''
  if (text === '') {
    return []
  }
  const documents: FrontendDocument[] = []
  for (const match of text.matchAll(FENCED_DOCUMENT)) {
    const document = fencedDocument(match[1] ?? '', match[2] ?? '')
    if (document !== null) {
      documents.push(document)
    }
  }
  if (documents.length > 0) {
    return documents
  }
  const raw = text.trim()
  return isFrontendDocument(raw)
    ? [{ kind: HTML_ROOT.test(raw) ? 'document' : 'fragment', html: raw }]
    : []
}

/** The prose left after removing framed fences and MVU display control blocks. */
export const stripFrontendDocuments = (value: unknown): string => {
  const text = typeof value === 'string' ? value : ''
  if (text === '') {
    return ''
  }
  const stripped = text
    .replace(FENCED_DOCUMENT, (whole, info: string, body: string) =>
      fencedDocument(info, body) === null ? whole : ''
    )
    .replace(UPDATE_VARIABLE_BLOCK, '')
    .replace(UPDATE_VARIABLE_CLOSE, '')
    .replace(STATUS_PLACEHOLDER, '')
    .replace(MVU_OK_COMMENT, '')
  if (isFrontendDocument(stripped.trim())) {
    return ''
  }
  return stripped.replace(/\n{3,}/g, '\n\n').trim()
}
