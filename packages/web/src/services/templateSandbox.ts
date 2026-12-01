/**
 * Fallback template sandbox for renders that have no card iframe: preset
 * previews and worker-side template.render calls. Untrusted EJS runs inside an
 * opaque-origin iframe (`sandbox="allow-scripts"`, no `allow-same-origin`) that
 * spawns a Blob worker, with no storage, cookies or network (`connect-src
 * 'none'`). Card scripts instead evaluate EJS in their own card iframe through
 * the injected evaluator, so the card HTML and all its scripts share one frame.
 *
 * Only whitelisted fields are forwarded: template input, chat variables, world
 * entries and preset prompts. Provider endpoints and keys are structurally absent.
 */

import { PROTOCOL_VERSION, isRecord } from '@dsc/contracts'
import { templateEvaluatorSource } from '@dsc/browser-runtime/template/evaluator'
import type {
  TavernSandboxRenderRequest,
  TavernSandboxRenderResult,
  TavernSandboxWrite,
} from '@dsc/contracts'

const CHANNEL = 'soulmojito:template-sandbox'
const TIMEOUT_MS = 30_000
const FRAME_STYLE =
  'position:fixed;left:-10000px;top:0;width:1px;height:1px;border:0;visibility:hidden'

interface PendingRender {
  readonly resolve: (result: TavernSandboxRenderResult) => void
  readonly reject: (error: Error) => void
  readonly timer: ReturnType<typeof setTimeout>
}

const workerSourceOf = (token: string): string => `
'use strict';
var CHANNEL = ${JSON.stringify(CHANNEL)};
var TOKEN = ${JSON.stringify(token)};
var evaluate = ${templateEvaluatorSource};
self.onmessage = function (event) {
  var data = event.data;
  if (!data || data.channel !== CHANNEL || data.token !== TOKEN || typeof data.id !== 'string') return;
  evaluate(data, function (result) {
    self.postMessage({
      channel: CHANNEL,
      token: TOKEN,
      id: data.id,
      ok: result.ok,
      text: result.text,
      writes: result.writes,
      error: result.error,
    });
  });
};
`

const iframeSourceOf = (token: string): string => `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; connect-src 'none'; img-src 'none'; style-src 'none'; base-uri 'none'; form-action 'none'">
</head><body><script>
(function () {
  'use strict';
  var CHANNEL = ${JSON.stringify(CHANNEL)};
  var TOKEN = ${JSON.stringify(token)};
  var WORKER_SOURCE = ${JSON.stringify(workerSourceOf(token))};
  var worker = new Worker(URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' })));
  worker.onmessage = function (event) {
    var data = event.data;
    if (!data || data.channel !== CHANNEL || data.token !== TOKEN) return;
    window.parent.postMessage(data, '*');
  };
  worker.onerror = function (event) {
    var detail = event && event.message ? String(event.message) : 'The template sandbox worker failed';
    window.parent.postMessage({
      channel: CHANNEL,
      token: TOKEN,
      id: '',
      ok: false,
      text: '',
      writes: [],
      error: detail,
    }, '*');
  };
  window.addEventListener('message', function (event) {
    if (event.source !== window.parent) return;
    var data = event.data;
    if (!data || data.channel !== CHANNEL || data.token !== TOKEN || typeof data.id !== 'string') return;
    worker.postMessage(data);
  });
})();
</script></body></html>`

let frame: HTMLIFrameElement | null = null
let frameToken = ''
let frameReady: Promise<HTMLIFrameElement> | null = null
const pending = new Map<string, PendingRender>()

const resetFrame = (error: Error): void => {
  for (const entry of pending.values()) {
    clearTimeout(entry.timer)
    entry.reject(error)
  }
  pending.clear()
  frame?.remove()
  frame = null
  frameReady = null
  frameToken = ''
}

const parseWrites = (value: unknown): readonly TavernSandboxWrite[] => {
  if (!Array.isArray(value)) {
    throw new Error('template sandbox replied without a writes array')
  }
  return value.map((entry, index) => {
    if (!isRecord(entry)) {
      throw new Error(`template sandbox writes[${String(index)}] is not an object`)
    }
    const scope = entry['scope']
    const name = entry['name']
    if ((scope !== 'chat' && scope !== 'global') || typeof name !== 'string') {
      throw new Error(`template sandbox writes[${String(index)}] is malformed`)
    }
    return { scope, name, value: entry['value'] }
  })
}

