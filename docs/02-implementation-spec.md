# 实现说明（设计契约）

> 状态：当前实现契约（2026-12-02 回写）。本文是实现契约；代码落地后按实际实现修订，但不得静默偏离。计划、门禁与风险见 [实现计划](01-implementation-plan.md)。

## 1. 架构

```mermaid
flowchart LR
  subgraph Browser
    UI["chat-demo 壳（React 19）<br/>消息 / 输入 / 设置 / 移动端"]
    Panel["管理面板<br/>宿主垫片挂载"]
    W["Web Worker<br/>业务核心 + typed RPC"]
    S["OPFS<br/>TavernStore 真源"]
    A["pi-agent-core<br/>Agent + 工具循环"]
    P["pi-ai<br/>provider 流式"]
  end
  API["模型供应商 API"]
  R["显式代理（可选，用户配置）"]
  UI -->|API 桥| W
  Panel -->|同一 API| W
  W --> S
  W --> A
  A --> P
  P --> API
  P -.->|用户显式配置时代理| R
```

| 层 | 职责 | 禁止 |
| --- | --- | --- |
| 壳（`packages/web`） | 渲染、输入、设置、移动端、工具步展示 | 直接读写 `/dsc` OPFS；页面自有的 `frontend-idb` 大记录根除外；直接调用 pi |
| 面板（`packages/panel`） | 资产与配置管理 | 复制业务逻辑；绕过 API |
| Worker（`packages/browser-runtime`） | 业务核心、typed RPC、Agent、存储写入 | DOM 访问；持有仅主线程可用的对象 |
| 存储（OPFS） | 聊天、资产、备份 | 作为 UI 缓存 |
| pi | 循环、工具执行、供应商流 | 持久化会话真源；代替业务规则 |

## 2. 决策

| 编号 | 决策 | 理由 | 否决项 |
| --- | --- | --- | --- |
| D1 | 浏览器内 `pi-agent-core` + `pi-ai` | agent-core 无 Node 依赖；pi-ai 对 Node 模块做惰性加载；pi-web-ui 已验证浏览器组合 | `pi-coding-agent` 有 33 个 `node:` 说明符，不能进页面 |
| D2 | TavernStore 是唯一真源 | 避免与 pi 会话树双写；压缩、分支、回执由我们控制 | 用 pi SessionManager 持久化聊天 |
| D3 | fork chat-demo 作为壳 | React 19 同栈（fork 时升级）；楼层与 swipe 可映射到现有消息视图；省掉 10k 行聊天天面 | 从零写壳；用 Lit 的 pi-web-ui |
| D4 | typed RPC 进 Worker | 浏览器宿主不搬 31 个 Node HTTP 路由；方法、参数与结果由 `@dsc/contracts` 单点约束，测试继续用真实 handler | 在 Worker 内重建 REST 服务层与 NDJSON 桥 |
| D5 | 面板整体挂载 | 28 个分区、20.7k 行客户端代码，逐屏重写不划算 | 重写面板 |
| D6 | 与 DSH 共享核心 | 一份业务逻辑，两个宿主适配层 | 复制核心后各自演化的双仓库 |
| D7 | DSH 作为 parity oracle | 现有插件是行为基准 | 只靠新实现的自测 |
| D8 | 浏览器产物零 `node:` 导入 | 防止 Node 依赖悄悄回潮 | 只在运行时 polyfill |
| D9 | 上游精确 pin | pi 与 chat-demo 都在快速演进 | 跟随 latest |
| D10 | OpenAI 兼容端点为一等供应商 | 用户自填 Base URL、API key、模型；浏览器直连 `openai-completions` 的 `streamSimple`；CORS 被拒显式报错；密钥只留 localStorage 并绑定端点 origin | 内置隐藏 relay；只支持单一内置供应商 |

## 3. 进程与消息模型

### 3.1 线程

