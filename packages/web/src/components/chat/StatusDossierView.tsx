import type {
  StatusCycle,
  StatusDossier,
  StatusField,
  StatusGauge,
  StatusSection,
} from './statusDossier.js'
import { ProgressBar } from '../base/ProgressBar.js'
import styles from './StatusPanel.module.css'

const TICK_LIMIT = 60

const formatNumber = (value: number): string =>
  Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)))

const GaugeRow = ({ gauge }: { readonly gauge: StatusGauge }) => (
  <div className={styles.gauge} data-testid="status-gauge">
    <span className={styles.gaugeLabel}>{gauge.label}</span>
    <span className={styles.gaugeValue}>
      <span className={styles.gaugeNumber}>{formatNumber(gauge.value)}</span>
      <span className={styles.gaugeMax}>/{formatNumber(gauge.max)}</span>
    </span>
    <span className={styles.gaugeBar}>
      <ProgressBar value={gauge.value / gauge.max} label={gauge.label} />
    </span>
  </div>
)

const FieldRow = ({ field }: { readonly field: StatusField }) => (
  <div className={styles.field}>
    <dt className={styles.fieldLabel}>{field.label}</dt>
    <dd className={styles.fieldValue}>{field.value}</dd>
  </div>
)

/** The authored cycle line becomes a scale: elapsed days settle, today stands. */
const CycleScale = ({ cycle }: { readonly cycle: StatusCycle }) => {
  if (cycle.total > TICK_LIMIT) {
    return null
  }
  const current = Math.min(Math.max(cycle.day, 1), cycle.total)
  return (
    <div className={styles.cycleTicks} aria-hidden="true">
      {Array.from({ length: cycle.total }, (_, index) => {
        const day = index + 1
        const state =
          day === current ? styles.cycleNow : day < current ? styles.cyclePast : styles.cycleFuture
        return <span key={day} className={`${styles.cycleTick} ${state}`} />
      })}
    </div>
  )
}

const DossierSection = ({ section }: { readonly section: StatusSection }) => (
  <section className={styles.section}>
    {section.title === null ? null : <h3 className={styles.sectionTitle}>{section.title}</h3>}
    {section.cycle === null ? null : (
      <div className={styles.cycle}>
        <div className={styles.cycleHead}>
          <span className={styles.cycleDay}>{section.cycle.label}</span>
          {section.cycle.phase === '' ? null : (
            <span className={styles.cyclePhase}>{section.cycle.phase}</span>
          )}
        </div>
        <CycleScale cycle={section.cycle} />
      </div>
    )}
    {section.gauges.length === 0 ? null : (
      <div className={styles.gauges}>
        {section.gauges.map((gauge, index) => (
          <GaugeRow key={`${gauge.label}-${String(index)}`} gauge={gauge} />
        ))}
      </div>
    )}
    {section.fields.length === 0 ? null : (
      <dl className={styles.fields}>
        {section.fields.map((field, index) => (
          <FieldRow key={`${field.label}-${String(index)}`} field={field} />
        ))}
      </dl>
    )}
    {section.notes.length === 0 ? null : (
      <div className={styles.notes}>
        {section.notes.map((note, index) => (
          <p className={styles.note} key={`${note}-${String(index)}`}>
            {note}
          </p>
        ))}
      </div>
    )}
  </section>
)

const sectionKey = (section: StatusSection, index: number): string =>
  `${section.title ?? 'intro'}-${String(index)}`

/** A character dossier: vitals and cycle on the left, the scene on the right. */
export const StatusDossierView = ({ dossier }: { readonly dossier: StatusDossier }) => {
  const hasMain = dossier.name !== null || dossier.metrics.length > 0
  const layout = hasMain && dossier.details.length > 0 ? 'both' : hasMain ? 'main' : 'details'
  return (
    <div className={styles.dossier} data-layout={layout} data-testid="status-panel-dossier">
      {hasMain ? (
        <div className={styles.main}>
          {dossier.name === null ? null : (
            <div className={styles.identity}>
              <p className={styles.name}>{dossier.name}</p>
              {dossier.descriptor === null ? null : (
                <p className={styles.descriptor}>{dossier.descriptor}</p>
              )}
            </div>
          )}
          {dossier.metrics.map((section, index) => (
            <DossierSection key={sectionKey(section, index)} section={section} />
          ))}
        </div>
      ) : null}
      {dossier.details.length === 0 ? null : (
        <div className={styles.details}>
          {dossier.details.map((section, index) => (
            <DossierSection key={sectionKey(section, index)} section={section} />
          ))}
        </div>
      )}
    </div>
  )
}