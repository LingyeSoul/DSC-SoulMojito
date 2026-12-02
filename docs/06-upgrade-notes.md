# 升级与复核说明

> 快照：2026-11-30。升级只走独立提交；本文记录当前 pin 与复核命令，不写变更日志。

## 1. 当前 pin

| 组件 | 版本 / 提交 | 位置 |
| --- | --- | --- |
| chat-demo | `cdf9617` | `packages/web/README.md`、`docs/03-references.md` |
| React / react-dom | `19.3.1` | `packages/web/package.json` |
| @types/react / @types/react-dom | `19.3.3` / `19.3.0` | `packages/web/package.json` |
| `@earendil-works/pi-*` | `1.7.0` | `packages/browser-runtime/package.json` |
| DSH-SoulMojito vendor | `a16422759ce934d572606d714c9d146a3336e908` | `vendor/dsh-soulmojito/manifest.json` |
| TypeScript（应用） | `7.0.2` | 根 `package.json` |
| TypeScript（vendor 构建） | `5.6.3`（`typescript-vendor` alias） | 根 `package.json` |
| Playwright | `1.65.1` | 根 `package.json` |

## 2. vendor 同步

```sh
node scripts/sync-vendor.mjs <DSH-SoulMojito-root> .
pnpm build:vendor
```

- `sync-vendor.mjs` 复制六个纯核心包并生成逐文件 SHA-256；不复制 `node_modules`、`lib`、`*.tsbuildinfo`。
- vendor 内容禁止直接手改；需要偏离时在同步后重放并更新 manifest（见 2.1），或在同步/构建层处理并记录原因。
- vendor 用 TypeScript 5.6 构建，应用用 TypeScript 7；不要用应用 `tsc` 直接构建 vendor。

### 2.1 同步后必须重新应用的本地偏离

- `tavern-format/src/preset.ts` + `tests/preset.spec.ts`：Gemini `model` 角色归一化为 `assistant`（`1b1f616`）。
- `tavern-jsr/src/client.ts`：JSR 角色卡资产 API、snapshot readiness、variable write chain（`e8a754b`）。
- `tavern-script/src/regex-safety.ts` + `tests/regex.spec.ts`：拒绝由单个字符桥接的两个重叠无界量词（`(a|b)*a(a|b)*b`）；manifest 中的 SHA-256 已更新。

这些文件在 `sync-vendor.mjs` 后会被上游版本覆盖；升级时必须重新应用，否则会回退已交付能力。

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

本机未安装 Playwright 浏览器时，可让 Chromium 项目复用系统 Edge：

```sh
PLAYWRIGHT_CHROMIUM_EXECUTABLE="<path-to-msedge.exe>" pnpm exec playwright test --project=chromium
```

Firefox / WebKit 仍需 `pnpm exec playwright install firefox webkit`。

## 5. API 层决策

- v1 不实现 DSH 的 NDJSON/HTTP 路由桥；chat-demo 的 `services/api`、`services/chat` 要接的是现有 typed RPC，而不是另一套 HTTP 客户端。
- 浏览器 runtime 主链是 `tavern.rpc`（request/response）加 `tavern.chat.*`（流式事件）；独立 workspace 页面已删除，chat-demo 的 `services/chat/store.ts` 已直接消费这套 RPC。
- 这样只有一套错误映射、一套 abort 和一套类型；再加 NDJSON 层会制造第二套状态机。若未来外部宿主需要 HTTP，可在 RPC 外包一层薄适配器，而不是反向重写 Web 壳。