- **主线程**：React 渲染、Blob URL 生命周期、iframe 管理。Tavern 数据只经 typed RPC 读写 OPFS；唯一例外是页面自有的 `frontend-idb` 大记录根（>1 MiB 的卡内虚拟 IndexedDB 行），它不属于 `/dsc` 真源。
- **专用 Worker（每标签一个）**：业务核心、typed RPC、Agent、`/dsc` OPFS 写入。无 DOM。
- **iframe（sandbox）**：美化前端、卡脚本、Mods 面板、游戏视图。实际沙箱为 `allow-scripts allow-modals allow-forms`，不给 `allow-same-origin`；卡前端 CSP 继续用 `form-action` 收紧表单提交。
- **多标签**：Web Locks 串行化写入；聊天 revision CAS 保持冲突检测。没有 BroadcastChannel 失效推送，其他标签在下一次读取或刷新时看到新状态；Web Locks 不可用时明确拒绝并发写入，不静默降级。

### 3.2 消息协议

| 消息 | 方向 | 载荷 |
| --- | --- | --- |
| `tavern.rpc` | main → worker | `protocol, id, method, params` |
| `tavern.rpc.result` | worker → main | `protocol, id, ok, value` 或 `ok: false, error` |
| `agent.run` | main → worker | `runId, prompt, provider, canonicalContext, tavernSession?` |
| `agent.abort` | main → worker | `runId` |
| `agent.text` / `agent.context` / `tool.execution` / `agent.finished` / `agent.aborted` / `agent.failed` | worker → main | 运行、上下文与工具事件 |
| `storage.probe` / `storage.result` | main ↔ worker | `probeId` 与探测结果 |
| `tavern.sandbox` / `tavern.sandbox.result` | worker → main → worker | EJS 沙箱载荷与结果 |
| `tavern.chat.delta` / `tavern.chat.tool` / `tavern.chat.finished` / `tavern.chat.failed` / `tavern.chat.aborted` | worker → main | 聊天生成事件 |
| `tavern.script.event` | worker → main | 脚本生成进度 |

约定：

- 所有消息带 `protocol`；版本不匹配时 `parseMainToWorker` 直接拒绝，不做兼容猜测。
- 大二进制（角色卡、备份、头像）走结构化克隆的 `Uint8Array`；当前不使用 transfer list，也不实现流式背压。
- 生成流由 `tavern.chat.*` 增量与终态事件推送；中止由 `chat.abort` / `agent.abort` 触发 Worker 侧 AbortController。
- 请求与响应对象必须可结构化克隆；不把 Worker 句柄、函数或仅主线程对象放进载荷。

## 4. 数据真源与目录

### 4.1 真源

| 数据 | 位置 | 说明 |
| --- | --- | --- |
| 聊天（JSONL）、世界书覆盖层、脚本树副本、操作回执 | OPFS `/dsc/` | 唯一真源；单写者 |
| 角色卡、世界书、预设、正则、人设、群组 | OPFS `/dsc/` | 与 DSH 数据根同构，便于迁移 |
| 附件原件 | 未实现（v1.1） | 设计目标为 `/dsc/attachments/` 内容寻址；当前聊天没有附件模型 |
| 工作区设置（世界书/预设/Agent 默认等） | OPFS `/dsc/state.json` | 随整库备份导出 |
| 设备偏好、provider 密钥 | localStorage | 主题/语言/发送键；密钥绑定端点 origin；不入 OPFS/备份；不写日志 |
| 草稿 | localStorage | 每个聊天一条，页面刷新后恢复；不入备份 |
| 运行时 Agent 消息 | 内存 | 从聊天重建；不持久化 |

**禁止**把聊天消息再写进 IndexedDB；**禁止**让 pi 的消息数组成为可恢复数据的来源。

本表按当前实现回写；仍未实现项与早期设计的偏离记录在[执行状态](07-execution-status.md)第 4 节。

### 4.2 目录布局

