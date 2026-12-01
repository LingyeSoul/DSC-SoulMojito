import { createRoot } from 'react-dom/client'
import { LazyMotion } from 'motion/react'
import { ReducedMotionConfig } from '@animate-ui/react/utils/motion'
import { App } from './app/App.js'
import { setupTheme } from './app/theme.js'
import { setupAccent } from './app/accent.js'
import { loadDisplayFont } from './app/displayFont.js'
import { ensureKatex } from './services/markdown/katex.js'
import { ErrorBoundary } from './components/base/ErrorBoundary.js'
import { RenderFailed } from './components/session/RenderFailed.js'
import { ensureLocale } from './i18n/index.js'
import { useSettings } from './services/settings.js'
import { logError } from './services/log.js'
import './app/ui.css'
import './app/theme.css'
import './app/global.css'

/** Layout, gestures and presence stay out of the first bundle; the shell paints before they land. */
const loadMotionFeatures = () => import('motion/react').then((module) => module.domMax)

ensureKatex()
setupTheme()
setupAccent()
loadDisplayFont()
// The panel primitives are only needed when a panel bundle loads; keeping them
// out of the first bundle protects the shell's initial payload.
void import('./services/panel/host.js')
  .then((module) => module.installPanelHost())
  .catch((error: unknown) => logError('panel.host_install_failed', {}, error))

// A rendering error anywhere reaches this last boundary: the page shows a way back instead of going blank.
const root = createRoot(document.getElementById('root') as HTMLElement)

const renderApp = (): void => {
  root.render(
    <LazyMotion features={loadMotionFeatures} strict>
      <ReducedMotionConfig>
        <ErrorBoundary fallback={(error) => <RenderFailed error={error} />}>
          <App />
        </ErrorBoundary>
      </ReducedMotionConfig>
    </LazyMotion>
  )
}

// Only the active language is downloaded; the other dictionary stays out of the first bundle.
const locale = useSettings.getState().locale
void ensureLocale(locale).then(renderApp, (error: unknown) => {
  logError('i18n.preload_failed', { locale }, error)
  root.render(
    <div role="alert" data-testid="locale-load-failed">
      Failed to load translations. Reload the page. / 无法加载翻译，请刷新页面。
    </div>
  )
})
