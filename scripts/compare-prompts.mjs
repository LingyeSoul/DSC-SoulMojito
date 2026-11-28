#!/usr/bin/env node
/**
 * Prompt parity harness: compare a candidate prompt dump against an oracle dump.
 *
 * Segments are delimited by `<!-- dsc:<key> -->` markers (prompt identifiers such as
 * `worldInfoBefore` are valid keys) or, when no marker is present, by the whole
 * document. The character comparison mirrors
 * packages/browser-runtime/src/context/canonical.ts without importing runtime TS.
 */

import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const MARKER_PATTERN = /^<!--\s*dsc:([A-Za-z0-9_.-]+)\s*-->$/gm
export const DEFAULT_THRESHOLD = 0.95

export const splitPromptSegments = (prompt) => {
  const matches = [...prompt.matchAll(MARKER_PATTERN)]
  if (matches.length === 0) {
    const body = prompt.trim()
    return body.length === 0 ? [] : [{ key: 'document', body }]
  }
  return matches.map((match, index) => {
    const key = match[1]
    if (key === undefined) {
      throw new Error('prompt marker has no key')
    }
    const start = (match.index ?? 0) + match[0].length
    const end = matches[index + 1]?.index ?? prompt.length
    return { key, body: prompt.slice(start, end).trim() }
  })
}

/** Positional character match ratio, intentional parity with canonical.ts. */
export const charMatchRatio = (candidate, oracle) => {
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

export const comparePrompts = (candidate, oracle) => {
  const candidateSegments = new Map(splitPromptSegments(candidate).map((segment) => [segment.key, segment.body]))
  const oracleSegments = splitPromptSegments(oracle)
  const segmentScores = {}
  let matchedSegments = 0
  for (const segment of oracleSegments) {
    const score = charMatchRatio(candidateSegments.get(segment.key) ?? '', segment.body)
    segmentScores[segment.key] = score
    if (score === 1) {
      matchedSegments += 1
    }
  }
  const totalChars = oracleSegments.reduce((sum, segment) => sum + segment.body.length, 0)
  const matchedChars = oracleSegments.reduce(
    (sum, segment) => sum + Math.round(segment.body.length * segmentScores[segment.key]),
    0
  )
  return {
    segmentScores,
    matchedSegments,
    totalSegments: oracleSegments.length,
    charRatio: totalChars === 0 ? 1 : matchedChars / totalChars,
    exact: matchedSegments === oracleSegments.length,
  }
}

const parseThreshold = (raw) => {
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`threshold must be a number between 0 and 1, received '${raw}'`)
  }
  return value
}

export const parseArguments = (argv) => {
  const positional = []
  let threshold = DEFAULT_THRESHOLD
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--threshold') {
      const raw = argv[index + 1]
      if (raw === undefined) {
        throw new Error('--threshold requires a value')
      }
      threshold = parseThreshold(raw)
      index += 1
      continue
    }
    if (argument.startsWith('--threshold=')) {
      threshold = parseThreshold(argument.slice('--threshold='.length))
      continue
    }
    if (argument.startsWith('--')) {
      throw new Error(`unknown option '${argument}'`)
    }
    positional.push(argument)
  }
  if (positional.length !== 2) {
    throw new Error('usage: node scripts/compare-prompts.mjs <candidate> <oracle> [--threshold 0.95]')
  }
  return { candidatePath: positional[0], oraclePath: positional[1], threshold }
}

const run = () => {
  let parsed
  try {
    parsed = parseArguments(process.argv.slice(2))
  } catch (cause) {
    console.error(String(cause instanceof Error ? cause.message : cause))
    process.exitCode = 2
    return
  }
  const candidate = readFileSync(parsed.candidatePath, 'utf8')
  const oracle = readFileSync(parsed.oraclePath, 'utf8')
  const report = comparePrompts(candidate, oracle)
  for (const [key, score] of Object.entries(report.segmentScores)) {
    console.log(`segment ${key}: ${score.toFixed(4)}`)
  }
  const pass = report.charRatio >= parsed.threshold
  console.log(
    `overall charRatio: ${report.charRatio.toFixed(4)} ` +
      `(threshold ${parsed.threshold.toFixed(4)}, exact segments ${report.matchedSegments}/${report.totalSegments})`
  )
  console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL')
  process.exitCode = pass ? 0 : 1
}

const entry = process.argv[1]
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  run()
}
