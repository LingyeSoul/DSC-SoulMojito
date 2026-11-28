# P0 预研报告

> 快照：2026-11-28。状态：进行中，按实测证据更新，不把未跑的检查写成通过。
> 目标：验证 OPFS 存储、Worker 内 pi Agent、`prepareRequest` 规范上下文、chat-demo 工具步四项；不进入 P1，直到四项有结论。

## 1. 结论

| Spike | 结论 | 证据 |
| --- | --- | --- |
| P0-1 OPFS 存储 | Chromium / Firefox 通过；WebKit 受上游 Playwright 缺陷阻断 | 真实 OPFS 探测 7/7：原子写、CAS 创建/更新/冲突、分支复制、PNG 往返、崩溃恢复；WebKit 的 `navigator.storage.getDirectory()` 直接抛 `UnknownError`（microsoft/playwright#18235），页面已显式报 OPFS 能力错误 |
| P0-2 Worker 内 pi Agent | 通过（受控 provider + 本地 OpenAI 兼容服务）；未连真实供应商 | 流式正文、3 个工具、中止（含立即中止竞态）、事件流；本地 SSE 服务走真实 HTTP |
| P0-3 `prepareRequest` 规范上下文 | 机制通过；DSH 提示词 parity 未跑 | canonical prompt 注入与 UI 展示；分段 diff 脚本 + 合成夹具测试通过 |
| P0-4 chat-demo 工具步 | 通过（Chromium / Firefox） | 壳内 3 条工具步原地更新到 `end`，正文流式展示 |
| 启动恢复 | 通过（Chromium / Firefox） | 页面预置 journal + temp，Worker 首次消息前恢复目标并清理残留 |

## 2. 实现映射

| 能力 | 位置 |
| --- | --- |
| 线协议 | `packages/contracts/src/index.ts` |
| OPFS fs / 原子写 / 恢复 | `packages/browser-runtime/src/fs/{opfs,atomic}.ts` |
| CAS 与分支复制 | `packages/browser-runtime/src/store/chat.ts` |
| PNG 头解析 | `packages/browser-runtime/src/store/png.ts` |
| Canonical prompt / parity | `packages/browser-runtime/src/context/canonical.ts` |
| pi Agent / 工具 / 中止 | `packages/browser-runtime/src/agent/{runner,tools,providers}.ts` |
| Worker 入口 | `packages/browser-runtime/src/worker.ts` |
| 壳内 spike 页 | `packages/web/src/spike/**` |
| React 19 fork | `packages/web/package.json` |
| E2E 与本地 OpenAI 兼容服务 | `tests/e2e/**`、`tests/openai-compatible-server.ts` |

## 3. 环境

- Node `24.22.1`、pnpm `12.21.0`、rspack `2.0.2`、TypeScript `7.0.2`。
- React `19.3.1` / react-dom `19.3.1`；上游 chat-demo `cdf9617` 为 React `18.3.1`。
- Playwright `1.65.1`；本机 Chromium 使用 `PLAYWRIGHT_CHROMIUM_EXECUTABLE` 指向已缓存浏览器，仓库不写绝对路径。

## 4. 验证记录

已执行并通过：

```sh
pnpm typecheck
pnpm --filter @dsc/browser-runtime test          # 10 tests
pnpm --filter @dsc/web lint                     # 0 warnings / 0 errors
pnpm --filter @dsc/web build                    # 92 files, success
pnpm --filter @dsc/browser-runtime build        # success
node scripts/check-node-imports.mjs packages/web/dist
node scripts/check-node-imports.mjs packages/browser-runtime/dist
PLAYWRIGHT_CHROMIUM_EXECUTABLE=<cached-chromium> pnpm exec playwright test --project=chromium
```

结果：

- 运行时单测 10/10：原子写、CAS 冲突、崩溃恢复、journal 归属校验、分支复制、PNG、canonical/parity、路径守卫、faux 工具循环（含工具零错误与文件内容断言）。
- 两份构建产物 `node:` import 扫描均为 0。
- Chromium E2E 6/6：OpenAI 兼容端点、faux-slow 中止、立即中止、存储探测（连续两次）、启动恢复、React 19 壳挂载。
- Firefox E2E 6/6：同上六项；CORS 预检需回显 `x-stainless-*` 请求头，否则 Firefox 报 `NetworkError when attempting to fetch resource`。
- WebKit E2E 2 通过 / 5 跳过：壳挂载与「OPFS 能力错误显式提示」通过；依赖 OPFS 的 5 条用例因上游 Playwright WebKit 缺陷跳过（`microsoft/playwright#18235`），未把跳过写成通过。
- 全矩阵：14 passed / 7 skipped。

## 5. 已知缺口

| 缺口 | 原因 | 后续 |
| --- | --- | --- |
| 未连真实模型供应商 | 环境无供应商密钥；不读取用户私密凭据 | 用用户自填 Base URL/key 跑一次真实烟雾测试 |
| WebKit OPFS 未验证 | Playwright WebKit 的 `getDirectory()` 直接失败（上游 #18235），Safari 真机未测 | 用真机 Safari 或上游修复后的 WebKit 重跑；P0-1 不宣称三浏览器通过 |
| DSH parity 未跑 | P0-3 只要求脚本骨架；真实 oracle 需要 DSH 宿主夹具 | P2/P6 建 parity harness；G4 门禁 |
| 工具按聊天互斥未实现 | P0 单 run；跨聊天并发写入不在本阶段 | P2 按聊天级互斥串行化 |

## 6. 风险观察

- OPFS 的 `rename` 覆盖语义不可依赖，因此原子写采用「临时文件 + journal + 目标写入 + 读回哈希」；恢复逻辑只作为一致性补偿，不宣称 POSIX 原子性。
- OpenAI SDK 会附带 `x-stainless-*` 请求头；浏览器直连的自建兼容服务必须允许这些预检头，否则会得到 `Failed to fetch`。产品侧仍按 D10 对 CORS 失败给出明确错误，不自动改道。
- `pi-ai` 的 Bun 专用 `/proc/self/environ` 分支会带入 `require("node:fs")`；构建时用定向 loader 替换为显式错误，再用扫描门禁防回归。

## 7. 独立审查修复

独立 reviewer 报出的 P1/P2 已在交付前修复并有验证：

- Worker 初始化失败按触发消息的 `runId` / `probeId` 归属，不再落到 UI 丢弃的 `worker` 标识。
- 启动恢复接入 Worker 首次存储初始化，并用 e2e 预置 journal 验证恢复与清理。
- 早到的 `agent.abort` 进入 pending 集合，run 注册后立即生效；立即中止 e2e 通过。
- CAS 探测先清理 `probe/cas.txt`，连续两次探测均通过。
- journal 校验目标与临时文件归属；测试覆盖伪造 journal 不写目标。
- 工具测试断言 `isError === false` 并校验落盘内容，避免“工具全失败也通过”。
