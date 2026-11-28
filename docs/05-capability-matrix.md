# 能力矩阵与已知限制

> 快照：2026-11-28。本文描述仓库当前可运行能力，不把未接线能力写成已支持。

## 1. v1 可用链路

| 能力 | 状态 | 证据 |
| --- | --- | --- |
| 角色卡 V2/V3 JSON / PNG 导入、列表、导出、JSON 编辑 | ✅ | `tavern/store.ts`、workspace 资产编辑器 |
| 世界书 JSON 导入、关键词激活、导出、JSON 编辑 | ✅ | vendor `tavern-lore`、`tavern-format`；workspace 资产编辑器 |
| Chat Completion 预设导入、prompt_order/marker 装配、导出、JSON 编辑 | ✅ | vendor `tavern-pipeline`；默认合成预设 |
| JSONL 聊天创建、读写、CAS 保存、刷新恢复 | ✅ | workspace e2e（刷新后回复仍在） |
| 流式正文、中止、错误映射、usage | ✅ | `tavern/generate.ts`、`tavern/rpc.ts` |
| OpenAI 兼容端点（自定义 Base URL/model/key） | ✅ | 本地 mock SSE + Firefox/Chromium e2e |
| 多 provider 档案（名称/Base URL/model/key/温度/上限） | ✅ | `settings.ts` + workspace `provider-profile`；密钥只在 IndexedDB |
| OpenAI 兼容采样：temperature/top_p/top_k/min_p/repetition_penalty | ✅ | `tavern/prompt.ts`、`tavern/generate.ts` |
| swipe / regenerate / continue / impersonate | ✅ | `tavern/chat-actions.ts`、`tavern/rpc.ts`、workspace 控件 |
| 聊天作用域变量与记忆工具 | ✅ | `tavern/tools.ts` + unit tests |
| 角色 / 世界书 / 历史 / 变量 / 记忆 Agent 工具 | ✅ | `createTavernTools`，经 `agent.run.tavernSession` 注入 |
| OPFS 原子写、journal 恢复、CAS、分支复制 | ✅ | `fs/atomic.ts`、P0 报告、Chromium/Firefox |
| 面板宿主垫片（ModuleLoader/slots/6 primitives/29 `--dsw-*` 映射） | ✅ | `packages/panel`，28 tests |
| parity CLI 与合成夹具 | ✅ | `scripts/compare-prompts.mjs`、`tests/parity` |
| 卡脚本 JSR 沙箱（脚本树、快照、变量、消息、frame.prefs） | ✅ | `tavern/scripts.ts` + workspace `ScriptSandbox`；`sandbox="allow-scripts"`，token 校验 |
| JSR generate / stop / slash / template.render | ✅ | `script.generate`/`script.abort`/`script.slash`/`template.render`；未实现命令显式报错 |
| EJS Prompt Template（preset 内容 + JSR EjsTemplate） | ✅ | `template/runtime.ts`、`template/prompt.ts`；Worker `Function` 执行，仅信任用户卡片，模板可用 `await` |
| 整库 ZIP 备份/恢复 | ✅ | `tavern/backup.ts`；导出根目录 ZIP，导入 `replace` 恢复，20k 条目/64 MiB/文件/512 MiB 上限 |
| 初始 JS 预算 | ✅ | `scripts/check-bundle-budget.mjs`，559,204 / 836,826 bytes |

## 2. 明确未接线 / 推迟

| 能力 | v1 决策 | 原因 |
| --- | --- | --- |
| 组聊 / 群组资产 | 推迟 | 单角色主链路优先 |
| 小说 / 写卡工作台 / 数据银行 | 推迟 v1.1 | 计划已列为非 v1 主链 |
| Mods / IM / 自更新 / 云同步 | 裁剪 | 计划非目标 |
| 本地 ONNX embedding | 推迟 | 远程 embed 可选，v1 不打包 |
| DSH HTTP 路由复用 | 未采用 | 浏览器宿主使用 typed RPC；31 个 Node 路由不搬 |
| chat-demo services/api 原层替换 | 未采用 | 新增 workspace 页面作为 v1 壳；保留 chat-demo 作为参考/回退 |

## 3. 浏览器矩阵

| 引擎 | OPFS 聊天 | 说明 |
| --- | --- | --- |
| Chromium | ✅ | workspace、spike、存储探测全过 |
| Firefox | ✅ | 同上；CORS 预检需允许 `x-stainless-*` 头 |
| WebKit (Playwright) | ❌ | 上游 Playwright WebKit 的 `navigator.storage.getDirectory()` 直接 `UnknownError`（microsoft/playwright#18235）；页面显式报能力错误，不静默降级 |

真机 Safari 仍需单独验证；当前证据不能外推。

## 4. 数据与隐私

- 密钥只存 IndexedDB 与运行内存，不写 OPFS、不写日志、不进导出。
- OPFS 根为 `/dsc`；schema/state/characters/worlds/presets/chats/regex-scripts 与计划布局一致。
- 备份 ZIP 与 DSH 整库迁移尚未接线；当前资产可逐项导出。
- 仓库不包含第三方角色卡、世界书、聊天或密钥；e2e 只用合成夹具。

## 5. 运行

```sh
pnpm install
pnpm build:vendor
pnpm typecheck
pnpm --filter @dsc/browser-runtime test
pnpm test:parity
pnpm build
pnpm check:bundle
pnpm exec playwright test
```

Playwright 需要先安装 Chromium/Firefox/WebKit；本机缓存可用 `PLAYWRIGHT_CHROMIUM_EXECUTABLE` 覆盖 Chromium 可执行文件，仓库不写绝对路径。
