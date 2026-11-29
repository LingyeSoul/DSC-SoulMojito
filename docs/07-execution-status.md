# 计划执行状态

> 快照：2026-11-29。本文只记录当前状态、证据与未完成项；不把未接线能力写成完成。能力逐项状态见[能力矩阵](05-capability-matrix.md)，本文不重复。

## 1. 阶段

| 阶段 | 状态 | 说明 |
| --- | --- | --- |
| P0 预研 | 完成（WebKit 受限） | OPFS / Agent / 上下文 / 工具步有实测；WebKit OPFS 受 Playwright 上游缺陷阻断 |
| P1 运行时地基 | 完成 | vendor 纯核心 + 哈希清单、OPFS、恢复、CAS、零 `node:` |
| P2 pi 宿主适配 | 完成（runtime） | LLM、工具、prepareRequest、压缩写回、中止 / usage；浏览器 PluginContext 子集与可复用 AgentSession 已实现 |
| P3 Web 壳集成 | 完成 | chat-demo 壳经 `services/tavern/rpc.ts` 连接 Tavern worker；导入卡、创建聊天、流式回复、刷新恢复 |
| P4 面板与资产 | 完成（界面） | 资料库七个分区（角色、世界书、预设、正则、人设、快捷回复、备份）与设置五个分区都已接线；面板垫片未挂载到界面 |
| P5 ST 对齐 | 基本完成 | swipe / regenerate / continue / impersonate / trigger、STscript、作者注释、提示词查看器已接线；上下文压缩、切换开场白、EJS / JSR 编辑界面未接 |
| P6 硬化 | 部分 | parity、bundle、runtime 测试、三引擎 Playwright 矩阵、密钥 origin 绑定、导入上限、错误边界已落地；vendor 内的 ReDoS 与模板沙箱、worker → 主线程消息校验、CSP 未做 |

## 2. 当前可运行界面

根路径 `/` 是 chat-demo 壳，数据源是 Tavern OPFS：

1. 欢迎页导入角色卡（JSON / PNG / CHARX），或在资料库新建、编辑、复制、导出角色。
2. 设置里保存一份或多份模型服务（Base URL / 模型 / 密钥），可拉取模型列表；密钥绑定端点的 origin。
3. 选一句开场白开始聊天：流式回复、停止、swipe、重新生成、续写、代写；消息可编辑、隐藏、移动、删除、从某条分支。
4. 输入框里以 `/` 开头的是 STscript（如 `/trigger`）。
5. 侧栏：角色卡详情、作者注释、世界书与预设绑定、提示词查看器。
6. 资料库管理世界书、预设、正则、人设、快捷回复，整库 ZIP 备份可合并或替换恢复。
7. 刷新后从 OPFS 重新读取角色与聊天，并回到上次打开的聊天。

## 3. 验证

2026-11-29 在当前工作树上的结果：

| 检查 | 结果 |
| --- | --- |
| `pnpm typecheck` | contracts / browser-runtime / web / panel 全过 |
| `pnpm --filter @dsc/browser-runtime test` | 19 个文件，83 个用例全过 |
| `pnpm test:parity` | 8 个用例全过 |
| `pnpm check:panel` | typecheck 通过，28 个用例全过 |
| `pnpm build` | vendor + runtime + web 成功；产物只有 `index.html` 与 `spike.html`；唯一的警告来自 `pi-ai` 的动态 import（dev 与 production 各报一次） |
| `pnpm check:node` | runtime 1 个文件、web 91 个文件零 `node:` |
| `pnpm check:bundle` | 初始 JS `550,722` 字节（预算 `836,826`） |
| Playwright（Chromium + Firefox + WebKit） | 51 条：34 通过、17 跳过、0 失败，连跑两遍结果一致。Chromium 16 通过，Firefox 16 通过，WebKit 2 通过（两条显式报错路径）+ 15 跳过 |

- 做过变异验证的端到端用例（把对应的保护关掉后变红，恢复后变绿）：`provider-key.spec.ts` 的三条、`import-limits.spec.ts`、`streaming-runs.spec.ts`。
- 错误边界没有写进仓库的测试：没有正当的触发条件，不想为此在产品代码里留后门。它用临时故障注入在真实浏览器里验证过 24 项检查，注入随后全部移除。
- 跳过的 17 条里，15 条是 WebKit 上依赖 OPFS 的用例，2 条是只在 WebKit 运行的用例在 Chromium 与 Firefox 上的跳过；跳过不等于通过。
- 独立代码审查（只读子代理）报出 15 条：P0 0、P1 1、P2 7、P3 7，其中 14 条核实后已修，1 条（开始界面出错时只有重新加载）记为已知限制。安全审计子代理因模型额度中断没有产出；它任务里的密钥路径、导入上限、错误边界三项由代码审查覆盖，解压上限与日志不回显密钥由实现方逐项复核。
- 写这条状态时新写的端到端用例带出一个存储缺陷并已修复：写入被页面关闭打断、只留下空日志时，下次启动会把它判成损坏而拒绝加载；现在空日志会被清理（`fs/atomic.ts`、`core.test.ts`）。

## 4. 与设计文档的偏离

这些是实现的现状，和 `02-implementation-spec.md` 的设计不一致，改哪一边需要决定：

| 项 | 设计 | 现状 |
| --- | --- | --- |
| 密钥与设置存储 | IndexedDB | localStorage（`soulmojito:*`），沿用 chat-demo 的机制 |
| EJS 模板 | v1 不执行 | v1 执行：预设模板经 `new Function` 在 worker 内运行 |
| CSP | 默认只允许自身脚本与样式 | 没有 CSP |
| 面板垫片 | 挂载到界面 | `packages/panel` 实现并有测试，未挂载 |

其余已知安全限制见能力矩阵第 5 节。

## 5. 结论

主链路已闭环：导入、聊天、资料管理、备份、设置在三个引擎上都有端到端证据，WebKit 缺 OPFS 时会显式报错。剩余工作分三类：接回三个未接线的界面；对第 4 节的偏离和 vendor 内的安全限制做决定；真机 Safari / WebKit 的 OPFS 验证。
