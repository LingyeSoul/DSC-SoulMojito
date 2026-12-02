import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from '@rspack/cli'
import { rspack, type Configuration } from '@rspack/core'

const dev = process.env.NODE_ENV !== 'production'
// Solid Glass uses oklch() and color-mix(); these are the first versions that support both.
const targets = ['chrome >= 111', 'edge >= 111', 'safari >= 16.2', 'firefox >= 113']
const root = path.dirname(fileURLToPath(import.meta.url))
const { version } = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8')
) as { version: string }

/** The source revision a static build came from; an unpacked archive says so explicitly. */
const readCommit = (): string => {
  const fromEnv = process.env.GIT_COMMIT ?? process.env.SOURCE_COMMIT
  if (fromEnv !== undefined && fromEnv.trim() !== '') {
    return fromEnv.trim()
  }
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
    }).trim()
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    process.stderr.write(
      `[rspack] git commit unavailable; application-commit will be "unknown": ${detail}\n`
    )
    return 'unknown'
  }
}

const commit = readCommit()

const cssLoader = {
  loader: 'builtin:lightningcss-loader',
  options: { targets },
}

type ConfigOptions = {
  /** 公开 API 的地址，注入为 __API_ORIGIN__ */
  apiOrigin?: string
  /** 开发服务器配置，支持本地接口代理 */
  devServer?: Configuration['devServer']
}

/** 创建构建配置，支持自定义 API 地址和开发服务器选项 */
export const createConfig = ({
  apiOrigin = 'https://api.deepseek.com',
  devServer,
}: ConfigOptions = {}): Configuration => ({
  mode: dev ? 'development' : 'production',
  // The chat shell and the contract spike are separate entries with separate bundles
  entry: {
    main: './src/main.tsx',
    spike: './src/spike/main.tsx',
  },
  output: {
    path: path.resolve(root, 'dist'),
    // 运行时按当前脚本地址推导资源路径，file:// 下异步 chunk、字体都按相对位置加载
    publicPath: 'auto',
    filename: 'static/js/[name].[contenthash:8].js',
    chunkFilename: 'static/js/async/[name].[contenthash:8].js',
    cssFilename: 'static/css/[name].[contenthash:8].css',
    cssChunkFilename: 'static/css/async/[name].[contenthash:8].css',
    assetModuleFilename: 'static/media/[name].[contenthash:8][ext]',
    clean: true,
  },
  devtool: dev ? 'cheap-module-source-map' : false,
  // 开发模式预编译异步模块，保持首次加载代码高亮和公式时的页面状态
  lazyCompilation: false,
  resolve: {
    extensions: ['.tsx', '.ts', '.js'],
    // 将 .js 导入路径解析到同名 .ts、.tsx 或 .js 文件
    extensionAlias: { '.js': ['.ts', '.tsx', '.js'] },
    alias: {
      '@': path.resolve(root, 'src'),
      'node:fs': path.resolve(root, '../browser-runtime/src/shims/node-fs.ts'),
      'node:util': path.resolve(root, '../browser-runtime/src/shims/node-util.ts'),
    },
  },
  module: {
    // CSS Modules 使用默认导出：`import styles from './x.module.css'`
    parser: { 'css/module': { namedExports: false } },
    generator: { 'css/module': { localIdentName: '[local]-[hash:6]' } },
    rules: [
      {
        test: /provider-env\.js$/,
        include: /[\\/]@earendil-works[\\/]pi-ai[\\/]/,
        use: [{ loader: path.resolve(root, '../browser-runtime/loaders/strip-bun-env.cjs') }],
        type: 'javascript/auto',
      },
      { test: /\.module\.css$/, type: 'css/module', use: [cssLoader] },
      {
        // Tailwind and Solid Glass live in one entry; every other stylesheet stays on the
        // native lightningcss path so the shell's own theme is untouched.
        test: /src[\\/]app[\\/]ui\.css$/,
        type: 'css',
        use: [
          cssLoader,
          {
            loader: 'postcss-loader',
            options: {
              postcssOptions: { plugins: [['@tailwindcss/postcss', {}]] },
            },
          },
        ],
      },
      {
        test: /\.css$/,
        exclude: [/\.module\.css$/, /src[\\/]app[\\/]ui\.css$/],
        type: 'css',
        use: [cssLoader],
      },
      {
        test: /\.(j|t)sx?$/,
        exclude: /[\\/]node_modules[\\/]/,
        loader: 'builtin:swc-loader',
        options: {
          jsc: {
            parser: { syntax: 'typescript', tsx: true },
            transform: { react: { runtime: 'automatic', development: dev } },
            externalHelpers: true,
          },
          env: { targets },
        },
        type: 'javascript/auto',
      },
      { test: /\.(woff2?|ttf)$/, type: 'asset/resource' },
    ],
  },
  plugins: [
    // The worker is compiled from `@dsc/browser-runtime` sources by this config, not by the
    // runtime's own build. The vendored tavern-format PNG helpers use Node's Buffer for
    // base64/utf8; its two free `Buffer` references resolve to the browser shim instead.
    new rspack.ProvidePlugin({
      Buffer: [path.resolve(root, '../browser-runtime/src/shims/buffer.ts'), 'BrowserBuffer'],
    }),
    // 经典 defer 脚本支持 file:// 页面的资源加载
    new rspack.HtmlRspackPlugin({
      template: './src/index.html',
      filename: 'index.html',
      chunks: ['main'],
      scriptLoading: 'defer',
      meta: { 'application-version': version, 'application-commit': commit },
    }),
    new rspack.HtmlRspackPlugin({
      template: './src/spike/index.html',
      filename: 'spike.html',
      chunks: ['spike'],
      scriptLoading: 'defer',
      meta: { 'application-version': version, 'application-commit': commit },
    }),
    new rspack.DefinePlugin({ __API_ORIGIN__: JSON.stringify(apiOrigin) }),
    new rspack.CopyRspackPlugin({
      patterns: [{ from: path.resolve(root, 'LICENSE'), to: 'LICENSE', toType: 'file' }],
    }),
  ],
  performance: { hints: false },
  devServer: { port: 8090, ...devServer },
})

// eslint-disable-next-line import/no-default-export
export default defineConfig(createConfig())
