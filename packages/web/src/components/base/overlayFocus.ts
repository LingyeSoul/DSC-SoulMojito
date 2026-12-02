import { useEffect, type KeyboardEvent, type RefObject } from 'react'

/** Elements inside a dialog that can take keyboard focus, in DOM order. */
const FOCUSABLE =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

const focusablesWithin = (root: HTMLElement): readonly HTMLElement[] =>
  [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (element) => element.getClientRects().length > 0
  )

/** Wraps Tab at both ends of a dialog so focus never leaves it. */
export const trapTabKey = (event: KeyboardEvent<HTMLElement>, root: HTMLElement): void => {
  if (event.key !== 'Tab') {
    return
  }
  const focusables = focusablesWithin(root)
  const first = focusables[0]
  const last = focusables.at(-1)
  if (first === undefined || last === undefined) {
    event.preventDefault()
    root.focus()
    return
  }
  const active = document.activeElement
  const inside = active !== null && active !== root && root.contains(active)
  const wrapBackward = event.shiftKey && (active === first || !inside)
  const wrapForward = !event.shiftKey && (active === last || !inside)
  if (wrapBackward || wrapForward) {
    event.preventDefault()
    if (wrapBackward) {
      last.focus()
    } else {
      first.focus()
    }
  }
}

let rootLocks = 0
let rootWasInert = false

/** Makes the app shell inert while an overlay is open; the overlay lives in a body portal. */
const lockAppRoot = (): (() => void) => {
  const root = document.getElementById('root')
  if (root === null) {
    return () => undefined
  }
  if (rootLocks === 0) {
    rootWasInert = root.inert
  }
  rootLocks += 1
  root.inert = true
  return () => {
    rootLocks -= 1
    if (rootLocks === 0) {
      root.inert = rootWasInert
    }
  }
}

/**
 * Moves focus into an opened overlay, keeps it there, and returns it to the
 * opener when the overlay closes.
 */
export const useFocusContainment = (
  containerRef: RefObject<HTMLElement | null>,
  active: boolean
): void => {
  useEffect(() => {
    if (!active) {
      return
    }
    const container = containerRef.current
    if (container === null) {
      return
    }
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (!container.contains(document.activeElement)) {
      const first = focusablesWithin(container)[0]
      if (first === undefined) {
        container.focus({ preventScroll: true })
      } else {
        first.focus({ preventScroll: true })
      }
    }
    return () => {
      if (previous !== null && previous.isConnected) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [active, containerRef])
}

/** Marks the app shell inert for as long as a body-portalled overlay is open. */
export const useRootInert = (): void => {
  useEffect(() => lockAppRoot(), [])
}