const onMessage = (event: MessageEvent<unknown>): void => {
  if (frame === null || event.source !== frame.contentWindow) {
    return
  }
  const data = event.data
  if (
    !isRecord(data) ||
    data['channel'] !== CHANNEL ||
    data['token'] !== frameToken ||
    typeof data['id'] !== 'string'
  ) {
    return
  }
  const entry = pending.get(data['id'])
  if (entry === undefined) {
    if (data['id'] === '') {
      resetFrame(
        new Error(
          typeof data['error'] === 'string' && data['error'] !== ''
            ? data['error']
            : 'The template sandbox worker failed'
        )
      )
    }
    return
  }
  pending.delete(data['id'])
  clearTimeout(entry.timer)
  try {
    entry.resolve({
      type: 'tavern.sandbox.result',
      protocol: PROTOCOL_VERSION,
      id: data['id'],
      ok: data['ok'] === true,
      text: typeof data['text'] === 'string' ? data['text'] : '',
      writes: parseWrites(data['writes']),
      error: typeof data['error'] === 'string' ? data['error'] : '',
    })
  } catch (error) {
    entry.reject(error instanceof Error ? error : new Error(String(error)))
  }
}

const createFrame = (): Promise<HTMLIFrameElement> => {
  if (typeof document === 'undefined') {
    return Promise.reject(new Error('The template sandbox needs a browser document'))
  }
  const existing = frame
  if (existing !== null && frameReady !== null) {
    return frameReady
  }
  frameToken = crypto.randomUUID()
  const iframe = document.createElement('iframe')
  iframe.setAttribute('sandbox', 'allow-scripts')
  iframe.setAttribute('aria-hidden', 'true')
  iframe.tabIndex = -1
  iframe.title = 'Template sandbox'
  iframe.referrerPolicy = 'no-referrer'
  iframe.style.cssText = FRAME_STYLE
  iframe.srcdoc = iframeSourceOf(frameToken)
  frame = iframe
  const { promise, resolve, reject } = Promise.withResolvers<HTMLIFrameElement>()
  const timer = setTimeout(() => {
    const error = new Error('The template sandbox did not start in time')
    resetFrame(error)
    reject(error)
  }, TIMEOUT_MS)
  iframe.addEventListener(
    'load',
    () => {
      clearTimeout(timer)
      resolve(iframe)
    },
    { once: true }
  )
  iframe.addEventListener(
    'error',
    () => {
      clearTimeout(timer)
      const error = new Error('The template sandbox iframe failed to load')
      resetFrame(error)
      reject(error)
    },
    { once: true }
  )
  document.body.append(iframe)
  frameReady = promise
  return frameReady
}

/**
 * Renders one compiled EJS body in the sandbox. The posted envelope is built
 * field by field so stray caller properties (a provider endpoint, an API key)
 * can never ride along.
 */
export const renderInTemplateSandbox = async (
  request: TavernSandboxRenderRequest
): Promise<TavernSandboxRenderResult> => {
  const iframe = await createFrame()
  const target = iframe.contentWindow
  if (target === null) {
    resetFrame(new Error('The template sandbox has no content window'))
    throw new Error('The template sandbox has no content window')
  }
  const { promise, resolve, reject } = Promise.withResolvers<TavernSandboxRenderResult>()
  const timer = setTimeout(() => {
    resetFrame(new Error('The template sandbox did not answer within 30 seconds'))
  }, TIMEOUT_MS)
  pending.set(request.id, { resolve, reject, timer })
  try {
    target.postMessage(
      {
        channel: CHANNEL,
        token: frameToken,
        id: request.id,
        body: request.body,
        where: request.where,
        values: request.values,
        variables: request.variables,
        globalVariables: request.globalVariables,
        worlds: request.worlds,
        presets: request.presets,
        character: request.character,
        characterName: request.characterName,
        allowWrites: request.allowWrites,
      },
      '*'
    )
  } catch (error) {
    clearTimeout(timer)
    pending.delete(request.id)
    reject(error instanceof Error ? error : new Error(String(error)))
  }
  return promise
}

if (typeof window !== 'undefined') {
  window.addEventListener('message', onMessage)
}
