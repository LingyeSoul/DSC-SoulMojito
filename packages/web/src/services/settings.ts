import { create } from 'zustand'

export type Locale = 'zh-CN' | 'en-US'

/** Theme preference; follows the system unless the user picks one */
export type ThemePreference = 'light' | 'dark' | 'system'

/** Device-level preferences kept in local storage: language, theme, sidebar, send shortcut */
interface Settings {
  readonly locale: Locale
  readonly themePreference: ThemePreference
  readonly siderCollapsed: boolean
  readonly sendWithEnter: boolean
}

const KEYS = {
  locale: 'chat-demo:locale',
  themePreference: 'chat-demo:theme-preference',
  siderCollapsed: 'chat-demo:sider-collapsed',
  sendWithEnter: 'soulmojito:send-with-enter',
} as const

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key)
  } catch {
    // Storage can be unavailable (private mode, quota); the setting then lives in memory.
    return null
  }
}

const write = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Not writable: keep the in-memory value for this session.
  }
}

/** The default interface language follows the browser language, not a language saved in the app. */
export const isChineseBrowser = (): boolean =>
  (typeof navigator === 'undefined' ? 'zh' : navigator.language).toLowerCase().startsWith('zh')

const initialLocale = (): Locale => {
  const saved = read(KEYS.locale)
  return saved === 'zh-CN' || saved === 'en-US' ? saved : isChineseBrowser() ? 'zh-CN' : 'en-US'
}

const initialThemePreference = (): ThemePreference => {
  const saved = read(KEYS.themePreference)
  return saved === 'light' || saved === 'dark' ? saved : 'system'
}

export const useSettings = create<Settings>(() => ({
  locale: initialLocale(),
  themePreference: initialThemePreference(),
  siderCollapsed: read(KEYS.siderCollapsed) === 'true',
  sendWithEnter: read(KEYS.sendWithEnter) !== 'false',
}))

export const setLocale = (locale: Locale): void => {
  write(KEYS.locale, locale)
  useSettings.setState({ locale })
}

export const setThemePreference = (themePreference: ThemePreference): void => {
  write(KEYS.themePreference, themePreference)
  useSettings.setState({ themePreference })
}

export const setSiderCollapsed = (siderCollapsed: boolean): void => {
  write(KEYS.siderCollapsed, String(siderCollapsed))
  useSettings.setState({ siderCollapsed })
}

export const setSendWithEnter = (sendWithEnter: boolean): void => {
  write(KEYS.sendWithEnter, String(sendWithEnter))
  useSettings.setState({ sendWithEnter })
}
