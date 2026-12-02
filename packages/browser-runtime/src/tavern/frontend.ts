/**
 * Sandbox document assembly for Tavern message frontends.
 *
 * The iframe has an opaque origin, so its scripts need the TavernHelper prelude
 * (storage shims, synchronous JSR getters, helper postMessage client) and a CSP
 * that allows only inline code plus the pinned CDN libraries. Assembly lives in
 * the worker: the prelude is source text, and bundling it into the shell would
 * cost far more than the RPC round-trip.
 */
import { buildIframeScript, helperLibraryTags } from '@dsh-soulmojito/jsr/client'
import type {
  FrontendDocumentBuildParams,
  FrontendDocumentInput,
  FrontendScriptInput,
} from '@dsc/contracts'
import { indexedDbIframeSource } from './frontend-idb.js'
import { buildTemplateEvaluatorScript } from '../template/evaluator.js'

/** Host channels; the iframe script tags its reports with the frame token. */
export const FRONTEND_HEIGHT_MESSAGE = 'soulmofrontend:height'
export const FRONTEND_MEASURE_MESSAGE = 'soulmofrontend:measure'
export const FRONTEND_VIEWPORT_MESSAGE = 'soulmofrontend:viewport'
export const FRONTEND_THEME_MESSAGE = 'soulmofrontend:theme'

const VIEWPORT_CSS_VAR = '--dt-viewport-height'
const BACKGROUND_CSS_VAR = '--dt-host-background'
const VIEWPORT_UNIT_PATTERN = /(?<![-\w])100(?:d|s|l)?vh(?![\w-])/gi
const VIEWPORT_VAR_REFERENCE = `var(${VIEWPORT_CSS_VAR}, 100vh)`

/**
 * Helper libraries are external and may be slow or unreachable; a classic
 * script in the head would block the iframe parser before `<body>` exists.
 * `defer` keeps the document paintable and still runs helpers before the
 * inline module scripts in document order.
 */
export const deferredHelperLibraryTags = (): string =>
  helperLibraryTags().replace(/<script src=/g, '<script defer src=')

/** Script types the browser executes as a classic script. */
const CLASSIC_SCRIPT_TYPES: Readonly<Record<string, true>> = {
  '': true,
  'text/javascript': true,
  'application/javascript': true,
  'text/ecmascript': true,
  'application/ecmascript': true,
}

const scriptTypeOf = (attributes: string): string => {
  const match = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attributes)
  const type = (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim().toLowerCase()
  // A charset parameter does not change the MIME type the browser executes.
  return type.split(';')[0]?.trim() ?? ''
}

interface DeferredScript {
  readonly code: string
  readonly module: boolean
}

interface DeferredCardScripts {
  readonly html: string
  readonly inline: readonly DeferredScript[]
}

/**
 * A card document usually runs inline classic scripts during parsing. Helper
 * libraries are deferred so a slow CDN cannot block `<body>`, which means a
 * card script in the body would run before jQuery (or any other helper) exists.
 * Pull those scripts out and replay them after the deferred helpers finish:
 * external scripts are marked `defer` and inline code is queued for execution
 * once the helpers settle and parsing ends, preserving source order among the
 * queued snippets.
 */
const deferCardScripts = (html: string): DeferredCardScripts => {
  const inline: DeferredScript[] = []
  const rewritten = html.replace(
    // Comments and inert containers keep their scripts verbatim; only scripts
    // the browser would execute take part in the deferral.
    /<!--[\s\S]*?-->|<template\b[\s\S]*?<\/template\s*>|<noscript\b[\s\S]*?<\/noscript\s*>|<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi,
    (whole, rawAttributes: string | undefined, body: string | undefined) => {
      if (whole.slice(0, 7).toLowerCase() !== '<script') {
        return whole
      }
      const attributes = rawAttributes ?? ''
      const type = scriptTypeOf(attributes)
      // An inline module is as deferred as a classic script, but it must be
      // replayed with its type so top-level await and static imports stay legal.
      if (type === 'module') {
        if (/\bsrc\s*=/i.test(attributes)) {
          return whole
        }
        inline.push({ code: body ?? '', module: true })
        return ''
      }
      if (CLASSIC_SCRIPT_TYPES[type] !== true) {
        return whole
      }
      // `nomodule` is the legacy-browser fallback; modern browsers ignore it.
      if (/\bnomodule\b/i.test(attributes)) {
        return whole
      }
      if (/\bsrc\s*=/i.test(attributes)) {
        return /\b(?:async|defer)\b/i.test(attributes)
          ? whole
          : `<script${attributes} defer>${body ?? ''}</script>`
      }
      inline.push({ code: body ?? '', module: false })
      return ''
    }
  )
  return { html: rewritten, inline }
}

