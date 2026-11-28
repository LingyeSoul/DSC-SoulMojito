/**
 * Browser stand-in for `node:util`, reached only through the OpenAI SDK's
 * unused X.509 transport graph. Throwing keeps the Node-only path explicit.
 */
export const types = {
  isProxy: (): never => {
    throw new Error('node:util types.isProxy is not available in the browser')
  },
}