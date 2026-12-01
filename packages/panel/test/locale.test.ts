import { describe, expect, it } from 'vitest'
import { createLocaleService } from '../src/locale.js'

describe('createLocaleService', () => {
  it('translates a registered namespace in the shell language', () => {
    let language: 'zh' | 'en' = 'zh'
    const service = createLocaleService({
      getLanguage: () => language,
      subscribe: () => () => undefined,
    })
    service.register('panel', { zh: { hello: '你好 {name}' }, en: { hello: 'Hello {name}' } })
    expect(service.bind('panel')('hello', { name: 'Mio' })).toBe('你好 Mio')
    language = 'en'
    expect(service.bind('panel')('hello', { name: 'Mio' })).toBe('Hello Mio')
  })

  it('falls back to English, then to the key', () => {
    const service = createLocaleService({
      getLanguage: () => 'zh',
      subscribe: () => () => undefined,
    })
    service.register('panel', { zh: {}, en: { only: 'English only' } })
    expect(service.bind('panel')('only')).toBe('English only')
    expect(service.bind('panel')('missing')).toBe('missing')
    expect(service.bind('unknown')('missing')).toBe('missing')
  })

  it('bumps the revision on registration, unregistration and language changes', () => {
    let notifyLanguage = (): void => undefined
    const service = createLocaleService({
      getLanguage: () => 'zh',
      subscribe: (listener) => {
        notifyLanguage = listener
        return () => undefined
      },
    })
    const start = service.getSnapshot()
    const dispose = service.register('panel', { zh: {}, en: {} })
    expect(service.getSnapshot()).toBe(start + 1)
    notifyLanguage()
    expect(service.getSnapshot()).toBe(start + 2)
    dispose()
    expect(service.getSnapshot()).toBe(start + 3)
    expect(service.bind('panel')('key')).toBe('key')
  })
})
