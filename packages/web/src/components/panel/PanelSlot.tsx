/**
 * React mount point for one DSH panel slot.
 *
 * The slot registry is the source of truth; the shell renders whatever a
 * loaded panel bundle registered. An empty slot renders nothing, so a build
 * without a panel bundle keeps the original layout (no spacer, no placeholder).
 */

import { useSyncExternalStore } from 'react'
import { getSlot, slotRegistry, type HostSlotName, type SlotComponent } from '@dsc/panel'

const subscribe = (listener: () => void): (() => void) => slotRegistry.subscribe(listener)

/** True when a panel bundle currently fills the slot. */
export const useMountedSlot = (name: HostSlotName): boolean =>
  useSyncExternalStore(
    subscribe,
    () => slotRegistry.getSlot(name) !== undefined,
    () => false
  )

interface PanelSlotProps {
  readonly name: HostSlotName
  /** Wrapper test id for the panel surface; omitted for an invisible mount. */
  readonly testId?: string
}

/** Renders the component registered in `name`; nothing when the slot is empty. */
export const PanelSlot = ({ name, testId }: PanelSlotProps) => {
  const Component: SlotComponent | undefined = useSyncExternalStore(
    subscribe,
    () => getSlot(name),
    () => undefined
  )
  if (Component === undefined) {
    return null
  }
  return (
    <div data-panel-slot={name} data-testid={testId}>
      <Component />
    </div>
  )
}