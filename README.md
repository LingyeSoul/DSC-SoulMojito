# DSC-SoulMojito

浏览器内运行的角色扮演工作台：以 `chat-demo` 为唯一前端壳，以 `pi` 的 Agent 循环为内核，复用 `DSH-SoulMojito` 的角色卡、世界书、预设、聊天与工具逻辑。独立 `/workspace.html` 已删除；根路径 `/` 的 chat-demo 已接上 Tavern worker / typed RPC / OPFS。

> 状态（2026-12-02）：根路径 `/` 是完整的本地优先酒馆。角色卡（JSON / PNG / CHARX）、世界书、预设（含完整 prompt 字段编辑与 EJS 预览）、正则、用户人设、快捷回复都能导入、编辑、导出；群组可导入导出；数据银行可导入、检索与按聊天附加；可保存多份模型服务档案并拉取模型列表，输入框可直接切换模型与思考强度；聊天支持流式、中止、swipe、重新生成、续写、代写、编辑 / 隐藏 / 移动消息、分支与检查点、STscript（含 `/trigger <member>`、`/gen`、`/message`、`/emote`、`/inject`）、作者注释、提示词查看器、上下文压缩与开场白切换；侧栏底部的「管理面板」全宽按钮把资料库九分区、设置分区、聊天列表、JSR 全局/预设/角色脚本树、全局脚本变量与会话上下文收在同一个入口；Agent 托管模式可每聊天切换或设为新聊天默认，模型能调用角色 / 世界书 / 历史 / 变量 / 记忆 / 数据银行工具，工具步骤随回复显示；群聊支持 MANUAL / NATURAL / LIST 发言策略与成员署名；MVU 变量结算与回执、`$schema` 守卫与 `$rules`（任意 JS 规则默认关闭）、卡脚本 helper 桥的读面 / 写面 / GM 面已接线；EJS 默认不执行，卡脚本模板在卡前端 iframe 内求值；美化前端在无 same-origin 的沙箱 iframe 中运行；数据银行是词法检索（无向量）；侧面板可拖拽调宽；整库 ZIP 备份可合并或替换恢复。界面有简体中文 / English、浅色 / 深色 / 跟随系统，桌面与移动两套布局。仍未迁移：小说 / 写卡工作台 / 剧本游玩 / 游戏 / Mods；IM 与向量检索暂缓。

## 目标

- **纯静态、零后端**：打开页面即可用；数据存在 OPFS，密钥留在浏览器，只发往用户选择的模型供应商。
- **兼容 SillyTavern 资产**：角色卡 V2/V3、世界书、预设、正则、JSONL 聊天可导入导出，尽量无损往返。
- **原生 Agent**：工具调用、流式思考、可中止、可压缩，由 `pi-agent-core` 驱动，而不是另造循环。
- **双宿主共享核心**：浏览器宿主与现有 DSH 插件共用同一份业务逻辑，只替换宿主适配层。

## 非目标（v1）

IM（QQ / 微信 / OneBot）、自更新、本地 ONNX embedding、Mods 的 HTTP 子路由与 git 安装、多用户与云同步。

## 本地开发

要求 Node `>=22.19`、pnpm `12.21`。

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev` 会先用 TypeScript 5.6 构建 vendor 的 `lib/`，再启动 `@dsc/web` 的 rspack dev server，并自动打开 `http://127.0.0.1:8090/`（chat-demo 壳）。`/workspace.html` 已删除。

本地联调可另开终端启动 OpenAI 兼容 mock：

```bash
node tests/openai-compatible-server.ts
```

设置里填 Base URL `http://127.0.0.1:8791/v1`、模型 `test-model`、key `test-key`。生产构建用 `pnpm build`，静态产物在 `packages/web/dist`；OPFS 需要 HTTPS（`localhost` 除外）。

## 文档

| 文档 | 用途 |
| --- | --- |
| [实现计划](docs/01-implementation-plan.md) | 阶段、WBS、里程碑、质量门禁、风险与止损 |
| [实现说明](docs/02-implementation-spec.md) | 架构、契约、数据真源、pi 适配、UI / 构建 / 安全 |
| [参考说明](docs/03-references.md) | 上游证据、版本、许可证、复核命令 |
| [P0 预研报告](docs/04-p0-report.md) | 四项 spike 的实测证据、缺口与风险 |
| [能力矩阵](docs/05-capability-matrix.md) | 当前可用链路、未接线能力、浏览器支持与运行命令 |
| [升级说明](docs/06-upgrade-notes.md) | 上游 pin、vendor 同步、升级复核命令 |
| [执行状态](docs/07-execution-status.md) | 各阶段状态、证据、刻意偏离与剩余工作 |

## 关键决策

1. **运行时**：`pi-agent-core` + `pi-ai` 在浏览器 Worker 内运行；不使用 Node 版 `pi-coding-agent`。
2. **真源**：聊天与资产由 `TavernStore`（OPFS）拥有；pi Agent 只是运行时，不持久化会话。
3. **界面**：`packages/web` 的 chat-demo fork 是唯一前端壳；根路径 `/` 已通过 `services/tavern/rpc.ts` 与 Tavern worker 接上 OPFS/流式链路，独立 workspace 已删除。
4. **复用**：vendor `tavern-format/macros/lore/pipeline/script/jsr` 纯核心（哈希清单）；浏览器宿主使用 typed RPC + OPFS，不搬 31 个 Node HTTP 路由。
5. **对照**：DSH 插件保留为 parity oracle；同一夹具的提示词与行为对齐是发布门禁。
6. **供应商**：OpenAI 兼容端点为一等公民，用户自填 Base URL、API key 与模型；浏览器直连，密钥只存 localStorage 并绑定端点的 origin（换主机必须重新输入），CORS 被拒时明确报错，不做隐藏中继。

## 计划结构

```text
packages/
  web/               # chat-demo fork（React 19），唯一前端壳
  panel/             # 管理面板宿主垫片（ModuleLoader / slots / icons / locale）
  browser-runtime/   # Worker：OPFS、Tavern store、pi 适配、typed RPC
  contracts/         # API 与宿主契约类型
vendor/
  dsh-soulmojito/    # 纯核心 vendor + manifest.json
docs/
```

## 下一步

按[能力矩阵](docs/05-capability-matrix.md)第 2、5 节收口：剩余内容生产面（游戏 / Mods）、需要决策的安全项（世界书关键词 ReDoS、worker → 主线程消息校验、宿主 CSP），以及真机 Safari / WebKit 的 OPFS。记忆远程嵌入、剧本、小说与原作导入续写、LLM 工具编排的后台调度器、W1/W2 写手子代理、跨小说检索、可配 1–4 并发度、跨小说 canon 合并与正文 canon 抽取/冲突检测、原生工作台 Agent 会话、卡转 MVU 与状态栏均已落地；本地 ONNX、数据银行向量与 IM 按当前范围暂缓。NDJSON 不再保留第二套传输。

## 许可证

本项目将复用 GPL-3.0 的 `DSH-SoulMojito` 代码，因此整体必须保持 GPL-3.0 兼容；`chat-demo` 与 `pi` 为 MIT，分发时保留其版权与许可声明。仓库根已包含 `LICENSE`（GPL-3.0）与 `NOTICE`（第三方声明）。
