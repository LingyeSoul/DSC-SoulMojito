import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import type { FrontendDocument } from './detectFrontendDocument.js'
import styles from './FrontendFrame.module.css'

/** The only message the sandbox may send: its own content height. */
const HEIGHT_MESSAGE = 'soulmofrontend:height'
const MIN_HEIGHT = 120
const MAX_HEIGHT = 1200
const INITIAL_HEIGHT = 320

const RESOURCE_SOURCES = [
  'https://cdn.jsdelivr.net',
  'https://unpkg.com',
  'https://esm.sh',
  'https://cdnjs.cloudflare.com',
  'https://cdn.tailwindcss.com',
].join(' ')

/**
 * The frame's own policy: no network by default except the CDN hosts cards
 * commonly load from, inline script and style allowed (the documents are
 * self-contained), images/fonts/media limited to https/data/blob. Mirrors the
 * plugin's FRONTEND_CSP (client-src/00-shell-head.js), minus its optional
 * wildcard switch. `base-uri 'none'` stops a document from rewriting its own
 * relative URLs; `frame-src 'none'` stops nested frames.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  `script-src 'unsafe-inline' 'unsafe-eval' ${RESOURCE_SOURCES}`,
  `style-src 'unsafe-inline' ${RESOURCE_SOURCES}`,
  'img-src data: blob: https:',
  'font-src data: blob: https:',
  'media-src data: blob: https:',
  'worker-src blob:',
  'connect-src https: blob:',
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self' about: blob:",
].join('; ')

/**
 * Reports the document's own height to the host. Coalesced by animation frame
 * and de-duplicated so a steady page sends nothing; ResizeObserver covers late
 * fonts/images, load and resize are the fallbacks. The host validates the
 * message source, so no token travels in the message.
 */
const HEIGHT_REPORTER = `(function () {
  var last = -1;
  var queued = false;
  function flush() {
    queued = false;
    var root = document.documentElement;
    var body = document.body;
    var height = 0;
    if (body) {
      var style = getComputedStyle(body);
      var margins = (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0);
      height = Math.max(body.scrollHeight, body.getBoundingClientRect().height) + margins;
    }
    if (!(height > 0) && root) height = root.scrollHeight;
    if (!(height > 0) || height === last) return;
    last = height;
    try { parent.postMessage({ type: ${JSON.stringify(HEIGHT_MESSAGE)}, height: height }, '*'); } catch {}
  }
  function schedule() {
    if (queued) return;
    queued = true;
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(flush); else setTimeout(flush, 0);
  }
  if (typeof ResizeObserver === 'function') {
    var observer = new ResizeObserver(schedule);
    if (document.documentElement) observer.observe(document.documentElement);
    if (document.body) observer.observe(document.body);
  }
  addEventListener('load', schedule);
  addEventListener('resize', schedule);
  schedule();
})();`

const escapeAttribute = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')

const CSP_META = `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(CONTENT_SECURITY_POLICY)}">`
const REPORTER_TAG = `<script>${HEIGHT_REPORTER}</script>`

/** Fragments get a quiet neutral canvas; a complete document keeps its own styles. */
const FRAGMENT_STYLE = `<style>
html { color-scheme: light dark; }
body { margin: 0; padding: 0; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; font-size: 15px; line-height: 1.6; color: CanvasText; background: Canvas; }
img, video, svg { max-width: 100%; }
</style>`

const HEAD_OPEN = /<head(?:\s[^>]*)?>/i
const HEAD_BLOCK = /<head(?:\s[^>]*)?>([\s\S]*?)<\/head\s*>/i
const BODY_BLOCK = /<body(?:\s[^>]*)?>([\s\S]*?)<\/body\s*>/i
const BODY_CLOSE = /<\/body\s*>/i
const HTML_OPEN = /<html(?:\s[^>]*)?>/i
const HTML_CLOSE = /<\/html\s*>/i
const DOCTYPE = /<!doctype\s+html\b[^>]*>/i

