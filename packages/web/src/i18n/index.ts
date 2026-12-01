import type { Locale } from '../services/settings.js'
import { setLocale, useSettings } from '../services/settings.js'
import type { zh } from './zh.js'

export type TranslationKey = keyof typeof zh
export type TranslationParams = Record<string, string | number>
export type Translate = (key: TranslationKey, params?: TranslationParams) => string
export type TranslationMessage = { key: TranslationKey; params?: TranslationParams }
/** 带文字链接的提示：link 跟在正文后，在新窗口打开；type 为 error 时前面带错误图标 */
export type LinkedMessage = TranslationMessage & {
  type?: 'error'
  link?: { key: TranslationKey; href: string }
}

type Messages = Record<TranslationKey, string>

const createTranslate =
  (messages: Messages): Translate =>
  (key, params) =>
    messages[key].replace(/\{(\w+)\}/g, (placeholder, name: string) => {
      const value = params?.[name]
      return typeof value === 'string' || typeof value === 'number' ? String(value) : placeholder
    })

const messages: Partial<Record<Locale, Messages>> = {}
const translators: Partial<Record<Locale, Translate>> = {}
const pending = new Map<Locale, Promise<void>>()

const loaders: Record<Locale, () => Promise<Messages>> = {
  'zh-CN': async () => (await import('./zh.js')).zh,
  'en-US': async () => (await import('./en.js')).en,
}

/**
 * Loads one locale dictionary. The active locale is loaded before the app renders;
 * the other language is fetched only when the reader switches to it.
 */
export const ensureLocale = (locale: Locale): Promise<void> => {
  if (messages[locale] !== undefined) {
    return Promise.resolve()
  }
  const existing = pending.get(locale)
  if (existing !== undefined) {
    return existing
  }
  const promise = loaders[locale]().then(
    (dictionary) => {
      messages[locale] = dictionary
      translators[locale] = createTranslate(dictionary)
      pending.delete(locale)
    },
    (error: unknown) => {
      pending.delete(locale)
      throw new Error(`Failed to load translations for locale "${locale}"`, { cause: error })
    }
  )
  pending.set(locale, promise)
  return promise
}

const translateFor = (locale: Locale): Translate => {
  const translator = translators[locale]
  if (translator === undefined) {
    throw new Error(`Translations for locale "${locale}" are not loaded; call ensureLocale first`)
  }
  return translator
}

/** 组件订阅语言变化；普通函数在调用时读取当前语言。 */
export const useTranslate = (): Translate => {
  const locale = useSettings((state) => state.locale)
  return translateFor(locale)
}

export const translate = (key: TranslationKey, params?: TranslationParams): string =>
  translateFor(useSettings.getState().locale)(key, params)

/** Switches the interface language once its dictionary is available. */
export const changeLocale = async (locale: Locale): Promise<void> => {
  await ensureLocale(locale)
  setLocale(locale)
}

export const isTranslationKey = (key: unknown): key is TranslationKey => {
  const dictionary = messages[useSettings.getState().locale]
  return typeof key === 'string' && dictionary !== undefined && Object.hasOwn(dictionary, key)
}
