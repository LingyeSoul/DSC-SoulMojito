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
  /** Whether this browser exposes `navigator.storage.persist`. */
  readonly persistable: boolean
}

export const readStorageInfo = async (): Promise<StorageInfo> => {
  const storage = typeof navigator === 'undefined' ? undefined : navigator.storage
  const estimate =
    storage !== undefined && typeof storage.estimate === 'function'
      ? await storage.estimate()
      : null
  const persisted =
    storage !== undefined && typeof storage.persisted === 'function'
      ? await storage.persisted()
      : false
  return {
    usage: estimate?.usage ?? null,
    quota: estimate?.quota ?? null,
    persisted,
    persistable: storage !== undefined && typeof storage.persist === 'function',
  }
}

export const requestPersistentStorage = async (): Promise<{ readonly persisted: boolean }> => {
  const storage = typeof navigator === 'undefined' ? undefined : navigator.storage
  if (storage === undefined || typeof storage.persist !== 'function') {
    throw new Error('This browser does not support requesting persistent storage')
  }
  const already = typeof storage.persisted === 'function' ? await storage.persisted() : false
  return { persisted: already ? true : await storage.persist() }
}