const DEFERRED_SCRIPTS_ATTRIBUTE = 'data-dsh-deferred-scripts'

const serializeDeferredScripts = (codes: readonly DeferredScript[]): string =>
  JSON.stringify(codes)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')

export const deferredScriptQueueTag = (codes: readonly DeferredScript[]): string =>
  codes.length === 0
    ? ''
    : `<script type="application/json" ${DEFERRED_SCRIPTS_ATTRIBUTE}>${serializeDeferredScripts(codes)}</script>`

export const deferredScriptRunnerTag = (): string =>
  `<script>(function () {
  var source = document.querySelector('script[${DEFERRED_SCRIPTS_ATTRIBUTE}]');
  if (source === null) { return; }
  var codes;
  try { codes = JSON.parse(source.textContent || '[]'); }
  catch (error) { console.error('[TavernHelper] deferred card scripts are unreadable', error); return; }
  // Deferred helpers execute in document order before DOMContentLoaded. Wait
  // for the ones in head and the end of parsing, then replay inline classic and
  // module scripts together once the first helper snapshot has landed.
  var helpers = Array.prototype.slice.call(document.querySelectorAll('head script[src][defer]:not([async])'));
  var pending = helpers.length;
  var parsed = document.readyState !== 'loading';
  var snapshotSettled = false;
  var ran = false;
  var run = function () {
    if (ran || !parsed || pending > 0 || !snapshotSettled) { return; }
    ran = true;
    for (var index = 0; index < codes.length; index += 1) {
      var entry = codes[index];
      var script = document.createElement('script');
      if (entry && entry.module === true) script.type = 'module';
      script.textContent = entry && typeof entry.code === 'string' ? entry.code : '';
      document.body.appendChild(script);
    }
  };
  var settleSnapshot = function () { snapshotSettled = true; run(); };
  // The prelude applies its first snapshot asynchronously. A status bar that
  // initializes before it sees an empty chat id and never retries, so replay the
  // card's inline scripts only after the snapshot lands (or after a short
  // timeout for frames with no helper bridge at all).
  if (typeof window.__dshTavernSnapshotReady === 'function') {
    var snapshotTimer = setTimeout(settleSnapshot, 3000);
    try {
      Promise.resolve(window.__dshTavernSnapshotReady()).then(function () {
        clearTimeout(snapshotTimer);
        settleSnapshot();
      }, function () {
        clearTimeout(snapshotTimer);
        settleSnapshot();
      });
    } catch (_) {
      clearTimeout(snapshotTimer);
      settleSnapshot();
    }
  } else {
    settleSnapshot();
  }
  var settle = function () { pending -= 1; run(); };
  for (var index = 0; index < helpers.length; index += 1) {
    helpers[index].addEventListener('load', settle, { once: true });
    helpers[index].addEventListener('error', settle, { once: true });
  }
  if (pending === 0) { run(); }
  if (!parsed) {
    document.addEventListener('readystatechange', function () {
      if (document.readyState !== 'loading') { parsed = true; run(); }
    });
  }
})();</script>`

