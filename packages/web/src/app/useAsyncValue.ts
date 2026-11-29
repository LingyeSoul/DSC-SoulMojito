import { useCallback, useEffect, useRef, useState } from 'react'
import { logWarn } from '../services/log.js'

export interface AsyncValue<T> {
  /** The value once loaded; null before that and after a failed load. */
  readonly value: T | null
  /** True while the first load or a reload is running. */
  readonly loading: boolean
  /** Why the last load failed; null when it succeeded or has not run. */
  readonly error: string | null
  /** Loads again; the previous value stays visible until the new one arrives. */
  readonly reload: () => void
}

interface LoadState<T> {
  readonly value: T | null
  readonly loading: boolean
  readonly error: string | null
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const IDLE: LoadState<never> = { value: null, loading: false, error: null }

/**
 * Reads a value and keeps it for the component's life. A failed load is reported on the
 * console with its cause and held in `error`: it is never shown as an empty list, which
 * would read as "there is nothing here".
 *
 * `load` is read through a ref, so an inline function at the call site does not restart
 * the load on every render. The load runs once per distinct `key`: pass what the value
 * depends on (an id, a count) and it is read again when that changes. A `null` key means
 * there is nothing to read yet: the hook stays idle, sends no request, and reports no error.
 */
export const useAsyncValue = <T>(load: () => Promise<T>, key: string | null): AsyncValue<T> => {
  const loadRef = useRef(load)
  loadRef.current = load
  const [state, setState] = useState<LoadState<T>>(IDLE)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (key === null) {
      return
    }
    let active = true
    setState((current) => ({ ...current, loading: true, error: null }))
    // A loader that throws before returning a promise must not escape the effect: it is the
    // same failure as a rejected one, and leaving it would keep `loading` true for good.
    const settled: Promise<T> = Promise.resolve().then(() => loadRef.current())
    settled.then(
      (value) => {
        if (active) {
          setState({ value, loading: false, error: null })
        }
      },
      (error: unknown) => {
        if (!active) {
          return
        }
        logWarn('async_value.load_failed', { message: messageOf(error) })
        setState((current) => ({ ...current, loading: false, error: messageOf(error) }))
      }
    )
    return () => {
      active = false
    }
  }, [key, attempt])

  const reload = useCallback((): void => setAttempt((current) => current + 1), [])
  return { value: state.value, loading: state.loading, error: state.error, reload }
}
