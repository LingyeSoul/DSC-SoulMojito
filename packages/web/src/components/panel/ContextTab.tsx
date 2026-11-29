import { useEffect, useState } from 'react'
import type {
  ChatMemoryView,
  ChatVariableValue,
  MvuChangeView,
  MvuJsonValue,
  MvuReceiptStatus,
  MvuReceiptView,
} from '@dsc/contracts'
import { useTranslate } from '../../i18n/index.js'
import type { TranslationKey } from '../../i18n/index.js'
import { retryMvuSettlement, undoMvuSettlement } from '../../services/chat/actions.js'
import { selectActiveChat, useChatStore } from '../../services/chat/state.js'
import { setChatMemories, setChatVariables } from '../../services/chat/store.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { IconPlus16, IconTrash16 } from '../base/icons-extra.js'
import { TextField } from '../base/TextField.js'
import { showToast } from '../base/toastState.js'
import styles from './Panel.module.css'

interface VariableRow {
  readonly key: string
  readonly value: string
}

interface ContextTabProps {
  /** The stored variables; the editor starts from them and is rebuilt whenever the chat changes. */
  readonly variables: Readonly<Record<string, ChatVariableValue>>
  /** The stored memories, in the order they are sent. */
  readonly memories: readonly ChatMemoryView[]
}

const variableRowsOf = (variables: Readonly<Record<string, ChatVariableValue>>): VariableRow[] =>
  Object.entries(variables).map(([key, value]) => ({ key, value: String(value) }))

/** The table's text as the scalar it names: true/false, a finite number, else the text itself. */
const scalarOf = (raw: string): ChatVariableValue => {
  const trimmed = raw.trim()
  if (trimmed === 'true') {
    return true
  }
  if (trimmed === 'false') {
    return false
  }
  if (trimmed !== '' && Number.isFinite(Number(trimmed))) {
    return Number(trimmed)
  }
  return raw
}

const hasBlankName = (rows: readonly VariableRow[]): boolean =>
  rows.some((row) => row.key.trim() === '')

const hasDuplicateNames = (rows: readonly VariableRow[]): boolean =>
  new Set(rows.map((row) => row.key.trim())).size !== rows.length

const EMPTY_RECEIPTS: readonly MvuReceiptView[] = []

const statusKeyOf = (status: MvuReceiptStatus): TranslationKey =>
  status === 'updated'
    ? 'contextMvuUpdated'
    : status === 'failed'
      ? 'contextMvuFailed'
      : 'contextMvuUnchanged'

const formatMvuValue = (value: MvuJsonValue): string => {
  if (typeof value === 'string') {
    return value
  }
  return value === null ? 'null' : JSON.stringify(value)
}

/** Seeding bookkeeping is not a story variable; receipts display only the state it changed. */
const visibleChangesOf = (receipt: MvuReceiptView): readonly MvuChangeView[] =>
  receipt.changes.filter(
    (change) =>
      change.path !== 'initialized_lorebooks' &&
      change.path !== 'previous_stat_data' &&
      !change.path.startsWith('previous_stat_data.')
  )

