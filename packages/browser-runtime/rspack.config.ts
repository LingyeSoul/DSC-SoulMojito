import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from '@rspack/cli'
import { rspack, type Configuration } from '@rspack/core'

const root = path.dirname(fileURLToPath(import.meta.url))

const config: Configuration = {
  mode: 'production',
  target: 'webworker',
  entry: { worker: './src/worker.ts' },
  output: {
    path: path.resolve(root, 'dist'),
    filename: '[name].js',
    clean: true,
  },
  devtool: false,
  resolve: {
    extensions: ['.ts', '.js'],
    extensionAlias: { '.js': ['.ts', '.js'] },
    alias: {
      'node:fs': path.resolve(root, 'src/shims/node-fs.ts'),
      'node:util': path.resolve(root, 'src/shims/node-util.ts'),
    },
  },
  module: {
    rules: [
      {
        test: /provider-env\.js$/,
        include: /[\\/]@earendil-works[\\/]pi-ai[\\/]/,
        use: [{ loader: path.resolve(root, 'loaders/strip-bun-env.cjs') }],
        type: 'javascript/auto',
      },
      {
        test: /\.ts$/,
        exclude: /[\\/]node_modules[\\/]/,
        loader: 'builtin:swc-loader',
        options: {
          jsc: {
            parser: { syntax: 'typescript' },
            target: 'es2022',
          },
        },
        type: 'javascript/auto',
      },
    ],
  },
  plugins: [
    // The vendored tavern-format PNG helpers use Node's Buffer for base64/utf8.
    // The vendor copy is never edited; its two calls resolve to the browser shim instead.
    new rspack.ProvidePlugin({
      Buffer: [path.resolve(root, 'src/shims/buffer.ts'), 'BrowserBuffer'],
    }),
  ],
  performance: { hints: false },
}

export default defineConfig(config)