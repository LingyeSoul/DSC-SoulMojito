/**
 * Backup handlers: the whole data root as one ZIP, for migration and recovery.
 */

import type { TavernParams } from '@dsc/contracts'
import type { Decoder } from '../../protocol/decode.js'
import { boolean, bytes, decode, object } from '../../protocol/decode.js'
import { exportTavernBackup, importTavernBackup } from '../backup.js'
import type { TavernHandlerTable } from './context.js'

const importSchema: Decoder<TavernParams<'backup.import'>> = object({
  bytes,
  replace: boolean,
})

export const backupHandlers: TavernHandlerTable = {
  'backup.export': async (ctx) => exportTavernBackup(ctx),
  'backup.import': async (ctx, params) => {
    const { bytes: archive, replace } = decode(params, importSchema, 'backup.import.params')
    return importTavernBackup(ctx, archive, replace)
  },
}
