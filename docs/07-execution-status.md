# 计划执行状态

> 快照：2026-12-02。本文只记录当前状态、证据与未完成项；不把未接线能力写成完成。能力逐项状态见[能力矩阵](05-capability-matrix.md)，本文不重复。

## 1. 阶段

| 阶段 | 状态 | 说明 |
| --- | --- | --- |
| P0 预研 | 完成（WebKit 受限） | OPFS / Agent / 上下文 / 工具步有实测；WebKit OPFS 受 Playwright 上游缺陷阻断 |
| P1 运行时地基 | 完成 | vendor 纯核心 + 哈希清单、OPFS、恢复、CAS、零 `node:` |
| P2 pi 宿主适配 | 完成 | LLM、工具、prepareRequest、压缩写回、中止 / usage；Agent 托管模式已进入聊天主链路，工具步骤可观测 |
| P3 Web 壳集成 | 完成 | chat-demo 壳经 `services/tavern/rpc.ts` 连接 Tavern worker；导入卡、创建聊天、流式回复、刷新恢复 |
| P4 面板与资产 | 完成 | 资料库九个分区与设置分区都已接线；面板垫片（ModuleLoader / slots / icons / locale / `--dsw-*`）已挂到五个槽位；真实 bundle 提供总览、资产九分区、聊天列表、JSR 三棵脚本树、脚本变量与会话上下文 |
| P5 ST 对齐 | 完成主链路 | swipe / regenerate / continue / impersonate / trigger、STscript（含 `/trigger <member>`、`/gen`、`/message`、`/emote`、`/inject`）、作者注释、提示词查看器、上下文压缩、切换开场白、群聊、美化前端、卡脚本运行器与 helper 桥（读面 + 写面/GM 面）、EJS 预览、MVU 补丁/`$schema` 守卫/`$rules`/撤销与重试已接线 |
| P6 硬化 | 部分 | parity、bundle、runtime 测试、三引擎 Playwright、密钥 origin 绑定、导入上限、错误边界已落地；正则单字符桥接已加固、预设模板默认关闭并迁入卡前端 iframe / 预览沙箱、MVU 任意 JS 规则与 message 前端写面默认关闭并可显式开启；worker → 主线程消息校验与宿主 CSP 未做 |

## 2. 当前可运行界面

根路径 `/` 是 chat-demo 壳，数据源是 Tavern OPFS：