/** Variables and memories of one chat, edited here and written only when saved. */
export const ContextTab = ({ variables, memories }: ContextTabProps) => {
  const t = useTranslate()
  // The panel is only rendered for the active chat; receipts come from the same
  // stored view as the variables, never from a local optimistic copy.
  const receipts = useChatStore((state) => selectActiveChat(state)?.mvu.receipts ?? EMPTY_RECEIPTS)
  const [rows, setRows] = useState<readonly VariableRow[]>(() => variableRowsOf(variables))
  const [memoryRows, setMemoryRows] = useState<readonly ChatMemoryView[]>(() =>
    memories.map((memory) => ({ ...memory }))
  )
  const [savingVariables, setSavingVariables] = useState(false)
  const [savingMemories, setSavingMemories] = useState(false)
  const [mvuBusy, setMvuBusy] = useState(false)
  const undoableIndex = receipts.findIndex((receipt) => receipt.undoneAt === undefined)

  // The stored chat is the only source of truth: a failed save leaves the draft, a saved one replaces it.
  useEffect(() => {
    setRows(variableRowsOf(variables))
  }, [variables])
  useEffect(() => {
    setMemoryRows(memories.map((memory) => ({ ...memory })))
  }, [memories])

  const variablesDirty = JSON.stringify(rows) !== JSON.stringify(variableRowsOf(variables))
  const variablesInvalid = hasBlankName(rows) || hasDuplicateNames(rows)
  const memoriesDirty = JSON.stringify(memoryRows) !== JSON.stringify(memories)
  const memoriesInvalid = memoryRows.some((memory) => memory.text.trim() === '')

  const saveVariables = async (): Promise<void> => {
    setSavingVariables(true)
    const next: Record<string, ChatVariableValue> = {}
    for (const row of rows) {
      next[row.key.trim()] = scalarOf(row.value)
    }
    if (await setChatVariables(next)) {
      showToast(t('contextSaved'))
    }
    setSavingVariables(false)
  }

  const saveMemories = async (): Promise<void> => {
    setSavingMemories(true)
    if (await setChatMemories(memoryRows)) {
      showToast(t('contextSaved'))
    }
    setSavingMemories(false)
  }

  const setRow = (index: number, patch: Partial<VariableRow>): void =>
    setRows((current) => current.map((row, at) => (at === index ? { ...row, ...patch } : row)))

  const setMemory = (id: string, text: string): void =>
    setMemoryRows((current) => current.map((memory) => (memory.id === id ? { ...memory, text } : memory)))

  const undoLatestSettlement = async (): Promise<void> => {
    setMvuBusy(true)
    if (await undoMvuSettlement()) {
      showToast(t('contextSaved'))
    }
    setMvuBusy(false)
  }

  const retryLatestSettlement = async (): Promise<void> => {
    setMvuBusy(true)
    if (await retryMvuSettlement()) {
      showToast(t('contextSaved'))
    }
    setMvuBusy(false)
  }

  return (
    <div className={styles.stack} data-testid="panel-context">
      <section className={styles.stack}>
        <h2 className={styles.sectionTitle}>{t('contextVariablesTitle')}</h2>
        <p className={styles.empty}>{t('contextVariablesHint')}</p>
        {rows.length === 0 ? <p className={styles.empty}>{t('contextVariablesEmpty')}</p> : null}
        <ul className={styles.stack} data-testid="context-variables">
          {rows.map((row, index) => (
            <li key={`variable-${String(index)}`} className={styles.contextRow} data-testid="context-variable-row">
              <TextField
                value={row.key}
                onChange={(key) => setRow(index, { key })}
                label={t('contextVariableKey')}
                hint={null}
                error={null}
                placeholder="hp"
                type="text"
                name={`context-variable-key-${String(index)}`}
                autoComplete="off"
                disabled={false}
                testId="context-variable-key"
                maxLength={null}
              />
              <TextField
                value={row.value}
                onChange={(value) => setRow(index, { value })}
                label={t('contextVariableValue')}
                hint={null}
                error={null}
                placeholder="12"
                type="text"
                name={`context-variable-value-${String(index)}`}
                autoComplete="off"
                disabled={false}
                testId="context-variable-value"
                maxLength={null}
              />
              <IconButton
                size="xs"
                tone="tertiary"
                icon={<IconTrash16 />}
                tooltip={t('libraryDelete')}
                data-testid="context-variable-remove"
                onClick={() => setRows((current) => current.filter((_entry, at) => at !== index))}
              />
            </li>
          ))}
        </ul>
        {variablesInvalid ? (
          <p className={styles.empty} role="alert">
            {t('contextVariablesError')}
          </p>
        ) : null}
        <div>
          <Button
            variant="outlined"
            size="s"
            data-testid="context-variable-add"
            onClick={() => setRows((current) => [...current, { key: '', value: '' }])}
          >
            <IconPlus16 />
            {t('contextVariableAdd')}
          </Button>
        </div>
        <div className={styles.saveBar}>
          <Button
            variant="primary"
            size="s"
            data-testid="context-variables-save"
            disabled={savingVariables || !variablesDirty || variablesInvalid}
            onClick={() => void saveVariables()}
          >
            {t('contextVariablesSave')}
          </Button>
          {variablesDirty ? <span className={styles.empty}>{t('libraryUnsaved')}</span> : null}
        </div>
      </section>

      <section className={styles.stack} data-testid="context-mvu">
        <h2 className={styles.sectionTitle}>{t('contextMvuTitle')}</h2>
        <p className={styles.empty}>{t('contextMvuHint')}</p>
        <div className={styles.saveBar}>
          <Button
            variant="outlined"
            size="s"
            data-testid="context-mvu-undo"
            disabled={mvuBusy || undoableIndex === -1}
            onClick={() => void undoLatestSettlement()}
          >
            {t('contextMvuUndo')}
          </Button>
          <Button
            variant="outlined"
            size="s"
            data-testid="context-mvu-retry"
            disabled={mvuBusy}
            onClick={() => void retryLatestSettlement()}
          >
            {t('contextMvuRetry')}
          </Button>
        </div>
        {receipts.length === 0 ? <p className={styles.empty}>{t('contextMvuEmpty')}</p> : null}
        <ul className={styles.stack} data-testid="context-mvu-receipts">
          {receipts.map((receipt, receiptIndex) => {
            const changes = visibleChangesOf(receipt)
            return (
              <li
                key={`${receipt.turnKey}-${receipt.at}-${String(receiptIndex)}`}
                className={styles.stack}
                data-testid="context-mvu-receipt"
                data-status={receipt.status}
                data-undone={receipt.undoneAt === undefined ? 'false' : 'true'}
                style={receipt.undoneAt === undefined ? undefined : { opacity: 0.55 }}
              >
                <div className={styles.contextRow}>
                  <strong>{t(statusKeyOf(receipt.status))}</strong>
                  {receipt.undoneAt === undefined ? null : (
                    <span className={styles.empty} data-testid="context-mvu-undone">
                      {t('contextMvuUndone')}
                    </span>
                  )}
                  <span className={styles.empty}>{t('contextMvuTurn', { turn: receipt.turnKey })}</span>
                  <span className={styles.empty}>{receipt.at}</span>
                </div>
                {changes.length === 0 ? <p className={styles.empty}>{t('contextMvuNoChanges')}</p> : null}
                <ul className={styles.stack} data-testid="context-mvu-changes">
                  {changes.map((change, index) => (
                    <li
                      key={`${change.path}-${String(index)}`}
                      className={styles.contextRow}
                      data-testid="context-mvu-change"
                    >
                      <code>{change.path}</code>
                      <span className={styles.empty}>
                        {Object.hasOwn(change, 'before') ? formatMvuValue(change.before ?? null) : '∅'}
                        {' → '}
                        {Object.hasOwn(change, 'after') ? formatMvuValue(change.after ?? null) : '∅'}
                      </span>
                      {change.reason === null ? null : <span className={styles.empty}>{change.reason}</span>}
                    </li>
                  ))}
                </ul>
                {receipt.failures.length === 0 ? null : (
                  <ul className={styles.stack} data-testid="context-mvu-failures">
                    {receipt.failures.map((failure, index) => (
                      <li key={`failure-${String(index)}`} className={styles.empty} role="alert">
                        {failure}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
      </section>

      <section className={styles.stack}>
        <h2 className={styles.sectionTitle}>{t('contextMemoriesTitle')}</h2>
        <p className={styles.empty}>{t('contextMemoriesHint')}</p>
        {memoryRows.length === 0 ? <p className={styles.empty}>{t('contextMemoriesEmpty')}</p> : null}
        <ul className={styles.stack} data-testid="context-memories">
          {memoryRows.map((memory) => (
            <li key={memory.id} className={styles.contextMemoryRow} data-testid="context-memory-row">
              <TextField
                value={memory.text}
                onChange={(text) => setMemory(memory.id, text)}
                label={t('contextMemoryText')}
                hint={null}
                error={memory.text.trim() === '' ? t('contextMemoryRequired') : null}
                placeholder=""
                type="text"
                name={`context-memory-${memory.id}`}
                autoComplete="off"
                disabled={false}
                testId="context-memory-text"
                maxLength={null}
              />
              <IconButton
                size="xs"
                tone="tertiary"
                icon={<IconTrash16 />}
                tooltip={t('libraryDelete')}
                data-testid="context-memory-remove"
                onClick={() => setMemoryRows((current) => current.filter((entry) => entry.id !== memory.id))}
              />
            </li>
          ))}
        </ul>
        <div>
          <Button
            variant="outlined"
            size="s"
            data-testid="context-memory-add"
            onClick={() =>
              setMemoryRows((current) => [
                ...current,
                { id: crypto.randomUUID(), text: '', createdAt: new Date().toISOString() },
              ])
            }
          >
            <IconPlus16 />
            {t('contextMemoryAdd')}
          </Button>
        </div>
        <div className={styles.saveBar}>
          <Button
            variant="primary"
            size="s"
            data-testid="context-memories-save"
            disabled={savingMemories || !memoriesDirty || memoriesInvalid}
            onClick={() => void saveMemories()}
          >
            {t('contextMemoriesSave')}
          </Button>
          {memoriesDirty ? <span className={styles.empty}>{t('libraryUnsaved')}</span> : null}
        </div>
      </section>
    </div>
  )
}