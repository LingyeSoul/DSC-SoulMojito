/**
 * Slot registry for the browser host.
 *
 * DSH lets a plugin attach components to named host slots (`settings.section`,
 * `shell.overlay`, `conversation.chat.node`, …). The chat-demo shell renders the
 * five mounts in `MOUNTED_PANEL_SLOTS`; the rest of the contract exists so a
 * panel bundle can register the same shape without a DSH runtime.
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

/** Props a slot descriptor contributes at render time. */
export type SlotProps = Readonly<Record<string, unknown>>

/**
 * The descriptor a DSH panel passes to `ctx.slots.register`. `inject` is the
 * standard seat factory: the host calls it when the slot renders and spreads
 * the result into the component, exactly like the DSH renderer.
 */
export interface SlotOptions {
  readonly id?: string
  readonly order?: number
  readonly priority?: number
  readonly key?: string
  readonly inject?: () => SlotProps
  readonly [key: string]: unknown
}

/** One mounted component plus the descriptor that mounted it. */
export interface SlotEntry {
  readonly component: SlotComponent
  readonly options: SlotOptions
}

/** A component mounted into a slot. */
export type SlotComponent = ComponentType<Record<string, unknown>>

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
  /** Mount a component from a descriptor; the descriptor supplies id/order/inject. */
  registerDescriptor: (
    options: SlotOptions & { readonly name: string },
    component: SlotComponent
  ) => () => void
  /** Mount a component, replacing any existing occupant; returns a disposer. */
  replaceSlot: (name: string, component: SlotComponent) => () => void
  /** Replace the occupant from a descriptor. */
  replaceDescriptor: (
    options: SlotOptions & { readonly name: string },
    component: SlotComponent
  ) => () => void
  /** The occupant of a slot, or `undefined` when it is empty. */
  getSlot: (name: string) => SlotComponent | undefined
  /** The descriptor that mounted the occupant, or `undefined` when it is empty. */
  getSlotOptions: (name: string) => SlotOptions | undefined
  /** Props for the occupant: the descriptor's `inject` result, or an empty object. */
  getSlotProps: (name: string) => SlotProps
  /** Entries mounted in one slot; DSH compatibility for `ctx.slots.entries`. */
  entries: (name: string) => readonly SlotEntry[]
  /** Run `callback` immediately for a known host slot; unknown names throw. */
  injectSlot: (name: string, callback: () => undefined | (() => void)) => () => void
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
  const mounted = new Map<HostSlotName, SlotEntry>()
  const listeners = new Set<() => void>()
  const notify = (): void => {
    for (const listener of listeners) listener()
  }

  function mount(slot: HostSlotName, entry: SlotEntry): () => void {
    mounted.set(slot, entry)
    notify()
    return () => {
      // A disposer only clears its own occupant; a later replacement wins.
      if (mounted.get(slot) === entry) {
        mounted.delete(slot)
        notify()
      }
    }
  }

  const registerDescriptor = (
    options: SlotOptions & { readonly name: string },
    component: SlotComponent
  ): (() => void) => {
    const slot = assertHostSlot(options.name)
    if (mounted.has(slot)) throw new DuplicateSlotError(slot)
    return mount(slot, { component, options })
  }

  const replaceDescriptor = (
    options: SlotOptions & { readonly name: string },
    component: SlotComponent
  ): (() => void) => mount(assertHostSlot(options.name), { component, options })

  const readSlot = (name: string): SlotEntry | undefined => {
    const slot = HOST_SLOTS.find((candidate) => candidate === name)
    return slot === undefined ? undefined : mounted.get(slot)
  }

  return {
    registerSlot: (name: string, component: SlotComponent): (() => void) =>
      registerDescriptor({ name }, component),
    registerDescriptor,
    replaceSlot: (name: string, component: SlotComponent): (() => void) =>
      replaceDescriptor({ name }, component),
    replaceDescriptor,
    getSlot: (name: string): SlotComponent | undefined => readSlot(name)?.component,
    getSlotOptions: (name: string): SlotOptions | undefined => readSlot(name)?.options,
    getSlotProps: (name: string): SlotProps => {
      const options = readSlot(name)?.options
      return options?.inject === undefined ? {} : options.inject()
    },
    entries: (name: string): readonly SlotEntry[] => {
      const entry = readSlot(name)
      return entry === undefined ? [] : [entry]
    },
    injectSlot: (name: string, callback: () => undefined | (() => void)): (() => void) => {
      assertHostSlot(name)
      return callback() ?? (() => undefined)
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
