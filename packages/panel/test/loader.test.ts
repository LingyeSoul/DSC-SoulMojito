import { describe, expect, it, vi } from 'vitest'
import {
  DuplicateModuleError,
  ModuleCycleError,
  ModuleNotFoundError,
  createModuleLoader,
} from '../src/loader.js'
import type { PanelRequire } from '../src/loader.js'

describe('createModuleLoader', () => {
  it('resolves the four host builtins, including the JSX runtime', () => {
    const loader = createModuleLoader({})
    expect(loader.has('react')).toBe(true)
    expect(loader.require('react')).toMatchObject({ createElement: expect.any(Function) })
    expect(loader.require('react-dom')).toMatchObject({ createPortal: expect.any(Function) })
    expect(loader.require('react-dom/client')).toMatchObject({ createRoot: expect.any(Function) })
    expect(loader.require('react/jsx-runtime')).toMatchObject({ jsx: expect.any(Function) })
  })

  it('materializes a factory once and caches its exports', () => {
    const loader = createModuleLoader({})
    const factory = vi.fn((_require: PanelRequire) => ({ value: 42 }))
    loader.load({ id: 'panel-entry', factory })
    expect(factory).not.toHaveBeenCalled()
    const first = loader.load('panel-entry')
    expect(first).toEqual({ value: 42 })
    expect(loader.load('panel-entry')).toBe(first)
    expect(factory).toHaveBeenCalledTimes(1)
  })

  it('exposes the id form for builtins', () => {
    const loader = createModuleLoader({})
    expect(loader.load('react')).toMatchObject({ createElement: expect.any(Function) })
    expect(() => loader.load('missing-module')).toThrow(ModuleNotFoundError)
  })

  it('resolves dependencies registered after the dependent module', () => {
    const loader = createModuleLoader({})
    loader.load({ id: 'entry', factory: (require) => ({ child: require('child') }) })
    loader.load({ id: 'child', factory: () => ({ ok: true }) })
    expect(loader.require('entry')).toEqual({ child: { ok: true } })
    expect(loader.listIds()).toContain('entry')
    expect(loader.listIds()).toContain('child')
  })

  it('registers a factory through register as well as the host load form', () => {
    const loader = createModuleLoader({})
    loader.register('direct', () => ({ direct: true }))
    expect(loader.load('direct')).toEqual({ direct: true })
  })

  it('throws ModuleNotFoundError with the unresolved specifier', () => {
    const loader = createModuleLoader({})
    let caught: unknown
    try {
      loader.require('missing-module')
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(ModuleNotFoundError)
    if (caught instanceof ModuleNotFoundError) {
      expect(caught.specifier).toBe('missing-module')
    }
    if (caught instanceof Error) {
      expect(caught.message).toContain('"missing-module"')
    }
    expect(loader.has('missing-module')).toBe(false)
  })

  it('rejects a duplicate registration instead of shadowing it', () => {
    const loader = createModuleLoader({})
    loader.load({ id: 'entry', factory: () => ({}) })
    expect(() => loader.load({ id: 'entry', factory: () => ({}) })).toThrow(DuplicateModuleError)
    expect(() => loader.load({ id: 'react', factory: () => ({}) })).toThrow(DuplicateModuleError)
  })

  it('rejects a require cycle through a partially materialized factory', () => {
    const loader = createModuleLoader({})
    loader.load({ id: 'self', factory: (require) => ({ self: require('self') }) })
    expect(() => loader.require('self')).toThrow(ModuleCycleError)
  })

  it('does not cache a factory that throws, so the error stays reproducible', () => {
    const loader = createModuleLoader({})
    let attempts = 0
    loader.load({
      id: 'flaky',
      factory: () => {
        attempts += 1
        throw new Error('boom')
      },
    })
    expect(() => loader.require('flaky')).toThrow('boom')
    expect(() => loader.require('flaky')).toThrow('boom')
    expect(attempts).toBe(2)
  })

  it('registers eager modules through registerValue and refuses to replace them', () => {
    const loader = createModuleLoader({})
    const primitives = { Button: 'host-button' }
    loader.registerValue('@deepseek-ai/dsh-client-ui-primitives', primitives)
    expect(loader.require('@deepseek-ai/dsh-client-ui-primitives')).toBe(primitives)
    expect(() => loader.registerValue('@deepseek-ai/dsh-client-ui-primitives', {})).toThrow(
      DuplicateModuleError,
    )
  })

  it('seeds extra eager modules from options', () => {
    const seeded = { value: 1 }
    const loader = createModuleLoader({ modules: { seeded } })
    expect(loader.require('seeded')).toBe(seeded)
  })

  it('exposes a require with asset and async hooks', () => {
    const loader = createModuleLoader({ resolveAsset: (reference) => `/assets/${reference}` })
    let captured: PanelRequire | undefined
    loader.load({
      id: 'entry',
      factory: (require) => {
        captured = require
        return {}
      },
    })
    loader.require('entry')
    if (captured === undefined) throw new Error('factory did not run')
    expect(captured.asset('icon.svg')).toBe('/assets/icon.svg')
    return expect(captured.async('chunk-1')).rejects.toBeInstanceOf(ModuleNotFoundError)
  })
})
