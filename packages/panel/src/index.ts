/**
 * Browser host shim for the DSH SoulMojito panel (P4-1 / P4-2).
 *
 * The panel bundle is authored against the DSH web shell: it registers itself
 * through `window.__ModuleLoader__`, requires `react` / `react-dom` /
 * `react-dom/client`, mounts through named slots, and styles itself with the
 * `--dsw-*` palette. This package supplies the browser replacements for each
 * of those host contracts so the same bundle can run inside the chat-demo
 * shell without a DSH runtime.
 */
export {
  DuplicateModuleError,
  ModuleCycleError,
  ModuleLoader,
  ModuleNotFoundError,
  UI_PRIMITIVES_SPECIFIER,
  createBuiltinModules,
  createModuleLoader,
} from './loader.js'
export type {
  CreateModuleLoaderOptions,
  ModuleFactory,
  ModuleLoaderFacade,
  ModuleRegistration,
  PanelLoad,
  PanelModuleLoader,
  PanelRequire,
} from './loader.js'

export {
  DuplicateSlotError,
  HOST_SLOTS,
  UnknownSlotError,
  createSlotRegistry,
  getSlot,
  listSlots,
  registerSlot,
  replaceSlot,
  slotRegistry,
} from './slots.js'
export type {
  HostSlotName,
  SlotComponent,
  SlotEntry,
  SlotOptions,
  SlotProps,
  SlotRegistry,
} from './slots.js'

export { createLocaleService } from './locale.js'
export type {
  PanelLanguage,
  PanelLocaleDictionaries,
  PanelLocaleHost,
  PanelLocaleService,
} from './locale.js'

export { Button, Input, MarkdownText, Modal, Pill, Tooltip } from './primitives.js'
export type {
  ButtonProps,
  ButtonSize,
  ButtonVariant,
  InputProps,
  MarkdownTextProps,
  ModalProps,
  PillProps,
  TooltipProps,
  TooltipSide,
} from './primitives.js'

export { DSH_PANEL_VARIABLES, DSW_VARIABLE_MAP } from './theme.js'
export type { ChatDemoThemeVariable, DshPanelVariable, DswVariableMap } from './theme.js'
