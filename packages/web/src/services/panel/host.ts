/**
 * Browser host for DSH panel bundles.
 *
 * The panel bundle is authored against the DSH web shell: it registers through
 * `window.__ModuleLoader__.load({ id, factory })`, resolves `react` /
 * `react-dom` and the UI primitives synchronously, then an `apply(ctx)` export
 * registers components into named slots. This module installs that contract in
 * the chat-demo shell, maps the `--dsw-*` palette onto the tokens the shell
 * already defines, and exposes the mounting call the host uses.
 *
 * The build ships one first-party bundle (`components/panel/bundle/register`)
 * that registers the full management panel over the typed RPC. The host also
 * serves the upstream contract (icons, locale, descriptor slots), so a DSH
 * bundle built for the same interfaces can mount without a DSH runtime.
 */

import {
  Button,
  DSW_VARIABLE_MAP,
  Input,
  MarkdownText,
  Modal,
  ModuleLoader,
  Pill,
  Tooltip,
  UI_PRIMITIVES_SPECIFIER,
  createLocaleService,
  slotRegistry,
  type HostSlotName,
  type PanelLocaleService,
  type SlotComponent,
  type SlotEntry,
  type SlotOptions,
} from '@dsc/panel'
import { logError } from '../log.js'
import { useSettings } from '../settings.js'
import { PANEL_ICONS } from './icons.js'

/** The slot descriptor shape the DSH panel passes to `ctx.slots.register`. */
export interface PanelSlotDescriptor extends SlotOptions {
  readonly name: string
}

/** The subset of `ctx` the panel bundle's `apply` entrypoint uses. */
export interface PanelHostContext {
  readonly slots: {
    readonly register: (descriptor: PanelSlotDescriptor, component: SlotComponent) => () => void
    readonly replace: (descriptor: PanelSlotDescriptor, component: SlotComponent) => () => void
    readonly inject: (name: string, callback: () => undefined | (() => void)) => () => void
    readonly get: (name: string) => SlotComponent | undefined
    readonly entries: (name: string) => readonly SlotEntry[]
  }
  readonly locale: PanelLocaleService
  readonly effect: (run: () => undefined | (() => void)) => () => void
}

export interface PanelHostFacade {
  /** Materialize one registered bundle and run its `apply(ctx)`; returns its disposer. */
  readonly mount: (id: string) => () => void
  readonly context: PanelHostContext
}

const PRIMITIVE_NAMESPACE = {
  Button,
  Input,
  MarkdownText,
  Modal,
  Pill,
  Tooltip,
  ...PANEL_ICONS,
} as const

const THEME_STYLE_ID = 'dsw-panel-theme'

/** Apply the panel palette as CSS variables; the shell's tokens stay the source of truth. */
const installPanelTheme = (): void => {
  if (document.getElementById(THEME_STYLE_ID) !== null) {
    return
  }
  // Identity entries already exist on `body`; re-declaring them there would be a
  // self-reference. Only the aliases the shell lacks are emitted, at the same
  // `body` scope where the panel reads them.
  const declarations = Object.entries(DSW_VARIABLE_MAP)
    .filter(([panelVariable, shellVariable]) => panelVariable !== shellVariable)
    .map(([panelVariable, shellVariable]) => `${panelVariable}: var(${shellVariable});`)
    .join('\n')
  const style = document.createElement('style')
  style.id = THEME_STYLE_ID
  style.textContent = `body {\n${declarations}\n}`
  document.head.append(style)
}

/** `ctx.effect` runs now and returns the cleanup, matching the DSH plugin effect shape. */
const runEffect = (run: () => undefined | (() => void)): (() => void) => run() ?? (() => undefined)

const panelContext = (locale: PanelLocaleService): PanelHostContext => ({
  slots: {
    register: (descriptor, component) => slotRegistry.registerDescriptor(descriptor, component),
    replace: (descriptor, component) => slotRegistry.replaceDescriptor(descriptor, component),
    inject: (name, callback) => slotRegistry.injectSlot(name, callback),
    get: (name) => slotRegistry.getSlot(name),
    entries: (name) => slotRegistry.entries(name),
  },
  locale,
  effect: runEffect,
})

let installed: PanelHostFacade | null = null

/**
 * Install `window.__ModuleLoader__` and the panel host facade once. The loader
 * is the same instance every panel sees, so a bundle and the slot host share
 * one module table and one slot registry.
 */
export const installPanelHost = (): PanelHostFacade => {
  if (installed !== null) {
    return installed
  }
  installPanelTheme()
  const loader = new ModuleLoader({ modules: { [UI_PRIMITIVES_SPECIFIER]: PRIMITIVE_NAMESPACE } })
  const locale = createLocaleService({
    getLanguage: () => (useSettings.getState().locale === 'zh-CN' ? 'zh' : 'en'),
    subscribe: (listener) => useSettings.subscribe(listener),
  })
  const context = panelContext(locale)
  const facade: PanelHostFacade = {
    context,
    mount: (id) => {
      const exports = loader.load(id)
      if (typeof exports !== 'object' || exports === null || !('apply' in exports)) {
        throw new Error(`panel bundle "${id}" has no apply(ctx) export`)
      }
      const apply = exports.apply
      if (typeof apply !== 'function') {
        throw new Error(`panel bundle "${id}" exports a non-function apply`)
      }
      return runEffect(() => apply(context) as undefined | (() => void))
    },
  }
  window.__ModuleLoader__ = loader
  window.__SoulMojitoPanelHost__ = facade
  installed = facade
  // The bundle is its own lazy chunk: the shell pays for the panel host first and
  // the panel surface only when it is actually shipped and opened.
  void import('../../components/panel/bundle/register.js')
    .then((module) => module.bootPanelBundle())
    .catch((error: unknown) => {
      logError('panel.bundle_boot_failed', {}, error)
    })
  return facade
}

/** Every slot the shell renders; the rest exist in the contract but have no mount point yet. */
export const MOUNTED_PANEL_SLOTS: readonly HostSlotName[] = [
  'settings.section',
  'shell.overlay',
  'sidebar.footer.action',
  'conversation.session.header.actions',
  'conversation.composer',
]

declare global {
  interface Window {
    __ModuleLoader__?: ModuleLoader
    __SoulMojitoPanelHost__?: PanelHostFacade
  }
}