1. 欢迎页导入角色卡（JSON / PNG / CHARX），或在资料库新建、编辑、复制、导出角色。
2. 设置里保存一份或多份模型服务（Base URL / 模型 / 密钥），可拉取模型列表；密钥绑定端点的 origin。
3. 选一句开场白开始聊天：流式回复、停止、swipe、重新生成、续写、代写；消息可编辑、隐藏、移动、删除、从某条分支；聊天菜单可切换开场白、压缩上下文。
4. 侧栏：角色卡详情、作者注释、世界书与预设绑定、提示词查看器、会话模式（Agent 托管）、上下文变量/记忆/MVU 回执、数据银行附件；桌面可拖拽或方向键调宽，窄宽页签换行。
5. 资料库管理角色、群组、世界书、预设（含完整 prompt 字段编辑）、正则、人设、快捷回复、数据银行与整库 ZIP 备份。
6. 群聊：资料库建群、成员启用/禁用、MANUAL / NATURAL / LIST 发言策略、群问候、成员选择器、回复按发言者署名。
7. Agent 托管模式：每聊天可切换；模型可调用角色 / 世界书 / 历史 / 变量 / 记忆 / 数据银行工具，工具可用时系统提示词会追加工具使用策略；Reasoning 与工具步骤按发生顺序交错显示，思考折叠、工具单步可展开；设置可让新聊天默认开启，并配置加载轮数、单轮工具上限、执行方式与工具白名单。
8. 数据银行：导入文本文件、自动分块、词法检索、按聊天附加、提示词注入、Agent 工具检索；不做向量。
9. 美化前端：完整 HTML / 片段 / html 围栏（可夹在正文中，正文保留）在无 `allow-same-origin` 的沙箱 iframe 中运行；iframe 内嵌 TavernHelper 运行（helper 库、同步 getter、变量/消息/角色/世界书/预设/生成/按钮/事件（chat 变量支持嵌套 JSON）、虚拟 localStorage/IndexedDB），最新楼层承载 enabled 卡脚本自动运行（设置可关），群聊楼层按发言者绑卡；虚拟 IndexedDB 小记录进宿主 IDB、>1 MiB 进 OPFS，资源包库跨卡共享，删除角色时清理该卡的私有记录；外部脚本/样式默认固定白名单 + Google Fonts，可在设置中放开任意 HTTPS；支持手动拖拽高度与双击复位；全屏时隐藏预览栏，提供浮动退出按钮并响应 ESC；设置「存储」可清理全部美化前端 localStorage、虚拟 IndexedDB 与共享资源包；持久化申请改在窗口侧调用，Chromium / Edge 可正常申请；宿主只接收 token 匹配的 helper 请求与高度；可切回源码。
10. 输入框里以 `/` 开头的是 STscript（如 `/trigger`）；快捷回复集合可从输入框一键执行。
11. 刷新后从 OPFS 重新读取角色与聊天，并回到上次打开的聊天；输入框草稿从 localStorage 恢复。
12. 侧栏底部的全宽「管理面板」按钮打开统一面板：总览、资料库分区（角色 / 群组 / 世界书 / 预设 / 人设 / 快捷回复 / 正则 / 数据银行 / JSR 脚本 / 剧本 / 写卡工作台 / 小说）、设置（通用 / 模型 / 默认 / 存储 / 关于置末）、聊天列表、JSR 全局/预设/角色脚本树、全局脚本变量、运行开关，以及当前聊天的上下文 / 笔记 / 会话 / 提示词 / 绑定；面板支持别名搜索、键盘闭环与移动端分区跳转。侧栏只有一个滚动区，长列表带分区预览/展开。

## 3. 验证

2026-12-02 在当前工作树（HEAD `ac6bb92` 加上本轮 P1–P3 修复）的结果：

| 检查 | 结果 |
| --- | --- |
| `pnpm typecheck` | contracts / browser-runtime / web / panel 全过 |
| `pnpm --filter @dsc/browser-runtime test` | 35 个文件，263 个用例全过 |
| `pnpm test:parity` | 8 个用例全过 |
| `pnpm --filter @dsc/panel test` | 5 个文件，34 个用例全过 |
| `pnpm build` | vendor + runtime + web 成功；产物只有 `index.html` 与 `spike.html`；唯一的警告来自 `pi-ai` 的动态 import（dev 与 production 各报一次） |
| `pnpm check:node` | runtime worker 1 个文件、web 126 个文件零 `node:` |
| `pnpm check:bundle` | 初始 JS `401,714` 字节（预算 `836,826`）；聊天面、设置、资料库分区、面板宿主与管理面板 bundle 按需加载 |
| Playwright Chromium（定向） | `panel-host.spec.ts` 7 条、`tavern-chat.spec.ts` 2 条、`p0-p1-ui.spec.ts` 4 条、`p0-generation-ui.spec.ts` 1 条、`p1-structured-ui.spec.ts` 1 条全过；完整 60 条矩阵未在本轮重跑 |
| Playwright Firefox / WebKit（上一轮） | 保留 2026-12-01 的 `panel-host.spec.ts` 结果；本轮未重跑。WebKit 的 OPFS 缺陷仍在，跳过不等于通过 |


- 三引擎按项目顺序、单 worker 执行；本机并发跑全套浏览器实例会触发宿主内存耗尽（`VirtualAlloc failed`），不是产品断言失败。