```text
/dsc/
  schema.json
  state.json
  characters/<name>.<png|charx|json>
  worlds/<name>.json
  presets/<name>.json
  chats/<character>/<chat>.jsonl
  chats/<character>/<chat>.jsonl.worlds.json
  chats/<character>/<chat>.jsonl.scripts.json
  groups/<name>.json
  personas/<name>.json
  personas/avatars/<name>.<ext>
  backups/<timestamp>.zip
```

布局与 DSH 的 `soulmojito/` 数据根同构；`groups/`、`personas/`、`schema.json` 与 `backups/` 是浏览器宿主已落地的扩展；`attachments/` 尚未实现。

### 4.3 迁移与备份

- 导入：复用整库 ZIP；校验全部条目与 `schema.json` 版本后先写 `backups/pre-import-<timestamp>.zip` 快照，再执行 merge/replace；replace 保留 `backups/`，只清其余子树。
- 导出：包含 `state.json` 设置与聊天/资产；密钥不在 OPFS，因此不在包内；草稿在 localStorage，也不在包内。
- 版本：`schema.json` 当前只接受 `version: 1`；未知版本在启动/首次 RPC 时显式失败，破坏性迁移需补前向迁移与回滚。
- 冲突：typed RPC 没有 HTTP 409；CAS 重试后仍冲突则返回错误，UI 提示，不静默覆盖。

## 5. 宿主适配契约

`PluginContext` 在浏览器宿主里只实现业务需要的子集；当前 facade 有 4 个服务，其他能力在独立模块里实现。

| 服务 | 浏览器实现 | 说明 |
| --- | --- | --- |
| `llm` | `streamChatCompletion` | ST 生成与 Agent 共用 provider runtime |
| `sessions` | 聊天 JSONL 读写 | `agent.run` 探针按聊天/provider 复用 Agent；托管生成每轮创建一个 Agent，绑定表在 Worker 内存 |
| `tools` | `createTavernTools` + `data_bank_search` | 11 件，按聊天身份绑定 |
| `logger` | 结构化 console | 不记录密钥与正文 |

`systemPrompt`、`agentPresets`、`compaction`、`sessionProjections`、`sessionTitle`、`commands` 由独立模块实现；`webServer` 由 typed RPC 取代；`subagents` 未实现；`workspaceRegistry` 不迁移。

生命周期：

1. 页面首次 RPC → 懒创建 Worker → 初始化 OPFS/Web Locks → 恢复日志 → `bootstrap` 返回设置与资产摘要。
2. 打开聊天 → `chat.read` → 构建渲染视图；托管生成每轮创建 Agent。
3. 关闭聊天 → 中止运行 → 释放视图；`agent.run` 的绑定表按 provider key 复用，托管生成不保留 Agent。
4. 页面卸载 → 尽力 abort；写入在 Worker 内完成，不依赖卸载钩子。

## 6. LLM 适配

### 6.1 通路

- 模型目录：`pi-ai` 的模型注册表 + 自定义 OpenAI 兼容端点；Base URL、API key、模型三项由用户配置。
- 密钥：localStorage，绑定端点 origin；`getApiKey` / `StreamOptions.apiKey` 动态解析；不进入 OPFS、备份与导出、日志。
- 流式：`models.streamSimple`；一次性：`complete`；OpenAI 兼容端点走 `openai-completions` 适配器的 `streamSimple`。
- 浏览器直连：DeepSeek 已由 chat-demo 验证；Anthropic 需要浏览器直连头；OpenAI 兼容端点默认直连。
- CORS：被拒时显式报错（provider、model、状态码），不自动改道、不内置隐藏 relay；只有用户显式配置代理 URL 时才走代理。
- 重试：仅对瞬时网络错误做有界重试；错误信息包含 provider、model、状态码与响应体摘要。

### 6.2 ST 采样映射

