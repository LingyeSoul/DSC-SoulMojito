/**
 * Complete-document detection for assistant messages, ported from the plugin's
 * `frontend-documents.ts` (src/frontend-documents.ts) and the Web client's
 * inline renderer (`client-src/10-frontend-frame.js`):
 *
 * - a message that starts with an HTML doctype or `<html>` root is a document;
 * - a message that starts with `<head>` or `<body>` is a fragment;
 * - a message that is exactly one fence is the fenced block. An explicit
 *   ```html fence is the author saying the payload is HTML, so any block with a
 *   tag previews (as a fragment); a bare fence, as upstream, only previews when
 *   its body is itself a document or fragment.
 *
 * Upstream matched those tags anywhere in the text; anchoring on the message
 * start rejects ordinary Markdown that merely mentions `<body>` or shows inline
 * HTML in prose.
 */
export type FrontendDocumentKind = 'document' | 'fragment'

export interface FrontendDocument {
  readonly kind: FrontendDocumentKind
  /** The HTML handed to the iframe: the message itself or the fence body. */
  readonly html: string
}

/** One fence and nothing else: the whole (trimmed) message is the block. */
const FENCED_BLOCK = /^```([^\s`]*)[ \t]*\r?\n([\s\S]*?)\r?\n?```$/
const HAS_TAG = /<[a-z][\s\S]*>/i
const LEADING_COMMENT = /^(?:\s*<!--[\s\S]*?-->)+/
const LEADING_DOCTYPE = /^<!doctype\s+html\b/i
const LEADING_HTML = /^<html(?:\s[^>]*)?>/i
const LEADING_PART = /^<(?:head|body)(?:\s[^>]*)?>/i
const HEAD_OR_BODY = /<(?:head|body)(?:\s[^>]*)?>/i
const CLOSING_HTML = /<\/html\s*>/i

const classify = (source: string): FrontendDocument | null => {
  const html = source.trim()
  if (html === '') {
    return null
  }
  const head = html.replace(LEADING_COMMENT, '').trimStart()
  if (LEADING_DOCTYPE.test(head)) {
    return { kind: 'document', html }
  }
  if (LEADING_HTML.test(head)) {
    // A root element with no closing tag and no head/body is a half-written
    // document; require one of the markers before framing it.
    return CLOSING_HTML.test(head) || HEAD_OR_BODY.test(head) ? { kind: 'document', html } : null
  }
  if (LEADING_PART.test(head)) {
    return { kind: 'fragment', html }
  }
  return null
}

/** Whether an assistant message body should render inside the sandboxed frame. */
export const detectFrontendDocument = (value: unknown): FrontendDocument | null => {
  const text = typeof value === 'string' ? value.trim() : ''
  if (text === '') {
    return null
  }
  const fenced = FENCED_BLOCK.exec(text)
  if (fenced !== null) {
    const info = (fenced[1] ?? '').toLowerCase()
    if (info !== '' && info !== 'html') {
      return null
    }
    const inner = (fenced[2] ?? '').trim()
    const classified = classify(inner)
    if (classified !== null) {
      return classified
    }
    return info === 'html' && HAS_TAG.test(inner) ? { kind: 'fragment', html: inner } : null
  }
  return classify(text)
}
