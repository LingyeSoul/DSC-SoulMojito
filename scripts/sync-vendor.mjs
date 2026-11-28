import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const PACKAGES = [
  'tavern-format',
  'tavern-macros',
  'tavern-lore',
  'tavern-pipeline',
  'tavern-script',
  'tavern-jsr',
]

const sourceRoot = process.argv[2]
const targetRoot = process.argv[3]
if (sourceRoot === undefined || targetRoot === undefined) {
  throw new Error('Usage: node scripts/sync-vendor.mjs <DSH-SoulMojito root> <DSC-SoulMojito root>')
}

const hashFile = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')

const walk = (directory, base) => {
  const entries = []
  for (const name of readdirSync(directory).sort()) {
    if (name === 'node_modules' || name === 'lib') {
      continue
    }
    const full = path.join(directory, name)
    if (statSync(full).isDirectory()) {
      entries.push(...walk(full, base))
      continue
    }
    entries.push([path.relative(base, full).split(path.sep).join('/'), hashFile(full)])
  }
  return entries
}

const upstreamCommit = execFileSync('git', ['-C', sourceRoot, 'rev-parse', 'HEAD'], {
  encoding: 'utf8',
}).trim()

const vendorRoot = path.join(targetRoot, 'vendor', 'dsh-soulmojito')
rmSync(vendorRoot, { recursive: true, force: true })
mkdirSync(vendorRoot, { recursive: true })

const manifest = { upstream: 'DSH-SoulMojito', commit: upstreamCommit, packages: {} }
for (const name of PACKAGES) {
  const source = path.join(sourceRoot, 'packages', name)
  const target = path.join(vendorRoot, name)
  cpSync(source, target, {
    recursive: true,
    filter: (entry) => {
      const base = path.basename(entry)
      return base !== 'node_modules' && base !== 'lib' && !base.endsWith('.tsbuildinfo')
    },
  })
  manifest.packages[name] = Object.fromEntries(walk(target, target))
}

writeFileSync(
  path.join(vendorRoot, 'manifest.json'),
  `${JSON.stringify(manifest, null, 2)}\n`
)
console.log(`Synced ${PACKAGES.length} packages at ${upstreamCommit}`)