| ST 参数 | pi-ai 映射 | 限制 |
| --- | --- | --- |
| `temperature` | `StreamOptions.temperature` | 全 provider |
| `maxTokens` | `StreamOptions.maxTokens` | 全 provider |
| `top_p` / `top_k` / `min_p` / `repetition_penalty` | `samplingParams` | 仅 OpenAI 兼容适配器 |
| `stop` / `logit_bias` | 供应商专属；pi-ai 未建模 | 不支持时在 UI 显式警告，不静默丢弃 |
| `seed` | 当前适配器不支持 | 直接从预设中淘汰，不发送也不告警 |

ST 的提示词装配仍走 `tavern-pipeline`；Agent 模式的 system 分面与预注入走我们现有的组合器。

### 6.3 缓存与用量

- 保留 prompt caching 语义（pi-ai 的 cache retention）。
- usage 从 pi-ai 事件映射到现有统计面；缺失时 UI 显示按文本估算的 token 数并标注“estimated”，不冒充供应商返回的真值。
- 错误映射到现有 UI 错误码；保留供应商原文供排查。

## 7. Agent 运行时

### 7.1 实例与状态

- `agent.run` 探针每聊天/provider 复用 Agent；聊天主链路的托管生成每轮从已存聊天重建并创建一个 Agent，不持久化会话。
- 初始 `messages` 从聊天 JSONL 的活动分支重建；托管生成用 `managedSeedOf` 装载请求，普通 Agent 路径用 `prepareRequest` 注入规范上下文，防止运行时与真源漂移。
- 只展示的 process / tool 步骤写入 `trace` / `tools`，不进入存储正文；托管生成由 `managedSeedOf` 从已存 JSONL 重建请求。
- **不使用** `pi-coding-agent` 的 `SessionManager`；不产生第二份会话文件。

### 7.2 事件映射

| pi 事件 | 我们的投影 |
| --- | --- |
| `agent_start` | run 开始；写回执 |
| `turn_start` | turn 开始；建立临时楼层 |
| `message_start` / `message_update` / `message_end` | assistant 正文 / 思考 / usage |
| `tool_execution_start` / `update` / `end` | process 节点；工具步 UI |
| `turn_end` | 结算触发；写楼层 |
| `agent_end` | run 结束；正文候选收尾 |
| abort / error | 恢复与回滚路径 |

投影器继续使用现有的 `HostSessionEvent` 语义；适配层只做形状转换，不复制业务判断。

### 7.3 压缩

- 触发：按 token 预算与轮次阈值；预算用 pi-ai 的 usage 与本地估算。
- 生成：单次摘要调用，模板沿用 RP 检查点摘要。
- 写回：摘要写入聊天元数据；`prepareRequest` 用摘要 + 近期楼层重建上下文。
- 失败：保留原上下文并如实报错；不把普通压缩冒充主动遗忘。

### 7.4 中止、重生成与候选

- 中止：`chat.abort` / `agent.abort` → Worker AbortController → Agent abort；已落盘内容不回滚，未完成的操作按现有回执恢复。
- 重生成：沿用现有生成运行时；旧 turn 写入先回滚，新 turn 失败时恢复旧状态；回滚计划落 OPFS。
- 候选：消息的 `swipes` / `swipeId` 记录继续使用；只有选中正文进入上下文。
- MVU 结算与脚本推进的禁用边界保持不变。

### 7.5 子代理

