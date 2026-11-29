import type { Locale } from '../services/settings.js'

const formatters = new Map<string, Intl.DateTimeFormat>()

const formatter = (locale: Locale, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => {
  const key = `${locale}:${JSON.stringify(options)}`
  let instance = formatters.get(key)
  if (instance === undefined) {
    instance = new Intl.DateTimeFormat(locale, options)
    formatters.set(key, instance)
  }
  return instance
}

/** "11月28日 21:04" / "Nov 28, 21:04"; an empty or unparsable date reads as empty. */
export const formatChatTime = (iso: string, locale: Locale): string => {
  const time = Date.parse(iso)
  if (iso === '' || Number.isNaN(time)) {
    return ''
  }
  return formatter(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(time)
}

/** "21:04"; an empty or unparsable date reads as empty. */
export const formatClock = (iso: string, locale: Locale): string => {
  const time = Date.parse(iso)
  if (iso === '' || Number.isNaN(time)) {
    return ''
  }
  return formatter(locale, { hour: '2-digit', minute: '2-digit' }).format(time)
}

/** "12.3k" for token counts; numbers below one thousand stay exact. */
export const formatCount = (count: number): string => {
  if (count < 1000) {
    return String(count)
  }
  if (count < 10_000) {
    return `${(count / 1000).toFixed(1).replace(/\.0$/, '')}k`
  }
  return `${Math.round(count / 1000)}k`
}
