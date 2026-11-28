import type { CanonicalContextInput } from '@dsc/contracts'

export const CONTEXT_MARKERS = {
  persona: '<!-- dsc:persona -->',
  world: '<!-- dsc:world -->',
  instructions: '<!-- dsc:instructions -->',
} as const

/**
 * Builds the canonical request context injected by `prepareRequest`.
 * Format is stable so the parity harness can diff it segment by segment.
 */
export const buildCanonicalPrompt = (input: CanonicalContextInput): string =>
  [
    'You are a role-playing agent. Follow the context below exactly.',
    CONTEXT_MARKERS.persona,
    `Character: ${input.characterName}`,
    input.persona,
    CONTEXT_MARKERS.world,
    input.worldInfo,
    CONTEXT_MARKERS.instructions,
    input.instructions,
  ].join('\n')

export interface PromptSegment {
  readonly key: string
  readonly body: string
}

const markerPattern = /^<!--\s*dsc:([a-z_-]+)\s*-->$/gm

export const splitPromptSegments = (prompt: string): PromptSegment[] => {
  const matches = [...prompt.matchAll(markerPattern)]
  return matches.map((match, index) => {
    const key = match[1]
    if (key === undefined) {
      throw new Error('Prompt marker has no key')
    }
    const start = (match.index ?? 0) + match[0].length
    const end = matches[index + 1]?.index ?? prompt.length
    return { key, body: prompt.slice(start, end).trim() }
  })
}

export interface ParityReport {
  readonly segmentScores: Readonly<Record<string, number>>
  readonly matchedSegments: number
  readonly totalSegments: number
  readonly charRatio: number
  readonly exact: boolean
}

const charMatchRatio = (candidate: string, oracle: string): number => {
  if (candidate === oracle) {
    return 1
  }
  if (oracle.length === 0) {
    return 0
  }
  let matching = 0
  const length = Math.max(candidate.length, oracle.length)
  for (let index = 0; index < length; index += 1) {
    if (candidate[index] === oracle[index]) {
      matching += 1
    }
  }
  return matching / length
}

/** Compares canonical segments against a DSH-generated oracle prompt. */
export const comparePrompts = (candidate: string, oracle: string): ParityReport => {
  const candidateSegments = new Map(splitPromptSegments(candidate).map((segment) => [segment.key, segment.body]))
  const oracleSegments = splitPromptSegments(oracle)
  const segmentScores: Record<string, number> = {}
  let matched = 0
  for (const segment of oracleSegments) {
    const candidateBody = candidateSegments.get(segment.key) ?? ''
    const score = charMatchRatio(candidateBody, segment.body)
    segmentScores[segment.key] = score
    if (score === 1) {
      matched += 1
    }
  }
  const totalChars = oracleSegments.reduce((sum, segment) => sum + segment.body.length, 0)
  const matchedChars = oracleSegments.reduce(
    (sum, segment) => sum + Math.round(segment.body.length * (segmentScores[segment.key] ?? 0)),
    0
  )
  return {
    segmentScores,
    matchedSegments: matched,
    totalSegments: oracleSegments.length,
    charRatio: totalChars === 0 ? 1 : matchedChars / totalChars,
    exact: matched === oracleSegments.length,
  }
}