const RESOURCE_SOURCES = [
  // Every jsDelivr mirror serves the same content; cards commonly import from
  // testingcf/fastly (the China mirrors) instead of cdn.
  'https://*.jsdelivr.net',
  'https://unpkg.com',
  'https://esm.sh',
  'https://cdnjs.cloudflare.com',
  'https://cdn.tailwindcss.com',
].join(' ')

/** Google Fonts serves the stylesheet from googleapis and the files from gstatic. */
const FIXED_STYLE_SOURCES = `${RESOURCE_SOURCES} https://fonts.googleapis.com`

/** Card frontends commonly host portraits in their author's GitHub repository. */
const IMAGE_SOURCES = `${RESOURCE_SOURCES} https://raw.githubusercontent.com`

/**
 * The default policy pins scripts/styles/connections to the bundled CDNs (plus
 * Google Fonts) so a framed message cannot POST the chat it can read to an
 * arbitrary origin. Enabling external resources is an explicit trust decision
 * and opens every HTTPS origin while keeping nested frames, objects and the
 * base URL disabled.
 */
const contentSecurityPolicy = (externalResources: boolean): string =>
  [
    "default-src 'none'",
    externalResources
      ? "script-src 'unsafe-inline' 'unsafe-eval' https:"
      : `script-src 'unsafe-inline' 'unsafe-eval' ${RESOURCE_SOURCES}`,
    externalResources
      ? "style-src 'unsafe-inline' https:"
      : `style-src 'unsafe-inline' ${FIXED_STYLE_SOURCES}`,
    externalResources
      ? 'img-src data: blob: https:'
      : `img-src data: blob: ${IMAGE_SOURCES}`,
    externalResources
      ? 'font-src data: blob: https:'
      : `font-src data: blob: ${RESOURCE_SOURCES} https://fonts.gstatic.com`,
    externalResources
      ? 'media-src data: blob: https:'
      : `media-src data: blob: ${RESOURCE_SOURCES}`,
    'worker-src blob:',
    externalResources ? 'connect-src https: blob:' : `connect-src ${RESOURCE_SOURCES} blob:`,
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self' about: blob:",
  ].join('; ')

export const cspMeta = (externalResources: boolean): string =>
  `<meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy(externalResources)}">`

/** Reports a blocked resource to the shell so a blank frame can explain itself. */
export const frontendCspReporterTag = (token: string): string =>
  `<script>(function () {
  addEventListener('securitypolicyviolation', function (event) {
    try {
      parent.postMessage({
        type: 'soulmofrontend:csp',
        token: ${JSON.stringify(token)},
        directive: event.effectiveDirective,
        blocked: event.blockedURI
      }, '*');
    } catch (_) {}
  });
})();</script>`

/** Escape a storage seed so card-written `</script>` and line separators cannot close the prelude. */
export const serializeFrontendStorageSeed = (seed: Readonly<Record<string, string>>): string =>
  JSON.stringify(seed).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')

/**
 * localStorage + sessionStorage shim. Expects the surrounding runtime to provide
 * `initialStorage`, `call` and `showToast`; writes are debounced and persisted
 * through the `storage.set` helper op.
 */
