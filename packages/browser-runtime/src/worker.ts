// First on purpose: it captures the worker's own `fetch` before any imported content can run.
import './trustedFetch.js'
import { isRecord } from '@dsc/contracts'
import type {
  MainToWorker,
  StorageProbeResult,
  TavernSandboxRenderResult,
  WorkerToMain,
} from '@dsc/contracts'
import { startAgentRun } from './agent/runner.js'
import type { AgentRunHandle, AgentSession } from './agent/runner.js'
import { createAtomicWriter } from './fs/atomic.js'
import { createOpfsFs, createOpfsRoot } from './fs/opfs.js'
import type { LockManagerLike, TavernFs } from './fs/types.js'
import { parseMainToWorker } from './protocol/validate.js'
import { runStorageProbe } from './storage/probe.js'
import { createConsoleLogger, createBrowserPluginContext } from './tavern/host-context.js'
import { handleTavernRpc } from './tavern/rpc.js'
import type { TavernContext } from './tavern/store.js'
import { ensureTavernDirs } from './tavern/store.js'
import { setTemplateSandboxTransport } from './template/runtime.js'
import type { TemplateSandboxOutput, TemplateSandboxPayload } from './template/runtime.js'

const workerScope = self as unknown as DedicatedWorkerGlobalScope
const activeRuns = new Map<string, AgentRunHandle>()
const agentSessions = new Map<string, AgentSession>()
const tavernLogger = createConsoleLogger('tavern')

const post = (message: WorkerToMain): void => {
  workerScope.postMessage(message)
}

const SANDBOX_TIMEOUT_MS = 30_000
const pendingSandbox = new Map<
  string,
  { readonly resolve: (result: TavernSandboxRenderResult) => void; readonly reject: (error: Error) => void; readonly timer: ReturnType<typeof setTimeout> }
>()

/**
 * Sends one compiled template body to the page's opaque-origin iframe. The
 * runtime worker keeps provider settings and API keys; only template input,
 * chat variables, world entries and preset prompts cross this boundary.
 */
const requestSandboxRender = (payload: TemplateSandboxPayload): Promise<TemplateSandboxOutput> => {
  const id = `sandbox-${crypto.randomUUID()}`
  const { promise, resolve, reject } = Promise.withResolvers<TemplateSandboxOutput>()
  const timer = setTimeout(() => {
    if (pendingSandbox.delete(id)) {
      reject(new Error('The template sandbox did not answer within 30 seconds'))
    }
  }, SANDBOX_TIMEOUT_MS)
  pendingSandbox.set(id, {
    resolve: (result) => {
      if (result.ok) {
        resolve({ text: result.text, writes: result.writes })
      } else {
        reject(new Error(result.error === '' ? 'The template sandbox failed' : result.error))
      }
    },
    reject,
    timer,
  })
  post({ type: 'tavern.sandbox', protocol: 1, id, ...payload })
  return promise
}

const settleSandbox = (result: TavernSandboxRenderResult): void => {
  const pending = pendingSandbox.get(result.id)
  if (pending === undefined) {
    return
  }
  pendingSandbox.delete(result.id)
  clearTimeout(pending.timer)
  pending.resolve(result)
}

setTemplateSandboxTransport(requestSandboxRender)

const getLockManager = (): LockManagerLike => {
  const locks = navigator.locks
  if (locks === undefined) {
    throw new Error('Web Locks is unavailable; concurrent OPFS writes cannot be serialized')
  }
  return locks as unknown as LockManagerLike
}

let storePromise: Promise<TavernFs> | null = null
const pendingAborts = new Set<string>()

const initializeStore = async (): Promise<TavernFs> => {
  const fs = createOpfsFs(await createOpfsRoot('dsc'))
  const writer = createAtomicWriter({
    fs,
    lockManager: getLockManager(),
    tabId: `startup.${crypto.randomUUID()}`,
  })
  const report = await writer.recover('')
  if (report.corrupt.length > 0) {
    throw new Error(`OPFS recovery found corrupt targets: ${report.corrupt.join(', ')}`)
  }
  return fs
}

const getStore = (): Promise<TavernFs> => {
  if (storePromise === null) {
    storePromise = initializeStore().catch((error: unknown) => {
      storePromise = null
      throw error
    })
  }
  return storePromise
}