- `tavern_deduce` 与宿主 SubAgent 注册点未实现；小说写手子代理是本地独立 Agent（W1 纯稿 / W2 自提交），不复用宿主 subagent seam。
- AgentNovel 以 panel-driven 方式实现（大纲规划、原作导入续写、逐场正文提交、待确认修订），并带后台单元调度器：LLM 通过 novel_unit_claim/novel_body_commit 工具 claim/commit，run/units 持久化并支持 pause/resume/stop；同一作者 Agent 可通过 novel_writer_delegate 派发独立写手子代理（W1/W2，每单元最多 3 次），W1 写手只返回 paragraphs，由作者提交；W2 写手用独立的 novel_body_read/novel_body_search/novel_library_search/novel_body_commit 工具检索并自提交，提交后作者停止。作者还可用 novel_writer_batch 并发派发 W1 写手，草稿按场景顺序提交；批量并发度按每本小说的 writerConcurrency（1–4）钳制。跨小说 canon 通过 novel_canon_merge 从源小说大纲/既有 canon 幂等合并到目标，源小说不被修改，作者/写手可读当前 canon；正文 canon 抽取会生成 pendingCanon 提案，确定性冲突检测标注 opposite polarity/predicate 与数字不一致，应用由主人显式确认。
- 写卡工作台覆盖角色卡/世界书/预设的 plan-first 编辑、inventory/read/propose 工具驱动的原生 Agent 会话，以及卡转 MVU（statusTemplate/initialVariables + 新聊天播种 + 状态栏渲染）。
- Agent 实例只出现在普通运行（`agent/runner.ts`）与托管运行（`tavern/managed-agent.ts`）。
- 若后续启用，子 Agent 必须复用同一 abort 传播与 provider 预算。

## 8. 工具层

### 8.1 清单与裁剪

工具以现有注册点为准，P2 冻结浏览器清单。

| 组 | 工具 | v1 |
| --- | --- | --- |
| 角色 / 世界书 / 历史 | `tavern_character_get`、`tavern_lore_search`、`tavern_history_search` | ✅ |
| 记忆 | `memory_search`、`memory_write` | ✅ |
| 变量 | `variable_get`、`variable_set`、`variable_list` | ✅ |
| 数据银行 | `data_bank_search` | ✅ |
| 剧本 | `tavern_script_read`、`tavern_script_advance` | ✅ |
| 多 Agent | `tavern_deduce` | ❌ 未实现 |
| MVU | `tavern_variable_settle` | ❌ 未实现（结算走回复解析，不是 Agent 工具） |
| 游戏 | `game_*` 七件 | ❌ 未迁移 |
| 写卡工作台 | `workbench.*` RPC（角色卡/世界书/预设）+ `workbench.native.*` | ✅ panel-driven + 原生 Agent 会话 |
| IM | `im_*` 四件 | ❌ 裁剪 |
| 前端桥 | `tavern_helper` | 不是 Agent 工具 |

### 8.2 参数与执行

- 工具参数直接使用 JSON Schema（`type: "object"`、`properties`、`required`）。
- 执行上下文（session / character / chat 绑定）由 Worker 注入，模型参数不能伪造身份。
- 失败必须 `throw`，由 pi-agent-core 标记 `isError`；不把错误文本当成功内容返回。
- 返回 `{ content, details }`；现有对象输出转成文本 JSON + details。
- 文件写入由文件级 Web Locks 保护；托管模式按设置选择 `sequential`（默认）或 `parallel`。
- 工具集按聊天的 Agent 工具白名单过滤；不依赖注销语义。

## 9. Typed RPC in Worker

### 9.1 复用

- Worker 直接调用 `handleTavernRpc`，按 `TAVERN_METHOD_NAMES` 分派到各 handler；不搬 31 个 Node HTTP 路由。
- 每个 handler 自己解码参数；`TavernHandlersComplete` 类型保证契约方法都有 handler。
- 路由层不感知传输；测试继续用 `createHarness` 的替身。

### 9.2 流式与二进制

- 聊天生成通过 `tavern.chat.*` 增量与终态事件推送，脚本生成通过 `tavern.script.event`。
- 中止：`chat.abort` / `agent.abort` → Worker AbortController；已落盘内容不回滚。
- 上传/下载：`Uint8Array` 结构化克隆；当前没有 NDJSON / transfer list / 背压。
- 图片、备份、卡导出由 RPC 返回字节，主线程创建 object URL 或下载。

### 9.3 客户端改动

- `services/tavern/rpc.ts` 是唯一客户端；`call` 只发 typed 请求。
- 头像、人设头像、前端文档走 RPC + blob/srcdoc；不在 Worker 里假装 HTTP 服务器。
- 不引入 Service Worker。

### 9.4 信任边界

