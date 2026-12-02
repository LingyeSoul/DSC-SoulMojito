/**
 * Conservative reader for card-authored MVU status text.
 *
 * A status template is a free-form string owned by the character card. Only
 * text that clearly follows the dossier shape (【section】 headings, `label
 * value/max` gauges, `label: value` rows) is restructured; everything else is
 * left as a note, and the caller falls back to the terminal layout when nothing
 * recognizable exists. No line is silently dropped.
 */

export interface StatusGauge {
  readonly label: string
  readonly value: number
  readonly max: number
}

export interface StatusField {
  readonly label: string
  readonly value: string
}

export interface StatusCycle {
  readonly day: number
  readonly total: number
  readonly label: string
  readonly phase: string
}

export interface StatusSection {
  readonly title: string | null
  readonly gauges: readonly StatusGauge[]
  readonly fields: readonly StatusField[]
  readonly notes: readonly string[]
  readonly cycle: StatusCycle | null
}

export interface StatusDossier {
  readonly name: string | null
  readonly descriptor: string | null
  readonly summary: string | null
  /** Vitals and the cycle: the left-hand body of the dossier. */
  readonly metrics: readonly StatusSection[]
  /** Scene, relationships, directives: the right-hand field notes. */
  readonly details: readonly StatusSection[]
}

interface SectionDraft {
  readonly title: string | null
  readonly gauges: StatusGauge[]
  readonly fields: StatusField[]
  readonly notes: string[]
  cycle: StatusCycle | null
}

