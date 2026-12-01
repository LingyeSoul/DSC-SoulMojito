import { describe, expect, it } from 'vitest'
import {
  DuplicateSlotError,
  HOST_SLOTS,
  UnknownSlotError,
  createSlotRegistry,
} from '../src/slots.js'

function First(): null {
  return null
}

function Second(): null {
  return null
}

describe('createSlotRegistry', () => {
  it('mounts, looks up, lists, and unmounts a slot', () => {
    const slots = createSlotRegistry()
    expect(slots.getSlot('settings.section')).toBeUndefined()
    expect(slots.listMountedSlots()).toEqual([])
    const dispose = slots.registerSlot('settings.section', First)
    expect(slots.getSlot('settings.section')).toBe(First)
    expect(slots.listMountedSlots()).toEqual(['settings.section'])
    dispose()
    expect(slots.getSlot('settings.section')).toBeUndefined()
    expect(slots.listMountedSlots()).toEqual([])
    dispose()
  })

  it('rejects duplicate registration instead of silently overwriting', () => {
    const slots = createSlotRegistry()
    slots.registerSlot('shell.overlay', First)
    expect(() => slots.registerSlot('shell.overlay', Second)).toThrow(DuplicateSlotError)
    expect(slots.getSlot('shell.overlay')).toBe(First)
  })

  it('replaces only through the explicit replaceSlot call', () => {
    const slots = createSlotRegistry()
    const disposeFirst = slots.registerSlot('shell.overlay', First)
    const disposeSecond = slots.replaceSlot('shell.overlay', Second)
    expect(slots.getSlot('shell.overlay')).toBe(Second)
    // A stale disposer must not remove the replacement.
    disposeFirst()
    expect(slots.getSlot('shell.overlay')).toBe(Second)
    disposeSecond()
    expect(slots.getSlot('shell.overlay')).toBeUndefined()
  })

  it('rejects unknown slot names on write and returns undefined on read', () => {
    const slots = createSlotRegistry()
    expect(() => slots.registerSlot('conversation.chat.typo', First)).toThrow(UnknownSlotError)
    expect(() => slots.replaceSlot('conversation.chat.typo', First)).toThrow(UnknownSlotError)
    expect(() => slots.registerSlot('', First)).toThrow(UnknownSlotError)
    expect(slots.getSlot('conversation.chat.typo')).toBeUndefined()
  })

  it('lists the known host slots in a stable order', () => {
    const slots = createSlotRegistry()
    expect(slots.listSlots()).toEqual([...HOST_SLOTS])
    expect(new Set(slots.listSlots()).size).toBe(HOST_SLOTS.length)
    expect(slots.listSlots().includes('conversation.view')).toBe(true)
    expect(slots.listSlots().includes('settings.section')).toBe(true)
    expect(slots.listSlots().includes('shell.overlay')).toBe(true)
  })

  it('stores a descriptor and exposes its injected props and entries', () => {
    const slots = createSlotRegistry()
    const dispose = slots.registerDescriptor(
      { name: 'settings.section', id: 'panel', order: 10, inject: () => ({ session: 'chat-1' }) },
      First
    )
    expect(slots.getSlot('settings.section')).toBe(First)
    expect(slots.getSlotOptions('settings.section')).toMatchObject({ id: 'panel', order: 10 })
    expect(slots.getSlotProps('settings.section')).toEqual({ session: 'chat-1' })
    expect(slots.entries('settings.section')).toHaveLength(1)
    expect(slots.entries('settings.section')[0]?.component).toBe(First)
    expect(slots.entries('shell.overlay')).toEqual([])
    dispose()
    expect(slots.getSlot('settings.section')).toBeUndefined()
    expect(slots.getSlotProps('settings.section')).toEqual({})
    expect(slots.entries('settings.section')).toEqual([])
  })

  it('injects only into known host slots and returns the callback cleanup', () => {
    const slots = createSlotRegistry()
    let disposed = false
    const dispose = slots.injectSlot('shell.overlay', () => () => {
      disposed = true
    })
    expect(disposed).toBe(false)
    dispose()
    expect(disposed).toBe(true)
    expect(() => slots.injectSlot('not.a.slot', () => undefined)).toThrow(UnknownSlotError)
  })

  it('keeps independent registries isolated', () => {
    const left = createSlotRegistry()
    const right = createSlotRegistry()
    left.registerSlot('settings.section', First)
    expect(right.getSlot('settings.section')).toBeUndefined()
  })

  it('notifies subscribers on mount, replacement and disposal', () => {
    const slots = createSlotRegistry()
    let changes = 0
    const unsubscribe = slots.subscribe(() => {
      changes += 1
    })
    const dispose = slots.registerSlot('settings.section', First)
    expect(changes).toBe(1)
    const disposeSecond = slots.replaceSlot('settings.section', Second)
    expect(changes).toBe(2)
    dispose()
    expect(changes).toBe(2)
    disposeSecond()
    expect(changes).toBe(3)
    unsubscribe()
    slots.registerSlot('settings.section', First)
    expect(changes).toBe(3)
  })
})
