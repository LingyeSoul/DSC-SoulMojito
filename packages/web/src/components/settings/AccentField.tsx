import clsx from 'clsx'
import type { CSSProperties } from 'react'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import { ACCENT_PRESETS, setAccentColor, useSettings } from '../../services/settings.js'
import focus from '../base/focusRing.module.css'
import styles from './Settings.module.css'

const swatchStyle = (color: string): CSSProperties => ({ '--swatch-color': color }) as CSSProperties

/** The accent picker: five presets and a native colour input for anything else. */
export const AccentField = () => {
  const t = useTranslate()
  const accentColor = useSettings((state) => state.accentColor)

  return (
    <div className={styles.accentBlock} data-testid="setting-accent">
      <div className={styles.inlineText}>
        <span className={styles.inlineLabel}>{t('settingsAccent')}</span>
        <span className={styles.inlineHint}>{t('settingsAccentHint')}</span>
      </div>
      <div className={styles.swatches} role="group" aria-label={t('settingsAccent')}>
        {ACCENT_PRESETS.map((preset) => {
          const selected = preset.color === accentColor
          const label = t(preset.key as TranslationKey)
          return (
            <button
              key={preset.key}
              type="button"
              aria-pressed={selected}
              aria-label={label}
              title={label}
              data-testid={`setting-accent-${preset.key}`}
              className={clsx(styles.swatch, focus.ring)}
              style={swatchStyle(preset.color)}
              onClick={() => setAccentColor(preset.color)}
            />
          )
        })}
        <label className={styles.custom} title={t('settingsAccentCustom')}>
          <input
            type="color"
            className={styles.colorInput}
            value={accentColor}
            aria-label={t('settingsAccentCustom')}
            data-testid="setting-accent-custom"
            onChange={(event) => setAccentColor(event.currentTarget.value)}
          />
          <span className={styles.customText} aria-hidden="true">
            {t('settingsAccentCustom')}
          </span>
        </label>
      </div>
    </div>
  )
}