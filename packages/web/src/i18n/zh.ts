import { chatZh } from './zh/chat.js'
import { commonZh } from './zh/common.js'
import { libraryZh } from './zh/library.js'
import { panelZh } from './zh/panel.js'
import { settingsZh } from './zh/settings.js'
import { shellZh } from './zh/shell.js'

/** Chinese strings, composed per surface. A key may exist in exactly one domain file. */
export const zh = {
  ...commonZh,
  ...shellZh,
  ...chatZh,
  ...libraryZh,
  ...panelZh,
  ...settingsZh,
} as const