- 没有本地 HTTP 来源，因此不需要 CORS / Origin 校验；输入校验、路径校验与 handler 解码保持。
- 不可信 iframe 不能访问 RPC；只有主线程可以发消息。
- RPC bridge 不暴露到 `window` 全局；`window.__ModuleLoader__` 是面板宿主契约，不是 RPC。

## 10. 存储适配

### 10.1 接口

从 `tavern-store` 抽出最小 fs 接口，Node 端实现保持不变，浏览器端用 OPFS：

```ts
interface TavernFs {
  readFile(path: string): Promise<Uint8Array>
  writeFile(path: string, bytes: Uint8Array): Promise<void>
  appendFile(path: string, bytes: Uint8Array): Promise<void>
  readdir(path: string): Promise<string[]>
  mkdir(path: string): Promise<void>
  rm(path: string, options: { recursive: boolean; force: boolean }): Promise<void>
  unlink(path: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  stat(path: string): Promise<{ size: number; mtimeMs: number }>
}
```

现有使用面：`rm`、`mkdir`、`readFile`、`readdir`、`rename`、`unlink`、`stat`、`writeFile`、`appendFile`。接口不包含 `open`；它只属于未迁移的小说原子写与 owner 锁，浏览器端统一用 `writeFile` + Web Locks，不实现文件句柄。

### 10.2 OPFS 映射

| 操作 | OPFS |
| --- | --- |
| `readFile` | `getFile()` → `arrayBuffer()` |
| `writeFile` | `createWritable()` → `write()` → `close()` |
| `appendFile` | 读大小 → `createWritable({ keepExistingData: true })` → `seek(size)` → 写 |
| `readdir` | `dirHandle.values()` |
| `mkdir` | `getDirectoryHandle(name, { create: true })` |
| `rm` / `unlink` | `removeEntry(name, { recursive })` |
| `rename` | `move()` 可用则用；否则在锁内 copy + remove |
| `stat` | `getFile()` 的 `size` / `lastModified` |

### 10.3 原子写与恢复

OPFS 不保证 POSIX 的“rename 覆盖已存在文件”是原子的。策略：

1. 获取 Web Lock `file:<path>`。
2. 写 `<path>.tmp.<tabId>.<seq>` 并关闭。
3. 写恢复日志 `<path>.journal`（记录目标、临时文件、期望哈希）。
4. 复制 / move 到目标。
5. 读回校验大小与哈希；成功后删除日志与临时文件。

启动时扫描残留 `.tmp.*` 与 `.journal`：日志存在则按目标重试或报告损坏；无日志的临时文件直接清理。单写者 + 锁 + 恢复日志共同提供一致性；不宣称 OPFS 具备 POSIX 原子性。

### 10.4 能力探测与配额

- 启动时探测：OPFS、Web Locks；持久化通过 `storage.info` 显示、`storage.persist` 显式申请。没有 BroadcastChannel 依赖。
- 任一关键能力缺失：明确报错并列出浏览器要求；不静默退化成“能打开但不能保存”。
- 设置页显示 `navigator.storage.estimate()`；支持 `persist()` 请求；配额错误原样上报。

### 10.5 运行时垫片

| Node 依赖 | 浏览器方案 |
| --- | --- |
| `createHash('sha256')`（store 16 处） | `@noble/hashes` 同步 sha256 |
| `randomUUID` | `crypto.randomUUID()` |
| `Buffer.from/byteLength/toString('base64')`（store 26 处，HTTP io 另有 `Buffer.concat`） | `TextEncoder` / `btoa` / `Uint8Array` 拼接助手，逐点替换，不入 polyfill |
| `process.pid`（tmp 名） | 每标签随机 id |
| `node:vm`（模板） | v1 关闭；后续 Worker + 快照只读 |

## 11. 界面集成

### 11.1 chat-demo 改造

