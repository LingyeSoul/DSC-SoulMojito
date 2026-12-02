import clsx from 'clsx'
import { useRef, useState } from 'react'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import { importCharacterCard, useChatStore } from '../../services/chat/store.js'
import { toAgentProvider, useActiveProvider } from '../../services/provider.js'
import { requestManagementPanel } from '../panel/managementPanelEvent.js'
import { Button } from '../base/Button.js'
import { EmptyState } from '../base/EmptyState.js'
import { Logo } from '../base/Logo.js'
import { IconWarningOutline16 } from '../base/icons.js'
import { IconImport16 } from '../base/icons-extra.js'
import { MobileHeader } from './MobileHeader.js'
import styles from './StartScreen.module.css'

/** First-run screen of a workspace without characters: import a card or create one. */
export const EmptyWorkspace = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const inputRef = useRef<HTMLInputElement>(null)
  const [importing, setImporting] = useState(false)
  const active = useActiveProvider()
  const providerReady = active !== null && toAgentProvider(active) !== null
  void useChatStore((state) => state.ready)

  const onFile = async (file: File): Promise<void> => {
    setImporting(true)
    try {
      await importCharacterCard(file)
    } finally {
      setImporting(false)
    }
  }

  return (
    <section className={styles.screen}>
      {isMobile ? <MobileHeader /> : null}
      <div className={styles.stage}>
        <EmptyState
          icon={<Logo size={32} />}
          title={<h1 className={styles.emptyTitle}>{t('noCharactersTitle')}</h1>}
          description={t('noCharactersBody')}
          actions={
            <div className={styles.actions}>
              <Button
                variant="primary"
                size="l"
                disabled={importing}
                data-testid="import-character-primary"
                onClick={() => inputRef.current?.click()}
              >
                <IconImport16 />
                {t('importCharacter')}
              </Button>
              <Button
                variant="outlined"
                size="l"
                data-testid="empty-create-character"
                onClick={() => requestManagementPanel('characters')}
              >
                {t('createCharacter')}
              </Button>
            </div>
          }
        />
        <input
          ref={inputRef}
          type="file"
          hidden
          accept=".png,.charx,.zip,.json,application/json,image/png"
          data-testid="import-character-primary-input"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) {
              void onFile(file)
            }
          }}
        />
        {providerReady ? null : (
          <aside className={clsx(styles.notice, styles.noticeSpaced)} role="status">
            <span className={styles.noticeIcon} aria-hidden="true">
              <IconWarningOutline16 />
            </span>
            <div className={styles.noticeText}>
              <strong className={styles.noticeTitle}>{t('noProviderTitle')}</strong>
              <p className={styles.noticeBody}>{t('noProviderBody')}</p>
            </div>
            <Button
              variant="outlined"
              size="m"
              className={styles.noticeAction}
              data-testid="open-settings-cta"
              onClick={() => requestManagementPanel('settingsModels')}
            >
              {t('openModelSettings')}
            </Button>
          </aside>
        )}
      </div>
    </section>
  )
}