let tavernContextPromise: Promise<TavernContext> | null = null
const initializeTavernContext = async (): Promise<TavernContext> => {
  const fs = await getStore()
  const context: TavernContext = {
    fs,
    writer: createAtomicWriter({
      fs,
      lockManager: getLockManager(),
      tabId: `tavern.${crypto.randomUUID()}`,
    }),
    root: 'dsc',
  }
  await ensureTavernDirs(context)
  return context
}
const getTavernContext = (): Promise<TavernContext> => {
  if (tavernContextPromise === null) {
    tavernContextPromise = initializeTavernContext().catch((error: unknown) => {
      tavernContextPromise = null
      throw error
    })
  }
  return tavernContextPromise
}

const handleRun = async (message: Extract<MainToWorker, { type: 'agent.run' }>): Promise<void> => {
  const fs = await getStore()
  const writer = createAtomicWriter({
    fs,
    lockManager: getLockManager(),
    tabId: `${message.runId}.${crypto.randomUUID()}`,
  })
  const sessionKey =
    message.tavernSession === undefined
      ? null
      : `${message.tavernSession.character}\u0000${message.tavernSession.chatId}\u0000${
          message.provider.kind === 'openai-compatible'
            ? `${message.provider.baseUrl}\u0000${message.provider.model}`
            : `faux:${message.provider.scenario}`
        }`
  const session = sessionKey === null ? undefined : agentSessions.get(sessionKey)
  const handle = startAgentRun({
    runId: message.runId,
    prompt: message.prompt,
    provider: message.provider,
    canonicalContext: message.canonicalContext,
    fs,
    writer,
    basePath: 'probe',
    emit: post,
    ...(session === undefined ? {} : { session }),
    ...(sessionKey === null
      ? {}
      : { onSession: (next: AgentSession) => agentSessions.set(sessionKey, next) }),
    ...(message.tavernSession === undefined
      ? {}
      : {
          tavernTools: createBrowserPluginContext(
            await getTavernContext(),
            tavernLogger
          ).tools(message.tavernSession.character, message.tavernSession.chatId),
        }),
  })
  activeRuns.set(message.runId, handle)
  if (pendingAborts.delete(message.runId)) {
    handle.abort()
  }
  void handle.done.finally(() => {
    activeRuns.delete(message.runId)
  })
}

const handleProbe = async (message: Extract<MainToWorker, { type: 'storage.probe' }>): Promise<void> => {
  try {
    const fs = await getStore()
    const writer = createAtomicWriter({
      fs,
      lockManager: getLockManager(),
      tabId: `probe.${crypto.randomUUID()}`,
    })
    const checks = await runStorageProbe(fs, writer)
    const result: StorageProbeResult = {
      type: 'storage.result',
      protocol: 1,
      probeId: message.probeId,
      checks,
      error: null,
    }
    post(result)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    post({
      type: 'storage.result',
      protocol: 1,
      probeId: message.probeId,
      checks: [],
      error: detail,
    })
  }
}

const handle = async (message: MainToWorker): Promise<void> => {
  if (message.type === 'tavern.sandbox.result') {
    settleSandbox(message)
    return
  }
  if (message.type === 'agent.abort') {
    const runHandle = activeRuns.get(message.runId)
    if (runHandle === undefined) {
      pendingAborts.add(message.runId)
      return
    }
    runHandle.abort()
    return
  }
  if (message.type === 'storage.probe') {
    await handleProbe(message)
    return
  }
  if (message.type === 'tavern.rpc') {
    await handleTavernRpc(message, { getContext: getTavernContext, post, logger: tavernLogger })
    return
  }
  try {
    await handleRun(message)
  } catch (error) {
    pendingAborts.delete(message.runId)
    throw error
  }
}

workerScope.addEventListener('message', (event: MessageEvent<unknown>) => {
  let message: MainToWorker
  try {
    message = parseMainToWorker(event.data)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    if (isRecord(event.data) && typeof event.data.runId === 'string') {
      post({ type: 'agent.failed', protocol: 1, runId: event.data.runId, message: detail })
      return
    }
    throw error
  }
  if (message.type === 'tavern.sandbox.result') {
    settleSandbox(message)
    return
  }
  void handle(message).catch((error: unknown) => {
    const detail = error instanceof Error ? error.message : String(error)
    if (message.type === 'agent.run') {
      post({ type: 'agent.failed', protocol: 1, runId: message.runId, message: detail })
      return
    }
    if (message.type === 'storage.probe') {
      post({
        type: 'storage.result',
        protocol: 1,
        probeId: message.probeId,
        checks: [],
        error: detail,
      })
      return
    }
    throw error
  })
})