| 模块 | 处理 |
| --- | --- |
| `src/app`、主题、`i18n` | 保留，换主题变量 |
| `src/components`（消息、输入、设置、侧栏、Markdown、附件、语音） | 保留；加工具步、滑动、模型选择 |
| `src/services/chat` | 替换：真源改走我们的 API；消息树仍用于渲染 |
| `src/services/api` | 替换：pi-ai 流 + 我们的 API 客户端 |
| `src/services/settings` | 单 key → 多 provider、Base URL、模型目录 |
| 新增 Worker 客户端 | 只做消息协议，不含业务 |

### 11.2 消息映射

- 聊天真源是 JSONL 楼层数组；`ChatView.messages` 按 `index` 顺序渲染。
- ST `swipes` / `swipe_id` ↔ `ChatMessageView.swipes` / `swipeId`；分支由 `chat.branch` 复制到指定楼层的新聊天，检查点由 `chat.checkpoint` 复制整聊天；不使用 `parentId` 树。
- Agent 的 process / tool 步进作为 `trace` / `tools` 附属字段，只展示、不进入模型上下文。
- 删除、复制、移动、重生成、继续、Impersonate 沿用现有语义；UI 动作直接调用 typed RPC。

### 11.3 面板垫片与完整 bundle

- `window.__ModuleLoader__.load` 垫片：提供 `require('react')`、`require('react-dom')`、`require('react/jsx-runtime')` 与 UI 原语映射。
- `ctx.slots` 注册表：descriptor 形态（`name` / `id` / `order` / `inject`）、`entries`、挂载时注入 props；当前挂 `settings.section`、`shell.overlay`、`sidebar.footer.action`、`conversation.session.header.actions`、`conversation.composer` 五个槽位，其余槽位只保留契约。
- 6 个非图标原语（Button / Modal / Input / Pill / Tooltip / MarkdownText）与 23 个宿主图标名由壳提供；图标保持 16px / 1.5px。
- 29 个 `--dsw-*` CSS 变量映射到 chat-demo 主题；不复制一份硬编码色板。
- `ctx.locale`：namespace 注册、`bind`、`subscribe`、revision；语言来自壳的唯一 i18n 状态，不维护第二份偏好。
- 管理面板 bundle 走同一契约：`components/panel/bundle` 在 lazy chunk 里调用 `load({ id, factory })`，`apply(ctx)` 注册 footer 与 overlay；数据走 typed RPC，不调 DSH 的 `/api/dsh-soulmojito` HTTP 路由，也不伪造空数据。

### 11.5 玻璃组件层

- `src/app/ui.css` 是唯一加载 Tailwind 4 的入口：只导入 theme / utilities，不导入 preflight，避免重排既有壳层。
- `components/ui` 存 shadcn/ui 的 Base UI 风格组件副本；模型选择器使用其中的 `Popover`、`Input`、`Slider`。
- `solid-glass.css` 从上游 vendored（MIT，许可证见同目录 `solid-glass.LICENSE`）；页面底色、字体仍由壳层 `global.css` 掌控。
- 强度滑杆的流动渐变、光点和旋钮脉冲在 `ModelPicker.module.css`，并遵循 `prefers-reduced-motion`。

### 11.4 工具步 UI

- `tool_execution_start`：显示工具名、参数摘要、可折叠。
- `tool_execution_update`：增量输出。
- `tool_execution_end`：成功 / 失败、耗时、结果摘要；错误保留原文入口。
- 默认不展示原始 JSON；提供“查看原始”二级入口。
- 工具步不参与正文复制与导出。

## 12. 构建

### 12.1 产物

- `packages/web`：rspack 构建静态站点；复用 chat-demo 配置与主题。
- `packages/browser-runtime`：单独构建 Worker 入口；`platform: browser`、`target: es2022`。
- `packages/panel`：随 web 打包，或独立 chunk 懒加载。

### 12.2 排除清单

