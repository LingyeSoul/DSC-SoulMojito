import { chatEn } from './en/chat.js'
import { commonEn } from './en/common.js'
import { libraryEn } from './en/library.js'
import { panelEn } from './en/panel.js'
import { settingsEn } from './en/settings.js'
import { shellEn } from './en/shell.js'

/** English strings, composed per surface. `index.ts` checks every Chinese key has a translation. */
export const en = {
  ...commonEn,
  ...shellEn,
  ...chatEn,
  ...libraryEn,
  ...panelEn,
  ...settingsEn,
}
