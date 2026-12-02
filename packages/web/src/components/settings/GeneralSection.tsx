import { useEffect, useState } from 'react'
import { SegmentedControl, type SegmentOption } from '../base/SegmentedControl.js'
import { TextField } from '../base/TextField.js'
import { Toggle } from '../base/Toggle.js'
import { changeLocale, useTranslate } from '../../i18n/index.js'
import { patchSettings, useChatStore } from '../../services/chat/store.js'
import {
  setAutoExpandReasoning,
  setSendWithEnter,
  setStatusPanelPlacement,
  setThemePreference,
  useSettings,
  type Locale,
  type ThemePreference,
} from '../../services/settings.js'
import { logError } from '../../services/log.js'
import styles from './Settings.module.css'
import { AccentField } from './AccentField.js'

const NAME_MAX_LENGTH = 64

const changeLanguage = (locale: Locale): void => {
  void changeLocale(locale).catch((error: unknown) => {
    logError('i18n.change_failed', { locale }, error)
  })
}

const localeOptions: readonly SegmentOption<Locale>[] = [
  { value: 'zh-CN', label: '简体中文' },
  { value: 'en-US', label: 'English' },
]

/** Appearance, language, the send shortcut and the user's name. */
export const GeneralSection = () => {
  const t = useTranslate()
  const themePreference = useSettings((state) => state.themePreference)
  const locale = useSettings((state) => state.locale)
  const sendWithEnter = useSettings((state) => state.sendWithEnter)
  const autoExpandReasoning = useSettings((state) => state.autoExpandReasoning)
  const statusPanelPlacement = useSettings((state) => state.statusPanelPlacement)
  const userName = useChatStore((state) => state.settings?.userName ?? null)
  const [name, setName] = useState(userName ?? '')
  useEffect(() => setName(userName ?? ''), [userName])

  // The name is saved as it is typed, once it differs from the stored one.
  const commitName = (value: string): void => {
    setName(value)
    const trimmed = value.trim()
    if (trimmed !== '' && trimmed !== userName) {
      void patchSettings({ userName: trimmed })
    }
  }

  return (
    <div className={styles.stack}>
      <h2 className={styles.sectionTitle}>{t('settingsSectionGeneral')}</h2>
      <div className={styles.inline}>
        <span className={styles.inlineLabel}>{t('settingsTheme')}</span>
        <SegmentedControl<ThemePreference>
          options={[
            { value: 'light', label: t('settingsThemeLight') },
            { value: 'dark', label: t('settingsThemeDark') },
            { value: 'system', label: t('settingsThemeSystem') },
          ]}
          value={themePreference}
          onChange={setThemePreference}
          ariaLabel={t('settingsTheme')}
          size="m"
          disabled={false}
          fill={false}
        />
      </div>
      <AccentField />
      <div className={styles.inline}>
        <span className={styles.inlineLabel}>{t('settingsLanguage')}</span>
        <SegmentedControl<Locale>
          options={localeOptions}
          value={locale}
          onChange={changeLanguage}
          ariaLabel={t('settingsLanguage')}
          size="m"
          disabled={false}
          fill={false}
        />
      </div>
      <hr className={styles.divider} />
      <Toggle
        checked={sendWithEnter}
        onChange={setSendWithEnter}
        label={t('settingsSendWithEnter')}
        description={t('settingsSendWithEnterHint')}
        disabled={false}
        testId="setting-send-with-enter"
      />
      <Toggle
        checked={autoExpandReasoning}
        onChange={setAutoExpandReasoning}
        label={t('settingsAutoExpandReasoning')}
        description={t('settingsAutoExpandReasoningHint')}
        disabled={false}
        testId="setting-auto-expand-reasoning"
      />
      <Toggle
        checked={statusPanelPlacement === 'side'}
        onChange={(inSidePanel) => setStatusPanelPlacement(inSidePanel ? 'side' : 'chat')}
        label={t('settingsStatusPanelSide')}
        description={t('settingsStatusPanelSideHint')}
        disabled={false}
        testId="setting-status-panel-side"
      />
      <TextField
        value={name}
        onChange={commitName}
        label={t('settingsUserName')}
        hint={t('settingsUserNameHint')}
        error={null}
        placeholder=""
        type="text"
        name="userName"
        autoComplete="off"
        disabled={false}
        testId="setting-user-name"
        maxLength={NAME_MAX_LENGTH}
      />
    </div>
  )
}