const DECORATION = /[┌┐└┘├┤┬┴┼─━═║╭╮╯╰│┃┏┓┗┛┣┫┳┻╋▏▎▍▌▋▊▉]+/g
const SECTION_HEADING = /^【\s*(.+?)\s*】$/
const BRACKET_HEADING = /^\[\s*(.+?)\s*\]$/
const GAUGE = /([^\s/：:｜|]+)\s+(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/g
const GAUGE_SEPARATOR = /[\s\u3000·•,，;；|｜]+/g
// A global pattern here is required: the remainder can hold several separators.
const FIELD = /^(?:(.*?)\s+)?([^\s：:]{1,16})[：:]\s*(.+)$/
const PAIR = /^(.{1,16}?)\s+(\d+(?:\.\d+)?(?:\s*(?:%|天|日|小时|分钟|秒|次|岁|级))?)$/
const CYCLE = /^(第\s*\d+\s*[/／]\s*\d+\s*[日天])\s*(.*)$/
const CYCLE_NUMBERS = /(\d+)\s*[/／]\s*(\d+)/
const GENERIC_TITLE = /^(状态|角色状态|status|character status)$/i
const SENTENCE_END = /[。！？!?]/

const cleanLine = (line: string): string =>
  line.replace(DECORATION, ' ').replace(/\s+/g, ' ').trim()

const readHeading = (line: string): string | null => {
  const match = SECTION_HEADING.exec(line) ?? BRACKET_HEADING.exec(line)
  return match === null ? null : match[1].trim()
}

const readGauges = (line: string): readonly StatusGauge[] | null => {
  const matches = [...line.matchAll(new RegExp(GAUGE.source, 'g'))]
  if (matches.length === 0) {
    return null
  }
  const remainder = line.replace(new RegExp(GAUGE.source, 'g'), '').replace(GAUGE_SEPARATOR, '')
  if (remainder !== '') {
    return null
  }
  const gauges: StatusGauge[] = []
  for (const match of matches) {
    const label = match[1].trim()
    const value = Number(match[2])
    const max = Number(match[3])
    if (label === '' || !Number.isFinite(value) || !Number.isFinite(max) || max <= 0) {
      return null
    }
    gauges.push({ label, value, max })
  }
  return gauges
}

const readCycle = (line: string): StatusCycle | null => {
  const match = CYCLE.exec(line)
  if (match === null) {
    return null
  }
  const numbers = CYCLE_NUMBERS.exec(match[1])
  if (numbers === null) {
    return null
  }
  const day = Number(numbers[1])
  const total = Number(numbers[2])
  if (!Number.isFinite(day) || !Number.isFinite(total) || total <= 0) {
    return null
  }
  return { day, total, label: match[1].trim(), phase: match[2].trim() }
}

interface FieldRead {
  readonly prefix: string | null
  readonly field: StatusField
}

const readField = (line: string): FieldRead | null => {
  const match = FIELD.exec(line)
  if (match === null) {
    return null
  }
  const label = match[2].trim()
  const value = match[3].trim()
  if (label === '' || value === '' || /^\d+$/.test(label)) {
    return null
  }
  const prefix = (match[1] ?? '').trim()
  return { prefix: prefix === '' ? null : prefix, field: { label, value } }
}

const readPair = (line: string): StatusField | null => {
  const match = PAIR.exec(line)
  if (match === null) {
    return null
  }
  const label = match[1].trim()
  const value = match[2].trim()
  return label === '' ? null : { label, value }
}

interface LineParts {
  readonly fields: readonly StatusField[]
  readonly notes: readonly string[]
}

/** `a: 1 | b: 2` is a row; a pipe between prose stays prose. */
const readPipeLine = (line: string): LineParts | null => {
  const segments = line
    .split(/[|｜]/)
    .map((segment) => segment.trim())
    .filter((segment) => segment !== '')
  if (segments.length < 2) {
    return null
  }
  const fields: StatusField[] = []
  const notes: string[] = []
  let recognized = 0
  for (const segment of segments) {
    const field = readField(segment)
    if (field !== null) {
      if (field.prefix !== null) {
        notes.push(field.prefix)
      }
      fields.push(field.field)
      recognized += 1
      continue
    }
    const pair = readPair(segment)
    if (pair !== null) {
      fields.push(pair)
      recognized += 1
      continue
    }
    notes.push(segment)
  }
  return recognized === 0 ? null : { fields, notes }
}

const createDraft = (title: string | null): SectionDraft => ({
  title,
  gauges: [],
  fields: [],
  notes: [],
  cycle: null,
})

const consumeLine = (draft: SectionDraft, line: string): void => {
  const gauges = readGauges(line)
  if (gauges !== null) {
    draft.gauges.push(...gauges)
    return
  }
  const cycle = readCycle(line)
  if (cycle !== null && draft.cycle === null) {
    draft.cycle = cycle
    return
  }
  const piped = readPipeLine(line)
  if (piped !== null) {
    draft.fields.push(...piped.fields)
    draft.notes.push(...piped.notes)
    return
  }
  const field = readField(line)
  if (field !== null) {
    if (field.prefix !== null) {
      draft.notes.push(field.prefix)
    }
    draft.fields.push(field.field)
    return
  }
  const pair = readPair(line)
  if (pair !== null) {
    draft.fields.push(pair)
    return
  }
  draft.notes.push(line)
}

const hasContent = (draft: SectionDraft): boolean =>
  draft.gauges.length > 0 ||
  draft.fields.length > 0 ||
  draft.notes.length > 0 ||
  draft.cycle !== null

const headerCandidate = (line: string): boolean =>
  line.length <= 48 &&
  !SENTENCE_END.test(line) &&
  readGauges(line) === null &&
  readCycle(line) === null &&
  readField(line) === null &&
  readPair(line) === null

const splitHeader = (line: string): { readonly name: string | null; readonly descriptor: string | null } => {
  const parts = line
    .split(/\s*[·•]\s*/)
    .map((part) => part.trim())
    .filter((part) => part !== '')
  if (parts.length >= 2) {
    const head = parts[0]
    const rest = parts.slice(1)
    if (GENERIC_TITLE.test(head)) {
      return {
        name: rest[0] ?? null,
        descriptor: rest.length > 1 ? rest.slice(1).join(' · ') : null,
      }
    }
    return { name: head, descriptor: rest.join(' · ') }
  }
  if (GENERIC_TITLE.test(line)) {
    return { name: null, descriptor: null }
  }
  return { name: line, descriptor: null }
}

const summaryOf = (
  metrics: readonly StatusSection[],
  details: readonly StatusSection[]
): string | null => {
  const parts: string[] = []
  const cycle = metrics.flatMap((section) => (section.cycle === null ? [] : [section.cycle]))[0]
  if (cycle !== undefined) {
    parts.push(cycle.label)
  }
  const gauges = metrics.flatMap((section) => section.gauges).slice(0, 2)
  for (const gauge of gauges) {
    parts.push(`${gauge.label} ${String(gauge.value)}`)
  }
  if (parts.length === 0) {
    const fields = [...metrics, ...details].flatMap((section) => section.fields)
    for (const field of fields.slice(0, 2)) {
      parts.push(`${field.label} ${field.value}`)
    }
  }
  return parts.length === 0 ? null : parts.join(' · ')
}

/**
 * Reads the card's text into a dossier, or returns null when the shape is not
 * recognizable enough to improve on the terminal layout.
 */
export const parseStatusDossier = (source: string): StatusDossier | null => {
  const lines = source
    .split(/\r?\n/)
    .map(cleanLine)
    .filter((line) => line !== '')
  if (lines.length === 0) {
    return null
  }

  const preamble: string[] = []
  const drafts: SectionDraft[] = []
  let current: SectionDraft | null = null
  for (const line of lines) {
    const heading = readHeading(line)
    if (heading !== null) {
      if (current !== null) {
        drafts.push(current)
      }
      current = createDraft(heading)
      continue
    }
    if (current === null) {
      preamble.push(line)
      continue
    }
    consumeLine(current, line)
  }
  if (current !== null) {
    drafts.push(current)
  }

  let name: string | null = null
  let descriptor: string | null = null
  if (preamble.length > 0 && headerCandidate(preamble[0])) {
    const header = splitHeader(preamble[0])
    name = header.name
    descriptor = header.descriptor
    preamble.shift()
  }
  if (preamble.length > 0) {
    const intro = createDraft(null)
    for (const line of preamble) {
      consumeLine(intro, line)
    }
    if (hasContent(intro)) {
      drafts.unshift(intro)
    }
  }

  const sections = drafts.filter(hasContent)
  const recognized = sections.some(
    (section) => section.gauges.length > 0 || section.fields.length > 0 || section.cycle !== null
  )
  if (!recognized) {
    return null
  }

  const metrics = sections.filter(
    (section) => section.gauges.length > 0 || section.cycle !== null
  )
  const details = sections.filter(
    (section) => section.gauges.length === 0 && section.cycle === null
  )

  return {
    name,
    descriptor,
    summary: summaryOf(metrics, details),
    metrics,
    details,
  }
}