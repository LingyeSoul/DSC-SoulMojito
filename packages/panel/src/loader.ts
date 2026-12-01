/**
 * Typed shim for the host's `window.__ModuleLoader__` protocol.
 *
 * DSH ships one client bundle per plugin as a single factory expression
 * (`window.__ModuleLoader__.load({ id, factory })`), and the factory resolves
 * every dependency through a synchronous `require` that only knows the module
 * table. This shim reproduces that table in the browser shell: the shell
 * registers the `react` / `react-dom` / `react-dom/client` builtins, adds the
 * UI primitives namespace the panel bundle imports, and materializes plugin
 * factories on demand.
 *
 * Contract decisions (mirrored by `packages/panel/test`):
 * - A materialized module's exports are cached, so a factory runs at most once.
 * - A factory that requires its own id while it is still materializing is a
 *   cycle; the host rejects that shape (partial CJS exports cannot be
 *   delivered), so the shim throws instead of returning a half-built object.
 * - Every unknown specifier throws {@link ModuleNotFoundError}. No silent
 *   fallback exists: a missing module is a packaging bug, not a runtime option.
 * - Builtins live in the same table as bundles, so a bundle cannot shadow
 *   `react` (or any other existing id) — duplicate registration throws.
 */
import * as React from 'react'
import * as ReactDOM from 'react-dom'
import * as ReactDOMClient from 'react-dom/client'
import * as ReactJSXRuntime from 'react/jsx-runtime'

/** Specifier of the namespace holding the panel UI primitives. */
export const UI_PRIMITIVES_SPECIFIER = '@deepseek-ai/dsh-client-ui-primitives'

/** Thrown when a `require`-style lookup cannot resolve a specifier. */
export class ModuleNotFoundError extends Error {
  /** The unresolved specifier, verbatim. */
  readonly specifier: string

  constructor(specifier: string) {
    super(`panel module loader: no module registered for "${specifier}"`)
    this.name = 'ModuleNotFoundError'
    this.specifier = specifier
  }
}

/** Thrown when a factory requires its own id before finishing. */
export class ModuleCycleError extends Error {
  /** The module id that re-entered itself. */
  readonly id: string

  constructor(id: string) {
    super(`panel module loader: require cycle through "${id}" (factory-form CJS cannot deliver partial exports)`)
    this.name = 'ModuleCycleError'
    this.id = id
  }
}

/** Thrown when one id is registered twice. */
export class DuplicateModuleError extends Error {
  /** The duplicated module id. */
  readonly id: string

  constructor(id: string) {
    super(`panel module loader: module "${id}" is already registered`)
    this.name = 'DuplicateModuleError'
    this.id = id
  }
}

/** Resolver handed to every registered factory. */
export interface PanelRequire {
  /** Resolve a registered module synchronously. */
  (specifier: string): unknown
  /** Resolve a package-local dynamic chunk; the browser shell has none. */
  async: (specifier: string) => Promise<unknown>
  /** Resolve a package-asset reference; the browser shell serves identity URLs. */
  asset: (reference: string) => string
}

/** One bundle registration submitted through the loader facade. */
export interface ModuleRegistration {
  /** Registration key (the plugin package name in DSH). */
  id: string
  /** Closure factory holding the whole bundle body; runs once, at materialization. */
  factory: (require: PanelRequire) => Record<string, unknown>
}

/** The page-global facade the shell installs as `window.__ModuleLoader__`. */
export interface ModuleLoaderFacade {
  /** Register a bundle factory; materialization is deferred to the first `require`. */
  load: (registration: ModuleRegistration) => void
}

/**
 * `load` serves both host contracts:
 * - `load({ id, factory })` registers a bundle (`window.__ModuleLoader__`).
 * - `load(id)` materializes and returns that module's exports.
 */
export interface PanelLoad {
  (registration: ModuleRegistration): void
  (id: string): unknown
}

/** A factory registered under one id. */
export type ModuleFactory = (require: PanelRequire) => Record<string, unknown>

