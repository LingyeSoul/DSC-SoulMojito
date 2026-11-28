/**
 * Browser stand-in for `node:fs`. The OpenAI SDK reads `/proc/self/environ`
 * only when a Node `process` global exists; in a Worker it does not.
 */
export const readFileSync = (path: string): never => {
  throw new Error(`node:fs is not available in the browser worker (requested ${path})`)
}