/**
 * Frontend localStorage persistence, keyed by character like the upstream
 * plugin. The sandboxed iframe cannot touch the host origin, so its shim sends
 * the whole table through `storage.set` and the bridge writes it here.
 */
import { logWarn } from '../../services/log.js'

const KEY_PREFIX = 'soulmojito:frontend-storage:'

const keyOf = (character: string): string => `${KEY_PREFIX}${character}`

/** The persisted table a frontend starts from; a corrupt entry reads as empty and is logged. */
export const readFrontendStorage = (character: string): Readonly<Record<string, string>> => {
  const raw = localStorage.getItem(keyOf(character))
  if (raw === null) {
    return {}
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      logWarn('frontend.storage_malformed', { character })
      return {}
    }
    const storage: Record<string, string> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string') {
        storage[key] = value
      }
    }
    return storage
  } catch (cause) {
    logWarn('frontend.storage_unreadable', {
      character,
      message: cause instanceof Error ? cause.message : String(cause),
    })
    return {}
  }
}

/** Replaces the persisted table; a quota failure is surfaced to the card's toast path. */
export const writeFrontendStorage = (character: string, storage: Readonly<Record<string, string>>): void => {
  try {
    localStorage.setItem(keyOf(character), JSON.stringify(storage))
  } catch (cause) {
    logWarn('frontend.storage_write_failed', {
      character,
      message: cause instanceof Error ? cause.message : String(cause),
    })
  }
}

/** Removes every card's persisted frontend localStorage table. */
export const clearAllFrontendLocalStorage = (): void => {
  const keys: string[] = []
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index)
    if (key !== null && key.startsWith(KEY_PREFIX)) {
      keys.push(key)
    }
  }
  for (const key of keys) {
    localStorage.removeItem(key)
  }
}