/**
 * Inserts before the last occurrence: a document may contain `</body>` inside a
 * script string, and only the final one closes the real body.
 */
const insertBeforeLast = (text: string, tag: RegExp, injected: string): string | null => {
  const matches = Array.from(text.matchAll(new RegExp(tag.source, `${tag.flags}g`)))
  const last = matches.at(-1)
  if (last?.index === undefined) {
    return null
  }
  return `${text.slice(0, last.index)}${injected}${text.slice(last.index)}`
}

/** The iframe document: policy first, then the sandboxed content, then the height reporter. */
const buildSrcDoc = (frontend: FrontendDocument): string => {
  if (frontend.kind === 'fragment') {
    const head = HEAD_BLOCK.exec(frontend.html)?.[1] ?? ''
    const body = BODY_BLOCK.exec(frontend.html)?.[1] ?? frontend.html.replace(HEAD_BLOCK, '')
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${CSP_META}${FRAGMENT_STYLE}${head}</head><body>${body}${REPORTER_TAG}</body></html>`
  }
  let documentText = frontend.html
  if (HEAD_OPEN.test(documentText)) {
    documentText = documentText.replace(HEAD_OPEN, (tag) => `${tag}${CSP_META}`)
  } else if (HTML_OPEN.test(documentText)) {
    documentText = documentText.replace(HTML_OPEN, (tag) => `${tag}<head>${CSP_META}</head>`)
  } else {
    documentText = documentText.replace(DOCTYPE, (tag) => `${tag}${CSP_META}`)
  }
  const withReporter =
    insertBeforeLast(documentText, BODY_CLOSE, REPORTER_TAG) ??
    insertBeforeLast(documentText, HTML_CLOSE, REPORTER_TAG)
  return withReporter ?? `${documentText}${REPORTER_TAG}`
}

interface FrontendFrameProps {
  readonly frontend: FrontendDocument
}

/**
 * A settled assistant message that is an HTML document, rendered in a sandbox
 * with no same-origin access: it cannot read the host DOM, storage or cookies,
 * and the only bridge back is its reported height. The source toggle stays for
 * inspecting what a card actually emitted.
 */
export const FrontendFrame = ({ frontend }: FrontendFrameProps) => {
  const t = useTranslate()
  const frameRef = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(INITIAL_HEIGHT)
  const [showSource, setShowSource] = useState(false)
  const srcDoc = useMemo(() => buildSrcDoc(frontend), [frontend])

  useEffect(() => {
    setHeight(INITIAL_HEIGHT)
  }, [srcDoc])

  useEffect(() => {
    const onMessage = (event: MessageEvent<unknown>): void => {
      if (event.source !== frameRef.current?.contentWindow) {
        return
      }
      const data = event.data
      if (data === null || typeof data !== 'object') {
        return
      }
      const record = data as { type?: unknown; height?: unknown }
      if (
        record.type !== HEIGHT_MESSAGE ||
        typeof record.height !== 'number' ||
        !Number.isFinite(record.height)
      ) {
        return
      }
      setHeight(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(record.height))))
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  return (
    <div className={styles.frame} data-testid="frontend-document">
      <div className={styles.bar}>
        <span className={styles.title}>{t('frontendFrameTitle')}</span>
        <button
          type="button"
          className={styles.toggle}
          aria-pressed={showSource}
          data-testid="frontend-source-toggle"
          onClick={() => setShowSource(!showSource)}
        >
          {t('frontendSource')}
        </button>
      </div>
      {showSource ? (
        <pre className={styles.source} data-testid="frontend-source">
          {frontend.html}
        </pre>
      ) : (
        <iframe
          ref={frameRef}
          className={styles.canvas}
          title={t('frontendFrameTitle')}
          sandbox="allow-scripts allow-modals allow-forms"
          srcDoc={srcDoc}
          style={{ height }}
          data-testid="frontend-frame"
        />
      )}
    </div>
  )
}
