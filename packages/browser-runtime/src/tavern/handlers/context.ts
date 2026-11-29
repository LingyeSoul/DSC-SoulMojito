/**
 * Shared shape of every Tavern RPC handler plus the worker bridges a handler may
 * use. Domain modules under this folder each export one `TavernHandlerTable`;
 * `tavern/rpc.ts` composes them and requires every contract method to be present.
 */

import type { TavernMethod, WorkerToMain } from '@dsc/contracts'
import type { HostLogger } from '../host-context.js'
import type { TavernContext } from '../store.js'

export interface TavernRpcDeps {
  readonly getContext: () => Promise<TavernContext>
  readonly post: (message: WorkerToMain) => void
  readonly logger: HostLogger
}

/** One RPC method: the opened store context, the raw params, and the worker bridges. */
export type TavernHandler = (
  ctx: TavernContext,
  params: unknown,
  deps: TavernRpcDeps
) => Promise<unknown>

export type TavernHandlerTable = Readonly<Partial<Record<TavernMethod, TavernHandler>>>

/** Placeholder for a method whose implementation lands in a later step; it fails loudly. */
export const notImplemented = (method: TavernMethod): TavernHandler => async () => {
  throw new Error(`Tavern method "${method}" is not implemented`)
}

export interface StorageInfo {
  readonly usage: number | null
  readonly quota: number | null
  readonly persisted: boolean
}

export const readStorageInfo = async (): Promise<StorageInfo> => {
  if (typeof navigator === 'undefined' || navigator.storage === undefined) {
    return { usage: null, quota: null, persisted: false }
  }
  const estimate = await navigator.storage.estimate()
  const persisted = await navigator.storage.persisted()
  return {
    usage: estimate.usage ?? null,
    quota: estimate.quota ?? null,
    persisted,
  }
}

export const requestPersistentStorage = async (): Promise<{ readonly persisted: boolean }> => {
  if (typeof navigator === 'undefined' || navigator.storage === undefined) {
    throw new Error('This browser does not expose storage persistence')
  }
  const already = await navigator.storage.persisted()
  return { persisted: already ? true : await navigator.storage.persist() }
}