/** The typed loader surface consumed by panel code and tests. */
export interface PanelModuleLoader {
  /** Registration form for the host facade; id form returns the module exports. */
  load: PanelLoad
  /** Register a factory under an id; throws when the id already exists. */
  register: (id: string, factory: ModuleFactory) => void
  /** Resolve a module, materializing its factory on first use. */
  require: (specifier: string) => unknown
  /**
   * Register an eager module (a namespace object, not a factory). Used for the
   * UI primitives namespace; throws {@link DuplicateModuleError} when the id
   * already exists.
   */
  registerValue: (specifier: string, value: unknown) => void
  /** Whether a specifier can currently be resolved. */
  has: (specifier: string) => boolean
  /** Every registered specifier: builtins, eager modules, and bundle ids. */
  listIds: () => string[]
}

/** Registration state of one module id. */
interface ModuleEntry {
  /** `value` for eager modules, `factory` for bundles not yet materialized. */
  readonly kind: 'value' | 'factory'
  readonly value?: unknown
  readonly factory?: ModuleFactory
}

export interface CreateModuleLoaderOptions {
  /**
   * Extra eager modules registered before any bundle. The shell passes the UI
   * primitives namespace here (or registers it later through
   * {@link PanelModuleLoader.registerValue}).
   */
  readonly modules?: Readonly<Record<string, unknown>>
  /**
   * Asset reference resolver. Defaults to identity: browser shell assets are
   * already page-relative URLs.
   */
  readonly resolveAsset?: (reference: string) => string
}

/** Host builtins every DSH client bundle may require. */
export function createBuiltinModules(): Record<string, unknown> {
  return {
    react: React,
    'react-dom': ReactDOM,
    'react-dom/client': ReactDOMClient,
    'react/jsx-runtime': ReactJSXRuntime,
  }
}

/** The browser replacement for the host's lazy-CJS module table. */
export class ModuleLoader implements PanelModuleLoader {
  readonly #entries = new Map<string, ModuleEntry>()
  readonly #materializing = new Set<string>()
  readonly #assetResolver: (reference: string) => string
  readonly #require: PanelRequire

  constructor(options: CreateModuleLoaderOptions) {
    this.#assetResolver = options.resolveAsset ?? ((reference: string) => reference)
    for (const [id, value] of Object.entries(createBuiltinModules())) {
      this.#entries.set(id, { kind: 'value', value })
    }
    const extra = options.modules ?? {}
    for (const [id, value] of Object.entries(extra)) {
      if (this.#entries.has(id)) throw new DuplicateModuleError(id)
      this.#entries.set(id, { kind: 'value', value })
    }
    this.#require = Object.assign(
      (specifier: string): unknown => this.#materialize(specifier),
      {
        async: async (specifier: string): Promise<unknown> => {
          throw new ModuleNotFoundError(specifier)
        },
        asset: (reference: string): string => this.#assetResolver(reference),
      },
    )
  }

  load(registration: ModuleRegistration): void
  load(id: string): unknown
  load(input: string | ModuleRegistration): unknown {
    if (typeof input === 'string') return this.#materialize(input)
    this.register(input.id, input.factory)
    return undefined
  }

  register(id: string, factory: ModuleFactory): void {
    if (this.#entries.has(id)) throw new DuplicateModuleError(id)
    this.#entries.set(id, { kind: 'factory', factory })
  }

  readonly require = (specifier: string): unknown => this.#materialize(specifier)

  readonly registerValue = (specifier: string, value: unknown): void => {
    if (this.#entries.has(specifier)) throw new DuplicateModuleError(specifier)
    this.#entries.set(specifier, { kind: 'value', value })
  }

  readonly has = (specifier: string): boolean => this.#entries.has(specifier)

  readonly listIds = (): string[] => [...this.#entries.keys()]

  #materialize(id: string): unknown {
    const entry = this.#entries.get(id)
    if (entry === undefined) throw new ModuleNotFoundError(id)
    if (entry.kind === 'value') return entry.value
    if (this.#materializing.has(id)) throw new ModuleCycleError(id)
    const factory = entry.factory
    if (factory === undefined) throw new ModuleNotFoundError(id)
    this.#materializing.add(id)
    let exports: Record<string, unknown>
    try {
      exports = factory(this.#require)
    } finally {
      this.#materializing.delete(id)
    }
    this.#entries.set(id, { kind: 'value', value: exports })
    return exports
  }
}

/** Create a loader with the host builtins and no panel bundles registered yet. */
export function createModuleLoader(options: CreateModuleLoaderOptions): PanelModuleLoader {
  return new ModuleLoader(options)
}
