# 升级与复核说明

> 快照：2026-11-28。升级只走独立提交；本文记录当前 pin 与复核命令，不写变更日志。

## 1. 当前 pin

| 组件 | 版本 / 提交 | 位置 |
| --- | --- | --- |
| chat-demo | `cdf9617` | `packages/web/README.md`、`docs/03-references.md` |
| React / react-dom | `19.3.1` | `packages/web/package.json` |
| @types/react / @types/react-dom | `19.3.3` / `19.3.0` | `packages/web/package.json` |
| `@earendil-works/pi-*` | `1.7.0` | `packages/browser-runtime/package.json` |
| DSH-SoulMojito vendor | `4b1d7e1cbabfdef171e5af0c23daa7b438bdcff7` | `vendor/dsh-soulmojito/manifest.json` |
| TypeScript（应用） | `7.0.2` | 根 `package.json` |
| TypeScript（vendor 构建） | `5.6.3`（`typescript-vendor` alias） | 根 `package.json` |
| Playwright | `1.65.1` | 根 `package.json` |

## 2. vendor 同步

```sh
node scripts/sync-vendor.mjs <DSH-SoulMojito-root> .
pnpm build:vendor
```

- `sync-vendor.mjs` 复制六个纯核心包并生成逐文件 SHA-256；不复制 `node_modules`、`lib`、`*.tsbuildinfo`。
- vendor 内容禁止手改；需要偏离时改同步/构建层并记录原因。
- vendor 用 TypeScript 5.6 构建，应用用 TypeScript 7；不要用应用 `tsc` 直接构建 vendor。

## 3. pi / chat-demo 升级

1. 先在独立分支更新 pin，不跟 latest。
2. 重跑：`pnpm typecheck`、`pnpm --filter @dsc/browser-runtime test`、`pnpm build`、`pnpm check:node`、`pnpm exec playwright test`。
3. 更新 `docs/03-references.md` 的版本表与证据坐标；`docs/05-capability-matrix.md` 的能力状态只在有测试后改。
4. 零 `node:` 门禁失败时先看 `packages/browser-runtime/loaders/strip-bun-env.cjs` 与 shims，不要直接 polyfill Node。

## 4. 验收命令

```sh
pnpm check
```

等价于：全包 typecheck、runtime 单测、parity、panel 单测、vendor+应用构建、零 `node:` 扫描、bundle 预算、Playwright 矩阵。WebKit 的 OPFS 用例受上游 Playwright 缺陷跳过；跳过不等于通过，真机 Safari 需单独记录。
