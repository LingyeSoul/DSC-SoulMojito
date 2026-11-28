# 能力矩阵与已知限制

> 快照：2026-11-28。独立 `/workspace.html` 已删除；根路径 `/` 的 chat-demo 已接入 Tavern worker。下表区分 **runtime 已实现** 与 **UI 已接线**，不把未接线写成可用。

## 1. 能力矩阵

| 能力 | Runtime | UI | 证据 |
| --- | --- | --- | --- |
| 角色卡 V2/V3 JSON / PNG 导入 | ✅ | ✅ 导入；编辑/导出 ❌ | `tavern/store.ts`、`components/characters`、`tavern-chat.spec.ts` |
| 世界书解析、关键词激活、导出 | ✅ | ❌ | vendor `tavern-lore`、`tavern-format` |
| Chat Completion 预设导入、prompt_order/marker 装配、导出 | ✅ | ❌ | vendor `tavern-pipeline`；默认合成预设 |
| JSONL 聊天创建、读写、CAS 保存、刷新恢复 | ✅ | ✅ | `tavern/store.ts`、`tavern-chat.spec.ts` |
| 流式正文、中止、错误映射、usage | ✅ | ✅ 流式/中止；usage 展示 ❌ | `tavern/generate.ts`、`rpc.ts`、`store.ts` |
| OpenAI 兼容端点（自定义 Base URL/model/key） | ✅ | ✅ 设置中的 Provider 面板 | `services/tavern/provider.ts`、`ProviderSettings.tsx` |
| 多 provider 档案（名称/Base URL/model/key/温度/上限） | ✅ | ❌ | `spike/settings.ts` 保留；chat-demo 只有单组设置 |
| 采样：temperature/top_p/top_k/min_p/repetition_penalty | ✅ | ❌ | `tavern/prompt.ts`、`tavern/generate.ts`；UI 用固定默认 |
| swipe / regenerate / continue / impersonate | ✅ | ✅ swipe/regenerate/continue；impersonate ❌ | `tavern/chat-actions.ts`、`store.ts`、`AssistantMessage.tsx` |
| 聊天作用域变量与记忆工具 | ✅ | ❌ | `tavern/tools.ts` + unit tests |
| 角色 / 世界书 / 历史 / 变量 / 记忆 Agent 工具 | ✅ | ❌ | `createTavernTools`，经 `agent.run.tavernSession` 注入 |
| OPFS 原子写、journal 恢复、CAS、分支复制 | ✅ | ✅ 聊天持久化 | `fs/atomic.ts`、`tavern-chat.spec.ts`、Chromium/Firefox |
| EJS Prompt Template（preset + JSR EjsTemplate） | ✅ | ❌ | `template/runtime.ts`、`template/prompt.ts`；Worker `Function`，仅信任用户卡片 |
| JSR generate / stop / slash / template.render | ✅ | ❌ | `script.generate`/`script.abort`/`script.slash`/`template.render` |
| 卡脚本 JSR 沙箱 | ✅ | ❌ | `tavern/scripts.ts`；UI 随 workspace 删除，未接回 |
| 整库 ZIP 备份/恢复 | ✅ | ❌ | `tavern/backup.ts`；20k 条目/64 MiB/文件/512 MiB |
| 面板宿主垫片（ModuleLoader/slots/6 primitives/29 `--dsw-*` 映射） | ✅ | ❌ | `packages/panel`，28 tests |
| parity CLI 与合成夹具 | ✅ | — | `scripts/compare-prompts.mjs`、`tests/parity` |

## 2. 未完成 / 推迟

| 能力 | 状态 | 原因 |
| --- | --- | --- |
| 世界书 / 预设编辑与资产导出 UI | 未接线 | chat-demo 目前只接角色卡导入与聊天 |
| 多 Provider 档案、EJS/JSR UI、ZIP 入口 | 未接线 | runtime 已有，UI 待接回 |
| 消息重命名 / 删除、附件、语音、思考/搜索开关 | 移除 | chat-demo 原功能与 Tavern 模型不匹配；显式禁用或隐藏 |
| 组聊 / 群组资产 | 推迟 | 单角色主链路优先 |
| 小说 / 写卡工作台 / 数据银行 | 推迟 v1.1 | 计划非 v1 主链 |
| Mods / IM / 自更新 / 云同步 | 裁剪 | 计划非目标 |
| 本地 ONNX embedding | 推迟 | 远程 embed 可选，不打包 |
| DSH HTTP 路由复用 | 未采用 | 浏览器宿主使用 typed RPC |

## 3. 浏览器矩阵

| 引擎 | OPFS / 根路径聊天 | 说明 |
| --- | --- | --- |
| Chromium | ✅ | root e2e、spike、存储探测通过 |
| Firefox | ✅ | 同上；CORS 预检需允许 `x-stainless-*` 头 |
| WebKit (Playwright) | ❌ | `navigator.storage.getDirectory()` 抛 `UnknownError`（microsoft/playwright#18235）；跳过不等于通过 |

真机 Safari 仍需单独验证；当前证据不能外推。

## 4. 数据与隐私

- 密钥只存 localStorage/内存，不写 OPFS、不写日志、不进导出。
- OPFS 根为 `/dsc`；schema/state/characters/worlds/presets/chats 等布局保留。
- 备份 ZIP 的 runtime 已实现，UI 入口待接回 chat-demo。
- 仓库不包含第三方角色卡、世界书、聊天或密钥；测试只用合成夹具。

## 5. 运行

```sh
pnpm install
pnpm dev
pnpm typecheck
pnpm --filter @dsc/browser-runtime test
pnpm test:parity
pnpm build
pnpm check:bundle
pnpm exec playwright test
```

`pnpm dev` 打开 chat-demo 根路径；`/workspace.html` 已删除。Playwright 需要浏览器缓存；`PLAYWRIGHT_CHROMIUM_EXECUTABLE` 可覆盖 Chromium 可执行文件，仓库不写绝对路径。