export function localStorageIframeSource(): string {
  return `(function (initialStorage, call, showToast) {
  function createMemoryStorage(seed, persistent) {
    var data = {};
    if (seed && typeof seed === 'object') {
      Object.keys(seed).forEach(function (key) {
        if (typeof seed[key] === 'string') data[key] = seed[key];
      });
    }
    var persistTimer = null;
    var persistFailed = false;
    function persist() {
      persistTimer = null;
      if (persistent !== true) return;
      call('storage.set', { storage: Object.assign({}, data) }).catch(function (error) {
        if (persistFailed) return;
        persistFailed = true;
        console.error('[TavernHelper] localStorage persist failed', error);
        showToast('error', 'localStorage persist failed: ' + (error && error.message ? error.message : String(error)));
      });
    }
    function schedulePersist() {
      if (persistent !== true || persistTimer !== null) return;
      persistTimer = setTimeout(persist, 200);
    }
    addEventListener('pagehide', function () {
      if (persistTimer === null) return;
      clearTimeout(persistTimer);
      persist();
    });
    return {
      getItem: function (key) { return Object.prototype.hasOwnProperty.call(data, String(key)) ? data[String(key)] : null; },
      setItem: function (key, value) { data[String(key)] = String(value); schedulePersist(); },
      removeItem: function (key) { delete data[String(key)]; schedulePersist(); },
      clear: function () { data = {}; schedulePersist(); },
      key: function (index) { return Object.keys(data)[index] || null; },
      get length() { return Object.keys(data).length; }
    };
  }
  window.__dshTavernStorage = createMemoryStorage(initialStorage, true);
  window.__dshTavernSessionStorage = createMemoryStorage({}, false);
  try { Object.defineProperty(window, 'localStorage', { value: window.__dshTavernStorage, configurable: true }); } catch (_) {}
  try { Object.defineProperty(window, 'sessionStorage', { value: window.__dshTavernSessionStorage, configurable: true }); } catch (_) {}
})(initialStorage, call, showToast);
`
}

