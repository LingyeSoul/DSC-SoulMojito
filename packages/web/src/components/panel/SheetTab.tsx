import type { CharacterView } from '@dsc/contracts'
import { useTranslate } from '../../i18n/index.js'
import { openLibrary } from '../library/libraryState.js'
import { Button } from '../base/Button.js'
import { Tag } from '../base/Tag.js'
import { IconPencil16 } from '../base/icons-extra.js'
import styles from './Panel.module.css'

interface FieldProps {
  readonly label: string
  readonly text: string
  readonly testId: string
}

/** One card text: its label, then the text as written, or a quiet note that the card leaves it empty. */
const Field = ({ label, text, testId }: FieldProps) => {
  const t = useTranslate()
  const trimmed = text.trim()
  return (
    <section className={styles.stack} data-testid={testId}>
      <h3 className={styles.fieldLabel}>{label}</h3>
      {trimmed === '' ? (
        <p className={styles.empty}>{t('sheetEmpty')}</p>
      ) : (
        <p className={styles.prose} data-testid={`${testId}-text`}>
          {trimmed}
        </p>
      )}
    </section>
  )
}

/** The card of the character as stored, read-only; the library is where it is edited. */
export const SheetTab = ({ detail }: { readonly detail: CharacterView }) => {
  const t = useTranslate()
  const card = detail.card
  const meta = [
    { label: t('sheetCreator'), value: card.creator },
    { label: t('sheetVersion'), value: card.characterVersion },
  ].filter((entry) => entry.value.trim() !== '')
  return (
    <div className={styles.stack} data-testid="panel-sheet">
      <div className={styles.row}>
        <h2 className={styles.sectionTitle}>{t('sheetTitle')}</h2>
        <Button variant="outlined" size="s" data-testid="sheet-edit" onClick={() => openLibrary('characters')}>
          <IconPencil16 />
          {t('sheetEdit')}
        </Button>
      </div>
      <Field label={t('sheetDescription')} text={card.description} testId="sheet-description" />
      <Field label={t('sheetPersonality')} text={card.personality} testId="sheet-personality" />
      <Field label={t('sheetScenario')} text={card.scenario} testId="sheet-scenario" />
      <Field label={t('sheetExample')} text={card.mesExample} testId="sheet-example" />
      <Field label={t('sheetCreatorNotes')} text={card.creatorNotes} testId="sheet-creator-notes" />
      <Field label={t('sheetSystemPrompt')} text={card.systemPrompt} testId="sheet-system-prompt" />
      <Field label={t('sheetPostHistory')} text={card.postHistoryInstructions} testId="sheet-post-history" />
      {card.tags.length === 0 ? null : (
        <section className={styles.stack}>
          <h3 className={styles.fieldLabel}>{t('sheetTags')}</h3>
          <ul className={styles.tags}>
            {card.tags.map((tag) => (
              <li key={tag}>
                <Tag tone="neutral" onRemove={null}>
                  {tag}
                </Tag>
              </li>
            ))}
          </ul>
        </section>
      )}
      {meta.length === 0
        ? null
        : meta.map((entry) => (
            <div key={entry.label} className={styles.row}>
              <span className={styles.fieldLabel}>{entry.label}</span>
              <span className={styles.recordMeta}>{entry.value}</span>
            </div>
          ))}
    </div>
  )
}