- 重点端到端证据：`draft-retention.spec.ts`（草稿在刷新后恢复；提交中的新输入不被吞；失败发送与错误命令回填）、`panel-host.spec.ts`（合成 bundle 的槽位替换；真实 bundle 打开管理面板；JSR 全局脚本树写入后刷新读回；设置合并 / About 置末 / 全宽入口）、`p0-p1-ui.spec.ts`（别名搜索、键盘闭环、移动端分区跳转、侧栏单滚动、新分区渲染）、`p0-generation-ui.spec.ts`（零副作用试写与带意见重写）、`p1-structured-ui.spec.ts`（候选填入、工作台方案应用与原生 Agent 工具、卡转 MVU、小说大纲/逐场提交/修订/导入续写/LLM 调度/写手子代理）、`card-scripts-bridge.spec.ts`（JSR 整卡 create/replace/delete、character/message 变量、三类型脚本树跨 iframe 读回、character/preset 正则写面）、`frontend-frame.spec.ts`（iframe 内 `TavernHelper.getCharacter`、localStorage 与虚拟 IndexedDB 真实读写、拖拽高度与双击复位、全屏隐藏预览栏与退出）、`frontend-jsr.spec.ts`（enabled 卡脚本在美化前端自动运行、脚本 scope/按钮、`message_received` 事件、`should_stream` 增量与完成事件、自动运行开关）、`frontend-external.spec.ts`（Google Fonts 样式表默认放行；未知脚本默认阻断，开启外部资源后放行）、`frontend-idb.spec.ts`（2 MiB 二进制行按 keyPath 写入 OPFS、sha256/expiresAt 元数据跨刷新读取，资源包库落在共享 scope）、`storage-clear.spec.ts`（设置中清理前端 IndexedDB 与 localStorage）、`frontend-group.spec.ts`（群聊楼层按发言者绑卡并运行脚本）、`agent-mode.spec.ts`、`group-chat.spec.ts`、`data-bank.spec.ts`、`card-scripts.spec.ts`、`panel-resize.spec.ts`、`quick-replies.spec.ts`、`preset-prompts.spec.ts`、`chat-session-controls.spec.ts`。
- 面板运行时证据：`locale.test.ts`（namespace 注册、语言切换、英文/键回退、revision）、`slots.test.ts`（descriptor、inject props、entries、injectSlot 清理）、`loader.test.ts`（`react/jsx-runtime` builtin）、`panel-host.spec.ts` 的真实 bundle 用例。
- 运行时证据：`mvu-guard.test.ts`（`$schema` clamp/step/enum/ro/structure、`$rules` 链式与失败隔离、撤销/重试/直写）、`frontend.test.ts`（srcdoc 的 prelude/storage/IDB/脚本注入/seed 转义）、`tavern-library.test.ts`（整卡 ST 写、预设/全局脚本树、脚本树写与节点补丁、脚本变量表）、`tavern-chat-actions.test.ts`（moveTo / rotate、message 变量按 swipe 隔离）、`managed-agent.test.ts`（托管参数持久化、历史窗口与工具预算）、`tavern-group.test.ts`、`agent-observability.test.ts`、`data-bank-rpc.test.ts`、`mvu.test.ts`、`tavern-stscript.test.ts`、`p0-p1-features.test.ts`（原生工作台会话、剧本分块/绑定/推进、工作台三素材、混合检索、正则作用域、调度器完成/中断恢复）。
- 做过变异验证的端到端用例：`provider-key.spec.ts` 的三条、`import-limits.spec.ts`、`streaming-runs.spec.ts`。
- 错误边界没有写进仓库的测试：没有正当的触发条件，不想为此在产品代码里留后门。它用临时故障注入在真实浏览器里验证过 24 项检查，注入随后全部移除。
- 上一轮完整矩阵中 WebKit 的 50 条跳过，绝大多数是依赖 OPFS 的用例；本轮未重跑完整矩阵，只跑了 Chromium 的 `draft-retention.spec.ts` 定向用例。跳过不等于通过。
- 早先的独立代码审查报出 15 条：P0 0、P1 1、P2 7、P3 7，其中 14 条核实后已修，1 条（开始界面出错时只有重新加载）记为已知限制。

## 4. 与设计文档的偏离

这些是早期设计稿与当前实现的决定记录；`02-implementation-spec.md` 已按当前实现回写，不再保留第二套口径：

