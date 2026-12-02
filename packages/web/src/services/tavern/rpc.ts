import {
  PROTOCOL_VERSION,
  type TavernBootstrap,
  type TavernChatEvent,
  type TavernMethod,
  type TavernParams,
  type TavernResult,
  type TavernRpcRequest,
  type TavernRpcResult,
  type TavernSandboxRenderRequest,
  type TavernSandboxRenderResult,
  type TavernScriptEvent,
  type WorkerToMain,
} from '@dsc/contracts'

/** An RPC the worker answered with an error; `message` is the worker's own explanation. */
export class TavernRpcError extends Error {
  readonly method: TavernMethod

  constructor(method: TavernMethod, detail: string) {
    super(detail)
    this.name = 'TavernRpcError'
    this.method = method
  }
}

interface PendingRequest {
  readonly method: TavernMethod
  readonly resolve: (value: unknown) => void
  readonly reject: (reason: Error) => void
}

type ChatEventListener = (event: TavernChatEvent) => void

let workerInstance: Worker | null = null
let requestCounter = 0
const pending = new Map<string, PendingRequest>()
const chatListeners = new Set<ChatEventListener>()
type ScriptEventListener = (event: TavernScriptEvent) => void
const scriptListeners = new Set<ScriptEventListener>()

const failPending = (detail: string): void => {
  for (const [id, entry] of pending) {
    pending.delete(id)
    entry.reject(new TavernRpcError(entry.method, detail))
  }
}

const settle = (message: WorkerToMain): void => {
  if (message.type !== 'tavern.rpc.result') {
    return
  }
  const entry = pending.get(message.id)
  if (entry === undefined) {
    return
  }
  pending.delete(message.id)
  if (message.ok) {
    entry.resolve(message.value)
    return
  }
  entry.reject(new TavernRpcError(entry.method, message.error))
}

const dispatchChatEvent = (message: WorkerToMain): void => {
  if (
    message.type === 'tavern.chat.user' ||
    message.type === 'tavern.chat.delta' ||
    message.type === 'tavern.chat.tool' ||
    message.type === 'tavern.chat.finished' ||
    message.type === 'tavern.chat.aborted' ||
    message.type === 'tavern.chat.failed'
  ) {
    for (const listener of [...chatListeners]) {
      listener(message)
    }
  }
}

const dispatchScriptEvent = (message: WorkerToMain): void => {
  if (message.type === 'tavern.script.event') {
    for (const listener of [...scriptListeners]) {
      listener(message)
    }
  }
}

const sandboxFailure = (request: TavernSandboxRenderRequest, cause: unknown): TavernSandboxRenderResult => ({
  type: 'tavern.sandbox.result',
  protocol: PROTOCOL_VERSION,
  id: request.id,
  ok: false,
  text: '',
  writes: [],
  error: cause instanceof Error ? cause.message : String(cause),
})

/** Loads the sandbox only when a render arrives; it is not part of the first paint. */
const renderSandboxed = async (
  request: TavernSandboxRenderRequest
): Promise<TavernSandboxRenderResult> => {
  const { renderInTemplateSandbox } = await import('../templateSandbox.js')
  return renderInTemplateSandbox(request)
}

/** The worker asks the page to run one EJS body; only the sandbox iframe sees it. */
const dispatchSandbox = (message: WorkerToMain): void => {
  if (message.type !== 'tavern.sandbox') {
    return
  }
  void renderSandboxed(message).then(
    (result) => {
      getWorker().postMessage(result)
    },
    (cause: unknown) => {
      getWorker().postMessage(sandboxFailure(message, cause))
    }
  )
}

const handleMessage = (event: MessageEvent<WorkerToMain>): void => {
  settle(event.data)
  dispatchChatEvent(event.data)
  dispatchScriptEvent(event.data)
  dispatchSandbox(event.data)
}

/** Lazily creates the single runtime worker; the page never talks to it directly. */
const getWorker = (): Worker => {
  if (workerInstance === null) {
    const worker = new Worker(new URL('./tavernWorker.ts', import.meta.url), { type: 'module' })
    worker.addEventListener('message', handleMessage)
    // An uncaught error inside the worker never produces an RPC result; fail the
    // waiting calls instead of leaving them pending forever.
    worker.addEventListener('error', (event) => {
      failPending(`The runtime worker stopped: ${event.message}`)
    })
    worker.addEventListener('messageerror', () => {
      failPending('The runtime worker sent a message the page could not read')
    })
    workerInstance = worker
  }
  return workerInstance
}

/**
 * Sends one typed request and resolves with the RPC value. The worker's `value`
 * is untyped on the wire; the cast is the single place that asserts the
 * `TavernMethodMap` result type.
 */
const call = <M extends TavernMethod>(
  method: M,
  params: TavernParams<M>
): Promise<TavernResult<M>> => {
  requestCounter += 1
  const id = `rpc-${String(requestCounter)}`
  const { promise, resolve, reject } = Promise.withResolvers<TavernResult<M>>()
  pending.set(id, {
    method,
    resolve: (value) => {
      resolve(value as TavernResult<M>)
    },
    reject,
  })
  let worker: Worker
  try {
    worker = getWorker()
  } catch (cause) {
    pending.delete(id)
    reject(cause instanceof Error ? cause : new Error(String(cause)))
    return promise
  }
  const message: TavernRpcRequest = {
    type: 'tavern.rpc',
    protocol: PROTOCOL_VERSION,
    id,
    method,
    params,
  }
  try {
    worker.postMessage(message)
  } catch (cause) {
    pending.delete(id)
    reject(cause instanceof Error ? cause : new Error(String(cause)))
  }
  return promise
}

/** Subscribes to streamed chat events; returns an unsubscribe function. */
const subscribeChatEvents = (listener: ChatEventListener): (() => void) => {
  chatListeners.add(listener)
  return () => {
    chatListeners.delete(listener)
  }
}

/** Subscribes to card-script generation progress; returns an unsubscribe function. */
const subscribeScriptEvents = (listener: ScriptEventListener): (() => void) => {
  scriptListeners.add(listener)
  return () => {
    scriptListeners.delete(listener)
  }
}

/** Typed client of the browser runtime. `call` is the only entry for Tavern methods. */
export const tavernRpc = {
  call,
  bootstrap: (): Promise<TavernBootstrap> => call('bootstrap', null),
  subscribeChatEvents,
  subscribeScriptEvents,
}

/** True when the error came back from a Tavern RPC rather than from the page itself. */
export const isTavernRpcError = (error: unknown): error is TavernRpcError => error instanceof TavernRpcError

export type { TavernRpcResult }
