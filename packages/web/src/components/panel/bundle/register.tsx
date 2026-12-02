/**
 * The first-party panel bundle.
 *
 * The module registers through `window.__ModuleLoader__` exactly like a DSH
 * bundle: the factory resolves React and the UI primitives from the host table,
 * and `apply(ctx)` mounts the footer entry and the full management panel.
 * The body is a lazy chunk owned by the web shell, so the panel surface never
 * enters the first paint.
 */
import type { PanelHostContext } from '../../../services/panel/host.js'
import type { PanelRequire } from '@dsc/panel'
import { useTranslate } from '../../../i18n/index.js'
import { Logo } from '../../base/Logo.js'
import { MANAGEMENT_PANEL_EVENT, consumeManagementPanelRequest } from '../managementPanelEvent.js'
import { closeMobileSider } from '../../sider/mobileSiderState.js'
import { isFullPanelSection, openFullPanel } from './state.js'
import { FullPanel } from './FullPanel.js'
import sider from '../../sider/Sider.module.css'

const MODULE_ID = 'soulmojito-panel'

const zh = { title: '设置与素材库' } as const
const en = { title: 'Settings & library' } as const

/** The single full-width footer entry for the management panel. */
const PanelFooterAction = () => {
  const t = useTranslate()
  return (
    <button
      type="button"
      className={sider.footerButton}
      data-testid="open-management-panel"
      onClick={() => {
        closeMobileSider()
        openFullPanel()
      }}
    >
      <Logo size={16} />
      <span>{t('fullPanelTitle')}</span>
    </button>
  )
}

/** The factory body; kept out of the host so the bundle can be swapped or tested alone. */
const factory = (require: PanelRequire): Record<string, unknown> => {
  // Resolve the host table the same way a DSH bundle does; failing loudly beats
  // rendering a panel whose icons or primitives are silently missing.
  const React = require('react') as { readonly createElement?: unknown }
  const primitives = require('@deepseek-ai/dsh-client-ui-primitives') as {
    readonly Button?: unknown
    readonly IconSparkle16?: unknown
  }
  if (
    typeof React.createElement !== 'function' ||
    primitives.Button === undefined ||
    primitives.IconSparkle16 === undefined
  ) {
    throw new Error('panel bundle: the host primitives namespace is incomplete')
  }
  return {
    apply: (ctx: PanelHostContext) => {
      const openFromShell = (event: Event): void => {
        const requested =
          event instanceof CustomEvent
            ? (event.detail as { readonly section?: unknown }).section
            : undefined
        openFullPanel(isFullPanelSection(requested) ? requested : 'overview')
      }
      window.addEventListener(MANAGEMENT_PANEL_EVENT, openFromShell)
      const requested = consumeManagementPanelRequest()
      if (requested !== null) {
        openFullPanel(requested)
      }
      const disposeLocale = ctx.effect(() => ctx.locale.register('soulmojito-panel', { zh, en }))
      const disposeFooter = ctx.slots.register(
        { name: 'sidebar.footer.action', id: 'soulmojito-panel' },
        PanelFooterAction
      )
      const disposeOverlay = ctx.slots.register(
        { name: 'shell.overlay', id: 'soulmojito-panel-overlay' },
        FullPanel
      )
      return () => {
        window.removeEventListener(MANAGEMENT_PANEL_EVENT, openFromShell)
        disposeOverlay()
        disposeFooter()
        disposeLocale()
      }
    },
  }
}

/** Register the bundle once and mount it into the installed host. */
export const bootPanelBundle = (): void => {
  const loader = window.__ModuleLoader__
  const host = window.__SoulMojitoPanelHost__
  if (loader === undefined || host === undefined) {
    throw new Error('panel bundle: the host facade is not installed')
  }
  if (!loader.has(MODULE_ID)) {
    loader.load({ id: MODULE_ID, factory })
  }
  host.mount(MODULE_ID)
}
