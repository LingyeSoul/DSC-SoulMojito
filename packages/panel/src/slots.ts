/**
 * Slot registry for the browser host.
 *
 * DSH lets a plugin attach components to named host slots (`settings.section`,
 * `shell.overlay`, `conversation.chat.node`, …) and that registry is only read
 * by the DSH web shell — the chat-demo shell renders no `ctx.slots` surface at
 * all. This registry keeps the same call shape so the ported panel code stays
 * readable, while only known slots are mounted.
 *
 * Contract decisions (mirrored by `packages/panel/test`):
 * - Duplicate registration is an ERROR, never an implicit replacement: two
 *   plugins claiming one slot is a wiring bug, and a silent overwrite makes the
 *   losing panel disappear with no trace. Replacement exists but is explicit —
 *   {@link SlotRegistry.replaceSlot} — and unregistration is idempotent.
 * - An unknown slot name throws {@link UnknownSlotError}; typos must not create
 *   slots nobody renders.
 * - Registration returns a disposer, matching DSH's `ctx.slots.register` effect
 *   semantics so ported code can keep its cleanup path.
 */
import type { ComponentType } from 'react'

/** Slots the browser host knows how to render. */
export const HOST_SLOTS = [
  'settings.section',
  'shell.overlay',
  'sidebar.footer.action',
  'conversation.chat.node',
  'conversation.composer',
  'conversation.view',
  'conversation.session.header.actions',
  'conversation.chat.assistant-actions',
  'sidebar.right.pane.tab',
] as const

/** One mount point name the browser host renders. */
export type HostSlotName = (typeof HOST_SLOTS)[number]

/** A component mounted into a slot. The browser host supplies no slot props. */
export type SlotComponent = ComponentType

/** Thrown when a slot name is not one the browser host renders. */
export class UnknownSlotError extends Error {
  /** The rejected slot name, verbatim. */
  readonly slot: string

  constructor(slot: string) {
    super(`panel slots: "${slot}" is not a host slot (known: ${HOST_SLOTS.join(', ')})`)
    this.name = 'UnknownSlotError'
    this.slot = slot
  }
}

/** Thrown when one slot already holds a component. */
export class DuplicateSlotError extends Error {
  /** The slot that already had an occupant. */
  readonly slot: string

  constructor(slot: string) {
    super(`panel slots: "${slot}" is already registered (use replaceSlot to override)`)
    this.name = 'DuplicateSlotError'
    this.slot = slot
  }
}

/** The slot surface consumed by the panel and by the host shell. */
export interface SlotRegistry {
  /** Mount a component; throws {@link DuplicateSlotError} if the slot is taken. */
  registerSlot: (name: string, component: SlotComponent) => () => void
  /** Mount a component, replacing any existing occupant; returns a disposer. */
  replaceSlot: (name: string, component: SlotComponent) => () => void
  /** The occupant of a slot, or `undefined` when it is empty. */
  getSlot: (name: string) => SlotComponent | undefined
  /** Every slot the host renders, in {@link HOST_SLOTS} order. */
  listSlots: () => HostSlotName[]
  /** Slots that currently hold a component, in {@link HOST_SLOTS} order. */
  listMountedSlots: () => HostSlotName[]
  /** Notifies after any mount, replacement or disposer; returns an unsubscribe. */
  subscribe: (listener: () => void) => () => void
}

function assertHostSlot(name: string): HostSlotName {
  const slot = HOST_SLOTS.find((candidate) => candidate === name)
  if (slot === undefined) throw new UnknownSlotError(name)
  return slot
}

/** Create an empty registry with no slots mounted. */
export function createSlotRegistry(): SlotRegistry {
  const mounted = new Map<HostSlotName, SlotComponent>()
  const listeners = new Set<() => void>()
  const notify = (): void => {
    for (const listener of listeners) listener()
  }

  function mount(slot: HostSlotName, component: SlotComponent): () => void {
    mounted.set(slot, component)
    notify()
    return () => {
      // A disposer only clears its own occupant; a later replacement wins.
      if (mounted.get(slot) === component) {
        mounted.delete(slot)
        notify()
      }
    }
  }

  return {
    registerSlot: (name: string, component: SlotComponent): (() => void) => {
      const slot = assertHostSlot(name)
      if (mounted.has(slot)) throw new DuplicateSlotError(slot)
      return mount(slot, component)
    },
    replaceSlot: (name: string, component: SlotComponent): (() => void) => {
      const slot = assertHostSlot(name)
      return mount(slot, component)
    },
    getSlot: (name: string): SlotComponent | undefined => {
      const slot = HOST_SLOTS.find((candidate) => candidate === name)
      return slot === undefined ? undefined : mounted.get(slot)
    },
    listSlots: (): HostSlotName[] => [...HOST_SLOTS],
    listMountedSlots: (): HostSlotName[] => HOST_SLOTS.filter((slot) => mounted.has(slot)),
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

/** The registry the browser host reads when it mounts the panel. */
export const slotRegistry = createSlotRegistry()

/** Mount a component in the host registry; see {@link SlotRegistry.registerSlot}. */
export const registerSlot = slotRegistry.registerSlot

/** Look up a host slot; see {@link SlotRegistry.getSlot}. */
export const getSlot = slotRegistry.getSlot

/** List every host slot; see {@link SlotRegistry.listSlots}. */
export const listSlots = slotRegistry.listSlots

/** Replace a host slot explicitly; see {@link SlotRegistry.replaceSlot}. */
export const replaceSlot = slotRegistry.replaceSlot