- `src/im/**`、`src/update/**`、`src/memory-embed-local.ts`、Mods 的 git 安装与服务端路由。
- `tavern-frontend-storage` 的服务端半（`node:fs` / `node:crypto`）；浏览器走现有 client 入口或 OPFS 适配。
- `node:child_process`、`node:http`、`node:vm`、`node:fs`、`node:crypto`（只允许垫片实现）。
- `onnxruntime-node`、IM SDK、`ws` 等服务端依赖。

### 12.3 门禁

- 零 `node:`：扫描 Worker 产物中的 import / require 说明符，命中即失败。
- 包体预算：记录 chat-demo 基线；初始 JS ≤ 1.5×；面板与重依赖懒加载。
- 源映射：开发开启，生产关闭，避免泄露源码路径。
- 构建可复现：锁定依赖；HTML 带 `application-version` 与 `application-commit`（`git rev-parse --short HEAD`，无 git 时显式 `unknown`）。

## 13. 安全与隐私

> 本节是当前安全口径。设备偏好/密钥/草稿在 localStorage，工作区设置随 `state.json` 存 OPFS；EJS 可在卡脚本显式调用时执行、尚无宿主 CSP、卡前端/卡脚本 iframe 使用 `allow-modals allow-forms`；这些偏离与未修复项记录在[执行状态](07-execution-status.md)第 4 节与[能力矩阵](05-capability-matrix.md)第 5 节。

- **密钥**：localStorage；不入 OPFS、不入备份、不入日志；导出明确排除。
- **XSS**：Markdown 渲染不经原始 HTML；美化前端、卡脚本、Mods 面板全部在 sandbox iframe，无 `allow-same-origin`，实际 tokens 为 `allow-scripts allow-modals allow-forms`。
- **模板**：默认不执行；卡脚本显式调用 `EjsTemplate` 时在卡前端 iframe 内求值，无卡前端的预览走页面侧不透明源沙箱。
- **Mods**：zip 安装、能力声明、审计日志；无 HTTP 子路由、无 git 安装、无宿主配额存储。
- **CSP**：宿主尚未设置 CSP；美化前端 iframe 自带 CSP，默认固定 CDN + Google Fonts，可在设置中放开任意 HTTPS。
- **依赖**：精确版本 + 锁文件；升级独立 PR。
- **遥测**：无。
- **仓库**：不提交第三方角色卡 / 世界书 / 聊天记录 / 密钥 / 绝对路径。

## 14. 能力矩阵

| 能力 | v1 | 后续 | 裁剪 |
| --- | --- | --- | --- |
| ST 聊天 / 卡片 / 世界书 / 预设 / 正则 / JSONL | ✅ | | |
| Agent + 工具（角色 / 世界书 / 历史 / 变量 / 记忆 / 数据银行 / 剧本） | ✅ | | |
| 面板资产管理 | ✅ | | |
| 远程 embedding（记忆） | ✅ | | |
| 小说（panel-driven，含导入续写/修订）/ 写卡工作台（卡/书/预设）/ 剧本游玩 | ✅ | | |
| 游戏 / Mods | | ✅ | |
| 本地 ONNX / 数据银行向量 | | ✅ | |
| EJS 模板 | ✅ | | |
| 附件 / 子代理 / BroadcastChannel 失效推送 | | ✅ | |
| IM / 自更新 / 云同步 / 多用户 | | | ❌ |

## 15. 开放问题

| 编号 | 问题 | 当前建议 |
| --- | --- | --- |
| O1 | 核心分发 | 提取可发布包；过渡期 vendor + 哈希清单；禁止直接手改，本地偏离必须在同步后重放并更新哈希 |
| O2 | 多标签写入 | Web Locks + 单写者；不可用则拒绝并发；当前没有 BroadcastChannel 推送，其他标签下一次读取/刷新时看到新状态 |
| O3 | 聊天面 | 只保留 chat-demo 一个聊天面，不复用我们的 ST 视图 |
| O4 | 附件去重 | 未实现，v1.1 再定内容寻址与引用计数 |
| O5 | 长聊天渲染 | 先测量，再决定是否虚拟化 |
| O6 | 主题 | 映射变量，不复制色板 |