| 项 | 早期设计 | 当前实现 |
| --- | --- | --- |
| 密钥与设置存储 | IndexedDB | provider 密钥与设备偏好存 localStorage（`soulmojito:*`）；工作区设置随 `state.json` 存 OPFS |
| 草稿存储 | IndexedDB | localStorage（`soulmojito:draft:*`），每个聊天一条，刷新后恢复 |
| EJS 模板 | v1 不执行 | 默认不执行；卡脚本的 `EjsTemplate` 在卡前端同一个 iframe 内求值，与卡 HTML/卡脚本共享 realm；无卡前端的预设预览走页面侧不透明源沙箱 |
| CSP | 默认只允许自身脚本与样式 | 没有宿主 CSP；美化前端 iframe 自带 CSP |
| Worker 传输 | 31 个 HTTP 路由 + NDJSON + `api.*` 消息 | typed RPC（`tavern.rpc` / `tavern.rpc.result` + 聊天、脚本、Agent、沙箱事件） |
| 聊天消息模型 | chat-demo 的 `parentId` / `selectedChildId` 树 | JSONL 楼层 + `swipes` / `swipeId` + 按楼层分支 / 整聊天检查点 |
| 主线程 OPFS | 壳禁止直接读写 OPFS | `/dsc` 仍只由 Worker 写；页面自有的 `frontend-idb` 大记录根是唯一例外 |
| iframe 沙箱 | `allow-scripts` | `allow-scripts allow-modals allow-forms`，无 `allow-same-origin`；CSP 用 `form-action` 收紧提交 |
| 多标签 | BroadcastChannel 失效推送 + 409 | Web Locks + CAS；没有 BroadcastChannel，冲突返回 typed RPC 错误 |
| 导入/导出 | 导入前快照；导出不含设置 | 导入先校验 `schema.json` 版本并写 `backups/pre-import-*.zip`；导出含 `state.json` 设置，密钥/草稿仍不在包内 |
| Agent 工具 | 角色/世界书/历史、记忆、变量、剧本、MVU、游戏、deduce | 11 件：角色、世界书、历史、变量、记忆、数据银行、剧本读写；`tavern_deduce`、MVU 结算与游戏工具未注册 |
| 子代理 | `tavern_deduce` 2–5 个，并发上限 3 | 未实现；Agent 实例只有普通运行与托管运行 |
| 聊天附件 | `/dsc/attachments/` 内容寻址 | 未实现，v1.1 再定 |
| 宿主 facade | 14 个服务 | 4 个：`llm` / `sessions` / `tools` / `logger`；其他能力在独立模块 |
| 数据银行 | 远程 embedding | 仅词法检索；记忆侧已支持远程嵌入，数据银行向量与本地 ONNX 仍暂缓 |
| IM | 非目标 | 按用户要求暂缓 |

其余已知安全限制见能力矩阵第 5 节。

## 5. 结论

主链路与 ST 兼容主能力已闭环：角色卡、世界书、预设、正则、人设、群聊、数据银行、聊天、备份、设置、Agent 托管模式与可配置加载轮数 / 工具预算、美化前端、JSR 写面/GM 面、MVU 守卫/规则/撤销与重试、面板宿主垫片与管理面板 bundle 都有当前证据；本轮跑了 Chromium 的草稿定向用例，Firefox / WebKit 的上一轮矩阵不作为本次证明。WebKit 缺 OPFS 时仍显式报错。

已补齐：剧本游玩（TXT/MD/EPUB、分块、绑定、进度、Agent 工具与提示词注入）、写卡工作台（角色卡/世界书/预设 diff、批准写入、角色试演、原生 Agent 会话与 inventory/read/propose 工具、卡转 MVU 与状态栏渲染）、AgentNovel（大纲、原作导入续写、逐场正文、不可变提交、待确认修订、阅读投影、后台单元调度与 pause/resume/stop、LLM 通过 claim/commit 工具编排、W1 纯稿 / W2 自提交写手子代理 + body read/search / 跨小说 library search 检索工具 + 每本小说可配 1–4 的并发批量草稿、按序提交、跨小说 canon 合并与移除、正文 canon 抽取/冲突检测/待审提案）、远程记忆嵌入与混合检索、usage 压缩闸门与 RP curator，以及 JSR character/preset 正则写面。

仍未迁移：游戏 / Mods、聊天附件、Agent 子代理与 MVU 结算/游戏工具、BroadcastChannel 失效推送、本地 ONNX 与数据银行向量、IM。它们不阻塞当前角色扮演主链路，但不应被写成已完成。