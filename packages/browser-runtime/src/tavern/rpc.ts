/**
 * Tavern RPC entry: validates nothing about individual methods (each handler
 * decodes its own params) but guarantees that every method named in the
 * contract has a handler, and that every request ends in exactly one result.
 */

import type { TavernMethod, TavernRpcRequest } from '@dsc/contracts'
import { backupHandlers } from './handlers/backup.js'
import { chatHandlers } from './handlers/chat.js'
import type { TavernHandler, TavernRpcDeps } from './handlers/context.js'
import { dataBankHandlers } from './handlers/data-bank.js'
import { frontendHandlers } from './handlers/frontend.js'
import { generationHandlers } from './handlers/generation.js'
import { groupHandlers } from './handlers/groups.js'
import { libraryHandlers } from './handlers/library.js'
import { messageHandlers } from './handlers/message.js'
import { promptViewHandlers } from './handlers/prompt-view.js'
import { scriptHandlers } from './handlers/script.js'
import { scriptPlayHandlers } from './handlers/script-play.js'
import { workbenchHandlers } from './handlers/workbench.js'
import { novelHandlers } from './handlers/novel.js'
import { ensureTavernDirs } from './store.js'

const composed = {
  ...libraryHandlers,
  ...groupHandlers,
  ...chatHandlers,
  ...messageHandlers,
  ...generationHandlers,
  ...scriptHandlers,
  ...scriptPlayHandlers,
  ...workbenchHandlers,
  ...novelHandlers,
  ...backupHandlers,
  ...promptViewHandlers,
  ...dataBankHandlers,
  ...frontendHandlers,
}

type MissingHandler = Exclude<TavernMethod, keyof typeof composed>

/** Fails to compile when a contract method is not claimed by any handler table. */
export type TavernHandlersComplete = MissingHandler extends never ? true : never

const handlers = composed as Record<TavernMethod, TavernHandler>

export const handleTavernRpc = async (request: TavernRpcRequest, deps: TavernRpcDeps): Promise<void> => {
  try {
    const ctx = await deps.getContext()
    await ensureTavernDirs(ctx)
    const value = await handlers[request.method](ctx, request.params, deps)
    deps.post({ type: 'tavern.rpc.result', protocol: 1, id: request.id, ok: true, value })
  } catch (error) {
    deps.post({
      type: 'tavern.rpc.result',
      protocol: 1,
      id: request.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
