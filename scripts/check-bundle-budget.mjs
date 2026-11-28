import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const dist = process.argv[2]
const maxMainBytes = Number(process.argv[3])
if (dist === undefined || !Number.isFinite(maxMainBytes)) {
  throw new Error('Usage: node scripts/check-bundle-budget.mjs <dist> <max-main-bytes>')
}

const htmlPath = path.join(dist, 'index.html')
const html = readFileSync(htmlPath, 'utf8')
const sources = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)]
  .map((match) => match[1])
  .filter((source) => typeof source === 'string')

let mainBytes = 0
for (const source of sources) {
  const file = path.join(dist, source.replace(/^\//, ''))
  const size = statSync(file).size
  mainBytes += size
  console.log(`${source} ${size} bytes`)
}

const cssMatches = [...html.matchAll(/<link[^>]+href="([^"]+\.css)"/g)]
for (const match of cssMatches) {
  const file = path.join(dist, match[1].replace(/^\//, ''))
  console.log(`${match[1]} ${statSync(file).size} bytes`)
}

console.log(`initial JS ${mainBytes} bytes (budget ${maxMainBytes})`)
if (mainBytes > maxMainBytes) {
  console.error(`Bundle budget exceeded by ${mainBytes - maxMainBytes} bytes`)
  process.exit(1)
}