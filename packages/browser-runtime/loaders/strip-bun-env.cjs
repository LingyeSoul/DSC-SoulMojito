/**
 * Replaces pi-ai's Bun-only `/proc/self/environ` fallback with an explicit
 * browser error. The branch is unreachable in a Worker because `process` is
 * undefined, but its `require("node:fs")` would otherwise ship in the bundle
 * and violate the zero-node-import gate.
 */
module.exports = function stripBunEnv(source) {
  return source.replace(
    /require\(\s*["']node:fs["']\s*\)/g,
    '({ readFileSync() { throw new Error("node:fs is unavailable in the browser worker") } })'
  )
}