import { useEffect, useState } from 'react'
import clsx from 'clsx'
import type { ChatView, DataBankHitView } from '@dsc/contracts'
import { useAsyncValue } from '../../app/useAsyncValue.js'
import { useTranslate } from '../../i18n/index.js'
import {
  listDataBankFiles,
  searchDataBankFiles,
  setChatDataBankFiles,
} from '../../services/dataBank.js'
import { formatBytes } from '../../utils/format.js'
import { Button } from '../base/Button.js'
import { DataBankHits } from '../dataBank/DataBankHits.js'
import { LoadStatus } from '../base/LoadStatus.js'
import { SearchField } from '../base/SearchField.js'
import { Spinner } from '../base/Spinner.js'
import { showToast } from '../base/toastState.js'
import styles from './Panel.module.css'

interface DataBankTabProps {
  /** The chat as stored; `dataBankIds` is what this tab edits and what a save replaces. */
  readonly chat: ChatView
}

/**
 * The data bank files one chat attaches. Ticking edits a draft; saving sends
 * the whole id list and the stored chat it returns becomes the new state, so a
 * failed write never looks attached. The search covers only saved attachments.
 */
export const DataBankTab = ({ chat }: DataBankTabProps) => {
  const t = useTranslate()
  const stored = useAsyncValue(listDataBankFiles, 'dataBank')
  const [selected, setSelected] = useState<readonly string[]>(() => [...chat.dataBankIds])
  const [saving, setSaving] = useState(false)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<readonly DataBankHitView[]>([])
  const [searching, setSearching] = useState(false)
  const attachedKey = chat.dataBankIds.join('\u0000')

  // The stored chat is the only source of truth: a saved write replaces the draft.
  useEffect(() => {
    setSelected([...chat.dataBankIds])
  }, [chat.dataBankIds])

  // A chat-scope search reads the stored attachments; the list changing re-runs it.
  useEffect(() => {
    const trimmed = query.trim()
    if (trimmed === '') {
      setHits([])
      setSearching(false)
      return
    }
    let active = true
    setHits([])
    setSearching(true)
    const timer = window.setTimeout(() => {
      searchDataBankFiles(trimmed, 'chat', { character: chat.character, chatId: chat.chatId }).then(
        (found) => {
          if (active) {
            setHits(found.hits)
            setSearching(false)
          }
        },
        () => {
          if (active) {
            setHits([])
            setSearching(false)
          }
        }
      )
    }, 250)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [query, attachedKey, chat.character, chat.chatId])

  const dirty = JSON.stringify(selected) !== JSON.stringify(chat.dataBankIds)

  const toggle = (id: string): void =>
    setSelected((current) =>
      current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]
    )

  const save = async (): Promise<void> => {
    setSaving(true)
    const saved = await setChatDataBankFiles(
      { character: chat.character, chatId: chat.chatId },
      selected
    )
    setSaving(false)
    if (saved) {
      showToast(t('dataBankAttachSaved'))
    }
  }

  return (
    <div
      className={styles.stack}
      data-testid="panel-data-bank"
      data-saving={saving ? 'true' : 'false'}
    >
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h2 className={styles.sectionTitle}>{t('dataBankAttachTitle')}</h2>
          <span
            className={clsx(styles.countPill, selected.length > 0 && styles.accentPill)}
            data-testid="data-bank-attach-count"
          >
            {t('dataBankAttachCount', { count: selected.length })}
          </span>
        </div>
        {/* What an attachment does on a generation, stated before anything is ticked. */}
        <p className={styles.empty} data-testid="data-bank-attach-hint">
          {t('dataBankAttachHint')}
        </p>
        {chat.dataBankIds.length === 0 ? (
          <p className={styles.statusNotice} data-testid="data-bank-attach-none">
            {t('dataBankAttachNone')}
          </p>
        ) : null}
        {stored.value === null ? (
          <LoadStatus error={stored.error} onRetry={stored.reload} />
        ) : stored.value.length === 0 ? (
          <p className={styles.empty}>{t('dataBankAttachEmpty')}</p>
        ) : (
          <ul className={styles.attachList} data-testid="data-bank-attach-list">
            {stored.value.map((file) => (
              <li key={file.id}>
                <label className={styles.attachOption} data-testid="data-bank-attach-row">
                  <input
                    type="checkbox"
                    className={styles.attachCheckbox}
                    data-testid="data-bank-attach-checkbox"
                    checked={selected.includes(file.id)}
                    disabled={saving}
                    onChange={() => toggle(file.id)}
                  />
                  <span className={styles.attachText}>
                    <span className={styles.attachName}>{file.name}</span>
                    <span className={styles.attachMeta}>
                      {formatBytes(file.size)} · {t('dataBankChunks', { count: file.chunks })}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
        <div className={styles.cardFooter}>
          <div className={styles.actionsInline}>
            <Button
              variant="primary"
              size="s"
              data-testid="data-bank-attach-save"
              disabled={saving || !dirty}
              onClick={() => void save()}
            >
              {t('dataBankAttachSave')}
            </Button>
            {dirty ? (
              <Button
                variant="outlined"
                size="s"
                disabled={saving}
                onClick={() => setSelected([...chat.dataBankIds])}
              >
                {t('panelReset')}
              </Button>
            ) : null}
          </div>
          {dirty ? <span className={styles.dirtyBadge}>{t('libraryUnsaved')}</span> : null}
        </div>
      </section>

      <section className={styles.card}>
        <h2 className={styles.sectionTitle}>{t('dataBankAttachSearchTitle')}</h2>
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder={t('dataBankAttachSearchPlaceholder')}
          ariaLabel={t('dataBankAttachSearchTitle')}
          testId="data-bank-attach-search"
        />
        {searching ? <Spinner size={16} label={t('loading')} /> : null}
        {searching ? null : (
          <DataBankHits
            hits={hits}
            emptyText={query.trim() === '' ? null : t('dataBankAttachNoHits')}
            listTestId="data-bank-attach-hits"
            itemTestId="data-bank-attach-hit"
          />
        )}
      </section>
    </div>
  )
}
