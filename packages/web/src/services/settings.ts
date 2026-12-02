import { create } from 'zustand'

export type Locale = 'zh-CN' | 'en-US'

/** Theme preference; follows the system unless the user picks one */
export type ThemePreference = 'light' | 'dark' | 'system'

/** Where the chat status panel lives: above the transcript, or as the side panel's second tab. */
export type StatusPanelPlacement = 'chat' | 'side'

/** The accent presets; the saved value is always a plain #rrggbb string, custom included. */
export const ACCENT_PRESETS = [
  { key: 'accentMint', color: '#1d7657' },
  { key: 'accentTide', color: '#2f6fed' },
  { key: 'accentIris', color: '#7c5cff' },
  { key: 'accentRose', color: '#c2436b' },
  { key: 'accentAmber', color: '#b8721f' },
] as const

const ACCENT_HEX = /^#[0-9a-f]{6}$/i

export const isAccentColor = (value: string): boolean => ACCENT_HEX.test(value)

/** Device-level preferences kept in local storage: language, theme, sidebar, status placement */
interface Settings {
  readonly locale: Locale
  readonly themePreference: ThemePreference
  readonly accentColor: string
  readonly siderCollapsed: boolean
  readonly sendWithEnter: boolean
  /** Open every reasoning block as it appears, instead of leaving it folded. */
  readonly autoExpandReasoning: boolean
  /** Where the MVU status panel is shown. */
  readonly statusPanelPlacement: StatusPanelPlacement
  /** True once the user has accepted the current pre-use disclaimer. */
  readonly disclaimerAccepted: boolean
}

/** Bump this when the disclaimer text changes so it is shown again. */
const DISCLAIMER_VERSION = '1'

const KEYS = {
  locale: 'chat-demo:locale',
  themePreference: 'chat-demo:theme-preference',
  accentColor: 'soulmojito:accent-color',
  siderCollapsed: 'chat-demo:sider-collapsed',
  sendWithEnter: 'soulmojito:send-with-enter',
  autoExpandReasoning: 'soulmojito:auto-expand-reasoning',
  statusPanelPlacement: 'soulmojito:status-panel-placement',
  disclaimerVersion: 'soulmojito:disclaimer-version',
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

const initialAccentColor = (): string => {
  const saved = read(KEYS.accentColor)
  return saved !== null && isAccentColor(saved) ? saved : ACCENT_PRESETS[0].color
}

const initialStatusPanelPlacement = (): StatusPanelPlacement =>
  read(KEYS.statusPanelPlacement) === 'chat' ? 'chat' : 'side'

export const useSettings = create<Settings>(() => ({
  locale: initialLocale(),
  themePreference: initialThemePreference(),
  accentColor: initialAccentColor(),
  siderCollapsed: read(KEYS.siderCollapsed) === 'true',
  sendWithEnter: read(KEYS.sendWithEnter) !== 'false',
  autoExpandReasoning: read(KEYS.autoExpandReasoning) === 'true',
  statusPanelPlacement: initialStatusPanelPlacement(),
  disclaimerAccepted: read(KEYS.disclaimerVersion) === DISCLAIMER_VERSION,
}))

export const setLocale = (locale: Locale): void => {
  write(KEYS.locale, locale)
  useSettings.setState({ locale })
}

export const setThemePreference = (themePreference: ThemePreference): void => {
  write(KEYS.themePreference, themePreference)
  useSettings.setState({ themePreference })
}

export const setAccentColor = (accentColor: string): void => {
  if (!isAccentColor(accentColor)) {
    throw new Error(`Invalid accent color "${accentColor}": expected a #rrggbb value`)
  }
  const normalized = accentColor.toLowerCase()
  write(KEYS.accentColor, normalized)
  useSettings.setState({ accentColor: normalized })
}

export const setSiderCollapsed = (siderCollapsed: boolean): void => {
  write(KEYS.siderCollapsed, String(siderCollapsed))
  useSettings.setState({ siderCollapsed })
}

export const setSendWithEnter = (sendWithEnter: boolean): void => {
  write(KEYS.sendWithEnter, String(sendWithEnter))
  useSettings.setState({ sendWithEnter })
}

export const setAutoExpandReasoning = (autoExpandReasoning: boolean): void => {
  write(KEYS.autoExpandReasoning, String(autoExpandReasoning))
  useSettings.setState({ autoExpandReasoning })
}

export const setStatusPanelPlacement = (statusPanelPlacement: StatusPanelPlacement): void => {
  write(KEYS.statusPanelPlacement, statusPanelPlacement)
  useSettings.setState({ statusPanelPlacement })
}

/** Remembers the accepted disclaimer across reloads; bumping its version shows it again. */
export const acceptDisclaimer = (): void => {
  write(KEYS.disclaimerVersion, DISCLAIMER_VERSION)
  useSettings.setState({ disclaimerAccepted: true })
}
