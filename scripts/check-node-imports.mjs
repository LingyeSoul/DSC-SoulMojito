import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const target = process.argv[2]
if (target === undefined) {
  throw new Error('Usage: node scripts/check-node-imports.mjs <directory>')
}

const importPattern =
  /(?<!['"`])(?:from\s*|import\s*(?:\(\s*)?|require\s*\(\s*)['"](node:[^'"]+)['"]/g

const walk = (directory) => {
  const entries = readdirSync(directory)
  const files = []
  for (const entry of entries) {
    const full = path.join(directory, entry)
    if (statSync(full).isDirectory()) {
      files.push(...walk(full))
      continue
    }
    if (full.endsWith('.js') || full.endsWith('.mjs')) {
      files.push(full)
    }
  }
  return files
}

const files = walk(target)
const hits = []
for (const file of files) {
  const source = readFileSync(file, 'utf8')
  for (const match of source.matchAll(importPattern)) {
    hits.push(`${path.relative(target, file)}: ${match[1]}`)
  }
}

if (hits.length > 0) {
  console.error(`Node builtin imports found in ${target}:`)
  for (const hit of hits) {
    console.error(`  ${hit}`)
  }
  process.exit(1)
}

console.log(`No node: imports in ${files.length} files under ${target}`)