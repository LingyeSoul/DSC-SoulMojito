# 计划执行状态

> 快照：2026-11-28。本文只记录当前状态、证据与未完成项；不把未接线能力写成完成。

## 1. 阶段

| 阶段 | 状态 | 说明 |
| --- | --- | --- |
| P0 预研 | 完成（WebKit 受限） | OPFS/Agent/上下文/工具步有实测；WebKit OPFS 受 Playwright 上游缺陷阻断 |
| P1 运行时地基 | 完成 | vendor 纯核心 + 哈希清单、OPFS、恢复、CAS、零 `node:`、e2e |
| P2 pi 宿主适配 | 主链完成 | LLM、工具、prepareRequest、压缩写回、中止/usage；DSH `PluginContext`/持久 Agent 会话未采用 |
| P3 Web 壳集成 | 主链完成 | workspace 真实聊天；typed RPC 替代 NDJSON/HTTP 路由；chat-demo 服务层未替换 |
| P4 面板与资产 | 完成 | 面板垫片/主题映射；资产导入/编辑/导出；响应式 |
| P5 ST 对齐 | 部分完成 | swipe/regenerate/continue/impersonate、采样映射、裁剪清单；JSR iframe 未接线 |
| P6 硬化 | 部分完成 | parity、bundle、文档、Chromium/Firefox 矩阵；WebKit OPFS 仍受限 |

## 2. 当前可运行链路

`/workspace.html`：

1. 导入角色卡 JSON/PNG、世界书 JSON、预设 JSON。
2. 选择角色/世界书/预设，新建聊天，看到开场白。
3. 输入消息，调用 OpenAI 兼容端点（或 e2e mock），流式显示正文。
4. 消息落入 OPFS，刷新后可重新打开。
5. regenerate / swipe / continue / impersonate、压缩摘要、JSON 资产编辑与导出。
6. Provider 档案、密钥存 IndexedDB。

## 3. 验证

- `pnpm typecheck`：contracts/runtime/web/panel 全过。
- `pnpm test`：runtime 39 + panel 28。
- `pnpm test:parity`：8。
- `pnpm build`：vendor + runtime + web 成功。
- `pnpm check:node`：runtime/web 产物零 `node:`。
- `pnpm check:bundle`：559,204 / 836,826 bytes。
- Playwright：16 passed / 8 skipped（WebKit OPFS 相关跳过；详见能力矩阵）。

## 4. 未完成 / 刻意偏离

| 项 | 状态 | 原因 / 下一步 |
| --- | --- | --- |
| DSH `PluginContext` 子集 | 完成（浏览器子集） | `tavern/host-context.ts` 提供 llm/sessions/tools/logger；RPC 生成与 Agent 工具均走该上下文，不搬 31 个 Node 路由 |
| 每聊天持久 `Agent` | 完成（Agent 模式） | `agent/runner.ts` 可复用 `AgentSession`；worker 按 character/chat/provider 缓存，事件仍投影为 `AgentEvent` |
| NDJSON API 桥 / chat-demo services 替换 | 未采用 | 不保留第二套 HTTP/NDJSON 传输；workspace 直接走 typed RPC，流式/abort/blob URL 已由新壳交付 |
| 多 provider 档案 | 完成 | IndexedDB `profile:<id>` + active 指针；workspace Provider 卡片切换/新建/删除 |
| JSR iframe | 完成（v1 子集） | 卡脚本树 + 快照/变量/消息/角色/frame.prefs + generate/abort/slash/template.render；未实现命令显式报错 |
| 备份 ZIP / 恢复 | 完成 | `backup.export`/`backup.import`；整库 ZIP、replace 恢复、workspace 导出/导入按钮与 e2e |
| 真机 Safari / WebKit OPFS | 阻塞 | Playwright WebKit `getDirectory()` 失败（#18235）；矩阵已跑，OPFS 用例显式跳过，不能造假通过 |

## 5. 结论

v1 主链可运行并有 e2e 证据；计划中的 DSH HTTP/PluginContext 原样复用路线被 typed RPC + 纯核心 vendor 取代，必须按能力矩阵阅读，不能把“31 路由未搬”误读成已完成。JSR 已支持 v1 沙箱子集、generate/abort/slash 与 EJS；整库 ZIP 备份/恢复已接线；真机 Safari/WebKit OPFS 仍是上游阻塞，NDJSON/chat-demo 服务层按文档决策不保留第二套传输。
