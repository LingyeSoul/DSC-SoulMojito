/** Font files imported as URLs; rspack emits them through its asset rule (see rspack.config.ts). */
declare module '*.woff2' {
  const url: string
  export default url
}
