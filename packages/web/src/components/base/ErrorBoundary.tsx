import { Component, type ErrorInfo, type ReactNode } from 'react'
import { logError } from '../../services/log.js'

interface ErrorBoundaryProps {
  readonly children: ReactNode
  /**
   * Takes the children's place once one of them failed to render, and receives the
   * error so it can show it. It has to be simple enough not to fail for the same
   * reason, and it stays until the boundary is mounted anew.
   */
  readonly fallback: (error: Error) => ReactNode
}

interface ErrorBoundaryState {
  /** The error that made the children fail; null while they render. */
  readonly failure: Error | null
}

/**
 * Keeps a rendering error from unmounting everything above it; React offers no
 * other way to catch one. The failed children give way to `fallback`, and the
 * error is reported with the component stack that raised it.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { failure: null }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { failure: error }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    logError('render.failed', { componentStack: info.componentStack ?? '' }, error)
  }

  override render(): ReactNode {
    return this.state.failure === null ? this.props.children : this.props.fallback(this.state.failure)
  }
}