const rewriteViewportUnitsInCssText = (cssText: string): string => {
  // Skip comments and quoted strings; only rewrite plain CSS segments.
  const special = /\/\*|["']/g
  let out = ''
  let cursor = 0
  let match: RegExpExecArray | null
  while ((match = special.exec(cssText)) !== null) {
    out += cssText.slice(cursor, match.index).replace(VIEWPORT_UNIT_PATTERN, VIEWPORT_VAR_REFERENCE)
    const end =
      match[0] === '/*'
        ? cssText.indexOf('*/', match.index + 2)
        : cssText.indexOf(match[0], match.index + 1)
    cursor = end === -1 ? cssText.length : end + (match[0] === '/*' ? 2 : 1)
    out += cssText.slice(match.index, cursor)
    special.lastIndex = cursor
  }
  return out + cssText.slice(cursor).replace(VIEWPORT_UNIT_PATTERN, VIEWPORT_VAR_REFERENCE)
}

/**
 * A frame is sized from its content, so a CSS `100vh` inside it measures the
 * previous frame height and collapses. Rewrite `100vh` families to a variable
 * the host fills with its real viewport height. `<script>` bodies are shielded:
 * their strings are not CSS.
 */
const rewriteViewportUnits = (value: string): string => {
  const scripts: string[] = []
  const shielded = value.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, (whole) => {
    scripts.push(whole)
    return `\u0000dt-vh-script-${scripts.length - 1}\u0000`
  })
  const rewritten = shielded
    .replace(
      /(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)/gi,
      (whole, open: string, css: string, close: string) =>
        `${open}${rewriteViewportUnitsInCssText(css)}${close}`
    )
    .replace(
      /(\bstyle\s*=\s*)(["'])([^"']*)\2/gi,
      (whole, prefix: string, quote: string, css: string) =>
        `${prefix}${quote}${rewriteViewportUnitsInCssText(css)}${quote}`
    )
  return rewritten.replace(
    /\u0000dt-vh-script-(\d+)\u0000/g,
    (whole, index: string) => scripts[Number(index)] ?? ''
  )
}

const frontendViewportScript = (): string => `(function () {
  var root = document.documentElement;
  var apply = function (height) {
    if (typeof height !== 'number' || !isFinite(height) || height <= 0) return;
    try { root.style.setProperty(${JSON.stringify(VIEWPORT_CSS_VAR)}, height + 'px'); } catch (_) {}
  };
  apply(window.innerHeight);
  addEventListener('message', function (event) {
    var data = event.data;
    if (!data || data.type !== ${JSON.stringify(FRONTEND_VIEWPORT_MESSAGE)}) return;
    apply(data.height);
  });
  // The host resizes this iframe (auto-height, drag, fullscreen); keep 100dvh
  // pointing at the frame's own viewport, not the host window.
  addEventListener('resize', function () { apply(window.innerHeight); });
})();`

const frontendThemeScript = (): string => `(function () {
  var root = document.documentElement;
  var apply = function (color) {
    if (typeof color !== 'string' || color === '') return;
    try { root.style.setProperty(${JSON.stringify(BACKGROUND_CSS_VAR)}, color); } catch (_) {}
  };
  addEventListener('message', function (event) {
    var data = event.data;
    if (!data || data.type !== ${JSON.stringify(FRONTEND_THEME_MESSAGE)}) return;
    apply(data.background);
  });
})();`

/** Coalesced height reports; the host validates token and source before applying. */
const frontendHeightReporter = (token: string): string => `(function () {
  var token = ${JSON.stringify(token)};
  var last = -1;
  var measure = function (force) {
    // A frame below the viewport does not get requestAnimationFrame callbacks,
    // so measure synchronously; ResizeObserver already coalesces the calls.
    var root = document.documentElement;
    var body = document.body;
    var height = Math.max(root ? root.scrollHeight : 0, body ? body.scrollHeight : 0);
    if (height <= 0 || (!force && height === last)) return;
    last = height;
    try {
      parent.postMessage({ type: ${JSON.stringify(FRONTEND_HEIGHT_MESSAGE)}, token: token, height: height }, '*');
    } catch (_) {}
  };
  addEventListener('message', function (event) {
    var data = event.data;
    if (!data || data.type !== ${JSON.stringify(FRONTEND_MEASURE_MESSAGE)} || data.token !== token) return;
    measure(true);
  });
  var wire = function () {
    if (typeof ResizeObserver !== 'function') return;
    var observe = function () { measure(false); };
    var observer = new ResizeObserver(observe);
    if (document.documentElement) observer.observe(document.documentElement);
    if (document.body) observer.observe(document.body);
  };
  wire();
  addEventListener('DOMContentLoaded', wire);
  addEventListener('load', measure);
  addEventListener('resize', measure);
  setTimeout(measure, 0);
})();`

/** Chromium disables unload in cross-origin frames; map it to the supported pagehide. */
const frontendUnloadCompatScript = (): string => `(function () {
  if (typeof EventTarget !== 'function') return;
  var nativeAdd = EventTarget.prototype.addEventListener;
  var nativeRemove = EventTarget.prototype.removeEventListener;
  var translate = function (target, type) {
    return (target === window || target === document) && typeof type === 'string' && type.toLowerCase() === 'unload'
      ? 'pagehide'
      : type;
  };
  EventTarget.prototype.addEventListener = function (type, listener, options) {
    return nativeAdd.call(this, translate(this, type), listener, options);
  };
  EventTarget.prototype.removeEventListener = function (type, listener, options) {
    return nativeRemove.call(this, translate(this, type), listener, options);
  };
  try {
    var handler = null;
    Object.defineProperty(window, 'onunload', {
      configurable: true,
      get: function () { return handler; },
      set: function (value) {
        if (handler !== null) nativeRemove.call(window, 'pagehide', handler);
        handler = typeof value === 'function' ? value : null;
        if (handler !== null) nativeAdd.call(window, 'pagehide', handler);
      }
    });
  } catch (_) {}
})();`

/** Defense in depth for explicit external form targets; CSP also blocks them. */
const frontendFormCompatScript = (): string => `window.addEventListener('submit', function (event) {
  var form = event.target;
  if (!form || typeof form.getAttribute !== 'function') return;
  var action = (form.getAttribute('action') || '').trim();
  var submitter = event.submitter;
  if (submitter && typeof submitter.getAttribute === 'function') {
    var override = (submitter.getAttribute('formaction') || '').trim();
    if (override !== '') action = override;
  }
  if (action === '') return;
  var target;
  try { target = new URL(action, document.baseURI); } catch (_) { event.preventDefault(); return; }
  if (target.protocol === 'about:' || target.protocol === 'blob:') return;
  var base = null;
  try { base = new URL(document.baseURI).origin; } catch (_) {}
  if (base !== null && target.origin === base) return;
  event.preventDefault();
});`

const normalizeBackground = (value: string): string => {
  const color = value.trim()
  if (!/^[\w#().,%\s/+-]+$/.test(color)) {
    return ''
  }
  if (/^(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\([^)]*\)$/i.test(color)) {
    return color
  }
  if (/^#[0-9a-f]{3,8}$/i.test(color)) {
    return color
  }
  return /^[a-z]+$/i.test(color) ? color : ''
}

const CARD_SCRIPT_SCOPE_APIS = [
  'getScriptId',
  'getScriptName',
  'getScriptInfo',
  'replaceScriptInfo',
  'getIframeName',
  'getMessageId',
  'getButtonEvent',
  'eventOnButton',
  'getScriptButtons',
  'replaceScriptButtons',
  'updateScriptButtonsWith',
  'appendInexistentScriptButtons',
  'getVariables',
  'getAllVariables',
  'replaceVariables',
  'updateVariablesWith',
  'insertOrAssignVariables',
  'insertVariables',
  'deleteVariable',
] as const

const cardScriptDeclaresApi = (content: string, name: string): boolean =>
  new RegExp(`(^|[\\n;{}])\\s*(?:export\\s+)?(?:const|let|var|function|class)\\s+${name}\\b`).test(content)

const frontendCardScriptBindings = (script: FrontendScriptInput): string => {
  const id = JSON.stringify(script.id)
  const name = JSON.stringify(script.name)
  const info = JSON.stringify(script.info)
  const lines = [
    `const __dshTavernScope = window.__dshTavernScriptScope({ scriptId: ${id}, scriptName: ${name}, scriptInfo: ${info} });`,
  ]
  for (const api of CARD_SCRIPT_SCOPE_APIS) {
    if (cardScriptDeclaresApi(script.content, api)) {
      continue
    }
    lines.push(`const ${api} = __dshTavernScope.${api};`)
  }
  return lines.join('\n')
}

const frontendCardScriptBlocks = (scripts: readonly FrontendScriptInput[]): string =>
  scripts
    .map((script) => {
      const block = `${frontendCardScriptBindings(script)}\n${script.content}`
      return `<script type="module">${block.replace(/<\/script/gi, '<\\/script')}</script>`
    })
    .join('')

const CARD_SCRIPTS_FONT_AWESOME =
  '<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css">'

/** Inject the shared scripts before `</body>`; their modules share one document and event bus. */
const frontendWithCardScripts = (html: string, scripts: readonly FrontendScriptInput[]): string => {
  if (scripts.length === 0) {
    return html
  }
  const blocks = frontendCardScriptBlocks(scripts)
  const source = html.trim()
  const fontAwesome = /font-awesome/i.test(source) ? '' : CARD_SCRIPTS_FONT_AWESOME
  const withScripts = /<\/body\s*>/i.test(source)
    ? source.replace(/<\/body\s*>/i, () => `${blocks}</body>`)
    : `${source}${blocks}`
  if (fontAwesome === '') {
    return withScripts
  }
  return /<head(?:\s[^>]*)?>/i.test(withScripts)
    ? withScripts.replace(/<head(?:\s[^>]*)?>/i, (tag) => `${tag}${fontAwesome}`)
    : `${fontAwesome}${withScripts}`
}

const HEAD_BLOCK = /<head(?:\s[^>]*)?>([\s\S]*?)<\/head\s*>/i
const BODY_BLOCK = /<body(?:\s[^>]*)?>([\s\S]*?)<\/body\s*>/i
const BODY_CLOSE = /<\/body\s*>/i
const HTML_OPEN = /<html(?:\s[^>]*)?>/i
const HTML_CLOSE = /<\/html\s*>/i
const HEAD_OPEN = /<head(?:\s[^>]*)?>/i

const insertBeforeLast = (text: string, tag: RegExp, injected: string): string | null => {
  const matches = Array.from(text.matchAll(new RegExp(tag.source, `${tag.flags}g`)))
  const last = matches.at(-1)
  if (last?.index === undefined) {
    return null
  }
  return `${text.slice(0, last.index)}${injected}${text.slice(last.index)}`
}

/**
 * Fill the runtime into one document. Card source is rewritten before the
 * prelude is injected: `window.parent` reaches the same-origin facade and the
 * storage names hit the shims, so a sandboxed card keeps working unchanged.
 */
const buildDocument = (
  input: FrontendDocumentInput,
  token: string,
  messageId: number,
  storageSeed: Readonly<Record<string, string>>,
  hostBackground: string,
  externalResources: boolean,
  scripts: readonly FrontendScriptInput[]
): string => {
  const compatible = input.html
    .trim()
    .replace(/\bwindow\.(?:parent|top)\b/g, 'window.__dshTavernHost')
    .replace(/\b(?:window\.)?localStorage\b/g, 'window.__dshTavernStorage')
    .replace(/\b(?:window\.)?sessionStorage\b/g, 'window.__dshTavernSessionStorage')
  const deferredScripts = deferCardScripts(frontendWithCardScripts(compatible, scripts))
  const source = rewriteViewportUnits(deferredScripts.html)
  const background = normalizeBackground(hostBackground) || '#ffffff'
  const reset = `<style>:root{${BACKGROUND_CSS_VAR}:${background};}html{background:var(${BACKGROUND_CSS_VAR})}body{margin:0!important;padding:0;max-width:100%;background:transparent;}*,*::before,*::after{box-sizing:border-box;}</style>`
  const canvas = `<style>html{background:var(${BACKGROUND_CSS_VAR})!important;}</style>`
  const prelude = buildIframeScript(
    token,
    typeof messageId === 'number' && Number.isInteger(messageId) ? messageId : -1,
    serializeFrontendStorageSeed(storageSeed),
    { localStorage: localStorageIframeSource(), indexedDb: indexedDbIframeSource() },
    null
  )
  const queue = deferredScriptQueueTag(deferredScripts.inline)
  const runner = deferredScripts.inline.length === 0 ? '' : deferredScriptRunnerTag()
  const head = `${cspMeta(externalResources)}${frontendCspReporterTag(token)}<script>${frontendUnloadCompatScript()}</script><script>${frontendFormCompatScript()}</script>${reset}<script>${frontendViewportScript()}</script><script>${frontendThemeScript()}</script>${deferredHelperLibraryTags()}${queue}<script>${prelude}</script><script>${buildTemplateEvaluatorScript(token)}</script>`
  const reporter = `<script>${frontendHeightReporter(token)}</script>`
  const tail = `${canvas}${runner}${reporter}`
  if (HEAD_OPEN.test(source)) {
    const withHead = source.replace(HEAD_OPEN, (tag) => `${tag}${head}`)
    return (
      insertBeforeLast(withHead, BODY_CLOSE, tail) ??
      insertBeforeLast(withHead, HTML_CLOSE, tail) ??
      `${withHead}${tail}`
    )
  }
  if (HTML_OPEN.test(source)) {
    const withHead = source.replace(HTML_OPEN, (tag) => `${tag}<head>${head}</head>`)
    return (
      insertBeforeLast(withHead, BODY_CLOSE, tail) ??
      insertBeforeLast(withHead, HTML_CLOSE, tail) ??
      `${withHead}${tail}`
    )
  }
  const headContent = HEAD_BLOCK.exec(source)?.[1] ?? ''
  const bodyContent = BODY_BLOCK.exec(source)?.[1] ?? source.replace(HEAD_BLOCK, '')
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${head}${headContent}</head><body>${bodyContent}${tail}</body></html>`
}

/** Assemble every detected document; the script host receives the shared script blocks. */
export const buildFrontendDocuments = (params: FrontendDocumentBuildParams): readonly string[] =>
  params.documents.map((document, index) =>
    buildDocument(
      document,
      params.token,
      params.messageId,
      params.storageSeed,
      params.hostBackground,
      params.externalResources,
      index === params.scriptHostIndex ? params.scripts : []
    )
  )
