/**
 * Locale service for panel bundles.
 *
 * DSH hands every panel a `ctx.locale` face: bundles register their dictionaries
 * once, bind a namespace to a translate function, and the shell drives the
 * active language. The chat-demo shell already has `i18n/` for its own copy, so
 * this service only translates panel-owned namespaces; it never keeps a second
 * language preference of its own.
 */

/** Languages a panel dictionary may provide. */
export type PanelLanguage = 'zh' | 'en'

/** One namespace's dictionaries. Both languages are required by the DSH contract. */
export interface PanelLocaleDictionaries {
  readonly zh: Readonly<Record<string, string>>
  readonly en: Readonly<Record<string, string>>
}

/** The shell side of the locale service: current language plus change notifications. */
export interface PanelLocaleHost {
  readonly getLanguage: () => PanelLanguage
  readonly subscribe: (listener: () => void) => () => void
}

/** The subset of `ctx.locale` a panel bundle consumes. */
export interface PanelLocaleService {
  /** Register a namespace; returns a disposer that removes it. */
  readonly register: (namespace: string, dictionaries: PanelLocaleDictionaries) => () => void
  /** Bind a namespace to a translate function; unknown keys fall back to the key. */
  readonly bind: (
    namespace: string
  ) => (key: string, params?: Readonly<Record<string, unknown>>) => string
  /** Subscribe to language or dictionary changes; returns an unsubscribe. */
  readonly subscribe: (listener: () => void) => () => void
  /** Revision grows on every language or dictionary change. */
  readonly getSnapshot: () => number
}

const fill = (template: string, params: Readonly<Record<string, unknown>> | undefined): string => {
  if (params === undefined) {
    return template
  }
  return template.replace(/\{(\w+)\}/g, (placeholder, name: string) => {
    const value = params[name]
    return typeof value === 'string' || typeof value === 'number' ? String(value) : placeholder
  })
}

/** Create a locale service for one shell. */
export const createLocaleService = (host: PanelLocaleHost): PanelLocaleService => {
  const dictionaries = new Map<string, PanelLocaleDictionaries>()
  const listeners = new Set<() => void>()
  let revision = 0

  const notify = (): void => {
    revision += 1
    for (const listener of [...listeners]) listener()
  }

  host.subscribe(notify)

  return {
    register: (namespace, entries) => {
      dictionaries.set(namespace, entries)
      notify()
      return () => {
        if (dictionaries.get(namespace) === entries) {
          dictionaries.delete(namespace)
          notify()
        }
      }
    },
    bind: (namespace) => (key, params) => {
      const entries = dictionaries.get(namespace)
      if (entries === undefined) {
        return key
      }
      const dictionary = host.getLanguage() === 'zh' ? entries.zh : entries.en
      return fill(dictionary[key] ?? entries.en[key] ?? key, params)
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => revision,
  }
}
