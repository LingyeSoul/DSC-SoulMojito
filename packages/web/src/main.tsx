import { createRoot } from 'react-dom/client'
import { App } from './app/App.js'
import { setupTheme } from './app/theme.js'
import { loadDisplayFont } from './app/displayFont.js'
import { ensureKatex } from './services/markdown/katex.js'
import { ErrorBoundary } from './components/base/ErrorBoundary.js'
import { RenderFailed } from './components/session/RenderFailed.js'
import './app/ui.css'
import './app/theme.css'
import './app/global.css'

ensureKatex()
setupTheme()
loadDisplayFont()

// A rendering error anywhere reaches this last boundary: the page shows a way back instead of going blank.
createRoot(document.getElementById('root') as HTMLElement).render(
  <ErrorBoundary fallback={(error) => <RenderFailed error={error} />}>
    <App />
  </ErrorBoundary>
)
