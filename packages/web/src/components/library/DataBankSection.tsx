import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import type { DataBankHitView, DataBankSummaryView } from '@dsc/contracts'
import { useAsyncValue } from '../../app/useAsyncValue.js'
import { useTranslate } from '../../i18n/index.js'
import {
  DATA_BANK_LIMIT_LABEL,
  importDataBankFile,
  listDataBankFiles,
  removeDataBankFile,
  searchDataBankFiles,
} from '../../services/dataBank.js'
import { formatBytes, formatDate } from '../../utils/format.js'
import { Button } from '../base/Button.js'
import { ConfirmDialog } from '../base/ConfirmDialog.js'
import { DataBankHits } from '../dataBank/DataBankHits.js'
import { EmptyState } from '../base/EmptyState.js'
import { IconButton } from '../base/IconButton.js'
import { IconDatabase16, IconImport16, IconTrash16 } from '../base/icons-extra.js'
import { LoadStatus } from '../base/LoadStatus.js'
import { SearchField } from '../base/SearchField.js'
import { showToast } from '../base/toastState.js'
import styles from './Library.module.css'

/** The row's second line: size, searchable chunks and the date it was stored. */
const metaOf = (file: DataBankSummaryView, chunksLabel: string): string => {
  const date = formatDate(file.createdAt)
  const parts = [formatBytes(file.size), chunksLabel]
  return date === null ? parts.join(' · ') : [...parts, date].join(' · ')
}

/**
 * Stored reference text files: import, list, delete and search. A chat attaches
 * the rows it needs in its side panel; this section manages the whole bank.
 */
export const DataBankSection = () => {
  const t = useTranslate()
  const stored = useAsyncValue(listDataBankFiles, 'dataBank')
  const importRef = useRef<HTMLInputElement>(null)
  const [importing, setImporting] = useState(false)
  const [deleting, setDeleting] = useState<DataBankSummaryView | null>(null)
  const [deletingBusy, setDeletingBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<readonly DataBankHitView[]>([])
  const [searching, setSearching] = useState(false)
  const reload = stored.reload

  // A search runs shortly after typing stops; an answer for an older query never replaces a newer one.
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
      searchDataBankFiles(trimmed, 'all', null).then(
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
  }, [query])

  if (stored.value === null) {
    return <LoadStatus error={stored.error} onRetry={reload} />
  }
  const files = stored.value

  const onPick = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (file === undefined) {
      return
    }
    setImporting(true)
    void importDataBankFile(file)
      .then(
        (result) => {
          reload()
          showToast(t('dataBankImported', { name: result.file.name }))
        },
        () => undefined
      )
      .finally(() => setImporting(false))
  }

  const remove = async (): Promise<void> => {
    if (deleting === null) {
      return
    }
    setDeletingBusy(true)
    try {
      await removeDataBankFile(deleting.id)
      reload()
    } catch {
      // The service reported the failure with its cause.
    } finally {
      setDeletingBusy(false)
      setDeleting(null)
    }
  }

  return (
    <div className={styles.stack} data-testid="data-bank">
      <div className={styles.toolbar}>
        <h2 className={styles.sectionTitle}>{t('librarySectionDataBank')}</h2>
        <span className={styles.toolbarSpacer} />
        <Button
          variant="outlined"
          size="s"
          data-testid="data-bank-import"
          disabled={importing}
          onClick={() => importRef.current?.click()}
        >
          <IconImport16 />
          {t('libraryImport')}
        </Button>
        <input
          ref={importRef}
          type="file"
          hidden
          accept=".txt,.md,.json,.csv,text/plain,text/markdown,application/json,text/csv"
          data-testid="data-bank-import-input"
          onChange={onPick}
        />
      </div>
      {/* The runtime's own limits, stated before a pick is made: one file, four text types, no binary. */}
      <p className={styles.hint} data-testid="data-bank-limit">
        {t('dataBankLimitHint', { limit: DATA_BANK_LIMIT_LABEL })}
      </p>
      <SearchField
        value={query}
        onChange={setQuery}
        placeholder={t('dataBankSearchPlaceholder')}
        ariaLabel={t('librarySectionDataBank')}
        testId="data-bank-search"
      />
      {searching ? <p className={styles.hint}>{t('loading')}</p> : null}
      {searching ? null : (
        <DataBankHits
          hits={hits}
          emptyText={query.trim() === '' ? null : t('dataBankNoHits')}
          listTestId="data-bank-hits"
          itemTestId="data-bank-hit"
        />
      )}
      {files.length === 0 ? (
        <EmptyState
          icon={<IconDatabase16 />}
          title={t('libraryEmptyTitle')}
          description={t('dataBankEmpty')}
          actions={null}
        />
      ) : (
        <ul className={styles.list}>
          {files.map((file) => (
            <li key={file.id} className={styles.row} data-testid="data-bank-file">
              <div className={styles.rowText}>
                <span className={styles.labelWithTag}>
                  <IconDatabase16 />
                  <span className={styles.rowLabel} data-testid="data-bank-file-name">
                    {file.name}
                  </span>
                </span>
                <span className={styles.rowHint}>
                  {metaOf(file, t('dataBankChunks', { count: file.chunks }))}
                </span>
              </div>
              <div className={styles.rowActions}>
                <IconButton
                  size="xs"
                  tone="tertiary"
                  icon={<IconTrash16 />}
                  tooltip={t('libraryDelete')}
                  data-testid="data-bank-file-delete"
                  onClick={() => setDeleting(file)}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={deleting !== null}
        title={t('libraryDeleteTitle', { name: deleting?.name ?? '' })}
        description={t('dataBankDeleteBody')}
        confirmLabel={t('delete')}
        cancelLabel={t('cancel')}
        tone="danger"
        busy={deletingBusy}
        onConfirm={() => void remove()}
        onCancel={() => setDeleting(null)}
      />
    </div>
  )
}
