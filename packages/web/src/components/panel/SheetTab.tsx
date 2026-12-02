import { useState } from 'react'
import type { CharacterView } from '@dsc/contracts'
import { useTranslate } from '../../i18n/index.js'
import { requestManagementPanel } from './managementPanelEvent.js'
import { Button } from '../base/Button.js'
import { Collapsible } from '../base/Collapsible.js'
import { Tag } from '../base/Tag.js'
import { IconPencil16 } from '../base/icons-extra.js'
import { CopyAction } from './CopyAction.js'
import styles from './Panel.module.css'

const COLLAPSE_CHAR_THRESHOLD = 260
const COLLAPSE_LINE_THRESHOLD = 5

interface FieldEntry {
  readonly label: string
  readonly text: string
  readonly testId: string
  readonly defaultExpanded: boolean
}

const isLongText = (text: string): boolean =>
  text.length > COLLAPSE_CHAR_THRESHOLD || text.split('\n').length > COLLAPSE_LINE_THRESHOLD

/** One populated card field: glass card with copy button and clamp toggle for long blocks. */
const PopulatedField = ({ label, text, testId, defaultExpanded }: FieldEntry) => {
  const t = useTranslate()
  const [expanded, setExpanded] = useState(defaultExpanded)
  const trimmed = text.trim()
  const long = isLongText(trimmed)
  return (
    <section className={styles.card} data-testid={testId}>
      <div className={styles.cardHeader}>
        <h3 className={styles.fieldLabel}>{label}</h3>
        <div className={styles.actionsInline}>
          {long ? (
            <button
              type="button"
              className={styles.textAction}
              onClick={() => setExpanded((current) => !current)}
            >
              {expanded ? t('panelShowLess') : t('panelShowMore')}
            </button>
          ) : null}
          <CopyAction text={trimmed} ariaLabel={`${t('panelCopy')} ${label}`} />
        </div>
      </div>
      <p
        className={`${styles.prose} ${long && !expanded ? styles.proseClamped : ''}`}
        data-testid={`${testId}-text`}
      >
        {trimmed}
      </p>
    </section>
  )
}

/** The card of the character as stored, read-only; the library is where it is edited. */
export const SheetTab = ({ detail }: { readonly detail: CharacterView }) => {
  const t = useTranslate()
  const [showEmpty, setShowEmpty] = useState(false)
  const card = detail.card

  const fields: readonly FieldEntry[] = [
    { label: t('sheetDescription'), text: card.description, testId: 'sheet-description', defaultExpanded: true },
    { label: t('sheetPersonality'), text: card.personality, testId: 'sheet-personality', defaultExpanded: true },
    { label: t('sheetScenario'), text: card.scenario, testId: 'sheet-scenario', defaultExpanded: true },
    { label: t('sheetExample'), text: card.mesExample, testId: 'sheet-example', defaultExpanded: false },
    { label: t('sheetCreatorNotes'), text: card.creatorNotes, testId: 'sheet-creator-notes', defaultExpanded: false },
    { label: t('sheetSystemPrompt'), text: card.systemPrompt, testId: 'sheet-system-prompt', defaultExpanded: false },
    { label: t('sheetPostHistory'), text: card.postHistoryInstructions, testId: 'sheet-post-history', defaultExpanded: false },
  ]

  const populated = fields.filter((entry) => entry.text.trim() !== '')
  const empty = fields.filter((entry) => entry.text.trim() === '')

  const meta = [
    { label: t('sheetCreator'), value: card.creator },
    { label: t('sheetVersion'), value: card.characterVersion },
  ].filter((entry) => entry.value.trim() !== '')

  return (
    <div className={styles.stack} data-testid="panel-sheet">
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h2 className={styles.sectionTitle}>{card.name.trim() || t('sheetTitle')}</h2>
          <Button variant="outlined" size="s" data-testid="sheet-edit" onClick={() => requestManagementPanel('characters')}>
            <IconPencil16 />
            {t('sheetEdit')}
          </Button>
        </div>
        {card.tags.length === 0 ? null : (
          <ul className={styles.tags}>
            {card.tags.map((tag) => (
              <li key={tag}>
                <Tag tone="neutral" onRemove={null}>
                  {tag}
                </Tag>
              </li>
            ))}
          </ul>
        )}
        {meta.length === 0 ? null : (
          <div className={styles.metaGrid}>
            {meta.map((entry) => (
              <div key={entry.label} className={styles.row}>
                <span className={styles.fieldLabel}>{entry.label}</span>
                <span className={styles.recordMeta}>{entry.value}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      {populated.map((entry) => (
        <PopulatedField key={entry.testId} {...entry} />
      ))}

      {empty.length === 0 ? null : (
        <section className={styles.card}>
          <Collapsible
            summary={<span className={styles.fieldLabel}>{t('sheetEmptyFields', { count: empty.length })}</span>}
            open={showEmpty}
            onOpenChange={setShowEmpty}
            testId={null}
          >
            <div className={styles.stackTight}>
              {empty.map((entry) => (
                <div key={entry.testId} className={styles.row} data-testid={entry.testId}>
                  <span className={styles.fieldLabel}>{entry.label}</span>
                  <span className={styles.empty}>{t('sheetEmpty')}</span>
                </div>
              ))}
            </div>
          </Collapsible>
        </section>
      )}
    </div>
  )
}
