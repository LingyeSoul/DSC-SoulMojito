# 计划执行状态

> 快照：2026-11-28。本文只记录当前状态、证据与未完成项；不把未接线能力写成完成。
>
> **2026-11-28 变更：独立 `/workspace.html` 已删除；根路径 `/` 的 chat-demo 已接入 Tavern worker / typed RPC / OPFS。**

## 1. 阶段

| 阶段 | 状态 | 说明 |
| --- | --- | --- |
| P0 预研 | 完成（WebKit 受限） | OPFS/Agent/上下文/工具步有实测；WebKit OPFS 受 Playwright 上游缺陷阻断 |
| P1 运行时地基 | 完成 | vendor 纯核心 + 哈希清单、OPFS、恢复、CAS、零 `node:` |
| P2 pi 宿主适配 | 完成（runtime） | LLM、工具、prepareRequest、压缩写回、中止/usage；浏览器 PluginContext 子集与可复用 AgentSession 已实现 |
| P3 Web 壳集成 | 完成（主链） | chat-demo `services/chat/store.ts` 改为 Tavern-backed；根路径 `/` 导入卡、创建聊天、流式回复、刷新恢复 |
| P4 面板与资产 | 部分完成 | 面板垫片/主题映射完成；角色卡导入已接回，世界书/预设编辑与导出 UI 未接 |
| P5 ST 对齐 | 部分完成 | UI 支持 swipe/regenerate/continue；impersonate、EJS/JSR UI、ZIP 入口未接 |
| P6 硬化 | 部分完成 | parity、bundle、runtime/unit/root e2e、Chromium/Firefox；WebKit OPFS 仍受限 |

## 2. 当前可运行界面

根路径 `/` 是 chat-demo 壳，数据源为 Tavern OPFS：

1. 设置中配置 OpenAI 兼容 Base URL/model/key。
2. 侧边栏或欢迎页导入角色卡 JSON/PNG。
3. 选择角色后发送消息；从欢迎页发送会自动创建 Tavern 聊天。
4. 流式正文、停止、重新生成、续写、消息版本切换已接线。
5. 刷新后从 OPFS 重新读取角色与聊天。

当前未接回：世界书/预设编辑、资产导出、多 Provider 档案、EJS/JSR UI、ZIP 备份入口、消息重命名/删除、附件/语音/思考/搜索开关。

## 3. 验证

- `pnpm typecheck`：contracts/runtime/web/panel 全过。
- `pnpm test`：runtime 39 + panel 28。
- `pnpm test:parity`：8。
- `pnpm build`：vendor + runtime + web 成功；产物无 `workspace.html`。
- `pnpm check:node`：runtime 1 个文件、web 91 个文件零 `node:`。
- `pnpm check:bundle`：main `488,598` bytes（预算 `836,826`）。
- Playwright：16 passed / 8 skipped；`tavern-chat.spec.ts` 覆盖根路径导入、流式、刷新恢复；WebKit OPFS 相关跳过。

## 4. 能力位置

| 项 | 状态 | 位置 |
| --- | --- | --- |
| Tavern store / OPFS / CAS / 恢复 | 完成 | `browser-runtime/src/tavern/store.ts`、`fs/` |
| ST prompt / lore / macros / sampling | 完成 | `prompt.ts`、vendor `tavern-*` |
| 流式生成、abort、usage | 完成 | `generate.ts`、`rpc.ts` |
| swipe / regenerate / continue / impersonate | runtime 完成；UI 前三项完成 | `chat-actions.ts`、`services/chat/store.ts` |
| EJS preset 渲染 + JSR `template.render` | runtime 完成；UI 未接 | `template/` |
| JSR 沙箱、generate/slash 宿主操作 | runtime 完成；UI 未接 | `tavern/scripts.ts`、`script.*` |
| 整库 ZIP 备份/恢复 | runtime 完成；UI 未接 | `tavern/backup.ts`、`backup.*` |
| 多 provider 档案 | runtime 完成；chat-demo 单组设置 | `spike/settings.ts` |
| chat-demo services 接入 | 完成 | `services/tavern/rpc.ts`、`services/chat/store.ts` |

## 5. 结论

当前架构回到“chat-demo 唯一壳 + Tavern runtime 后端”；root e2e 已证明导入、流式与 OPFS 刷新链路。剩余工作主要是把已存在的 runtime 能力接回 chat-demo 的资产/设置/脚本 UI，而不是重建另一套壳。真机 Safari/WebKit OPFS 仍是上游阻塞。