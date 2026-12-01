# 实现说明（设计契约）

> 状态：设计阶段（2026-11-28）。本文是实现契约；代码落地后按实际实现修订，但不得静默偏离。计划、门禁与风险见 [实现计划](01-implementation-plan.md)。

## 1. 架构

```mermaid
flowchart LR
  subgraph Browser
    UI["chat-demo 壳（React 19）<br/>消息 / 输入 / 设置 / 移动端"]
    Panel["管理面板<br/>宿主垫片挂载"]
    W["Web Worker<br/>业务核心 + HTTP 路由"]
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
| 壳（`packages/web`） | 渲染、输入、设置、移动端、工具步展示 | 直接读写 OPFS；直接调用 pi |
| 面板（`packages/panel`） | 资产与配置管理 | 复制业务逻辑；绕过 API |
| Worker（`packages/browser-runtime`） | 业务核心、路由、Agent、存储写入 | DOM 访问；持有仅主线程可用的对象 |
| 存储（OPFS） | 聊天、资产、备份 | 作为 UI 缓存 |
| pi | 循环、工具执行、供应商流 | 持久化会话真源；代替业务规则 |

## 2. 决策

| 编号 | 决策 | 理由 | 否决项 |
| --- | --- | --- | --- |
| D1 | 浏览器内 `pi-agent-core` + `pi-ai` | agent-core 无 Node 依赖；pi-ai 对 Node 模块做惰性加载；pi-web-ui 已验证浏览器组合 | `pi-coding-agent` 有 33 个 `node:` 说明符，不能进页面 |
| D2 | TavernStore 是唯一真源 | 避免与 pi 会话树双写；压缩、分支、回执由我们控制 | 用 pi SessionManager 持久化聊天 |
| D3 | fork chat-demo 作为壳 | React 19 同栈（fork 时升级）；消息树可映射 swipe；省掉 10k 行聊天天面 | 从零写壳；用 Lit 的 pi-web-ui |
| D4 | 路由层原样进 Worker | 31 个模块、结构化 req/res、测试本来用替身 | 重写 REST 服务层 |
| D5 | 面板整体挂载 | 28 个分区、20.7k 行客户端代码，逐屏重写不划算 | 重写面板 |
| D6 | 与 DSH 共享核心 | 一份业务逻辑，两个宿主适配层 | 复制核心后各自演化的双仓库 |
| D7 | DSH 作为 parity oracle | 现有插件是行为基准 | 只靠新实现的自测 |
| D8 | 浏览器产物零 `node:` 导入 | 防止 Node 依赖悄悄回潮 | 只在运行时 polyfill |
| D9 | 上游精确 pin | pi 与 chat-demo 都在快速演进 | 跟随 latest |
| D10 | OpenAI 兼容端点为一等供应商 | 用户自填 Base URL、API key、模型；浏览器直连 `openai-completions` 的 `streamSimple`；CORS 被拒显式报错；密钥只留 IndexedDB | 内置隐藏 relay；只支持单一内置供应商 |

## 3. 进程与消息模型

### 3.1 线程

- **主线程**：React 渲染、Blob URL 生命周期、iframe 管理。不直接触碰 OPFS。
- **专用 Worker（每标签一个）**：业务核心、HTTP 路由、Agent、OPFS 写入。无 DOM。
- **iframe（sandbox）**：美化前端、卡脚本、Mods 面板、游戏视图。`allow-scripts`，不给 `allow-same-origin`。
- **多标签**：Web Locks 串行化写入；BroadcastChannel 通知失效；聊天 revision CAS 保持冲突检测。Web Locks 不可用时明确拒绝并发写入，不静默降级。

### 3.2 消息协议

| 消息 | 方向 | 载荷 |
| --- | --- | --- |
| `api.request` | main → worker | `id, method, path, headers, body` |
| `api.chunk` | worker → main | `id, bytes`（NDJSON 流） |
| `api.end` | worker → main | `id, status, headers` |
| `api.error` | worker → main | `id, code, message` |
| `api.abort` | main → worker | `id` |
| `asset.blob` | worker → main | `id, blob`（或转移 ArrayBuffer） |
| `event.changed` | worker → main | `scope, revision` |

约定：

- 请求体与响应体优先转移 `ArrayBuffer`，避免结构化克隆大对象。
- 流式响应必须支持背压：主线程按窗口确认，Worker 超过窗口暂停写入。
- `api.abort` 必须触发路由内的 `req.destroy()` / `res` 关闭监听，让生成 AbortController 生效。
- 所有消息带协议版本；不兼容时启动即报错，不做兼容猜测。

## 4. 数据真源与目录

### 4.1 真源

| 数据 | 位置 | 说明 |
| --- | --- | --- |
| 聊天（JSONL）、世界书覆盖层、脚本树副本、操作回执 | OPFS `/dsc/` | 唯一真源；单写者 |
| 角色卡、世界书、预设、正则、人设、剧本、小说 | OPFS `/dsc/` | 与 DSH 数据根同构，便于迁移 |
| 附件原件 | OPFS `/dsc/attachments/` | 内容寻址；JSONL 只存 id |
| 设置、provider 密钥、草稿 | IndexedDB | 不入备份；不写日志 |
| 运行时 Agent 消息 | 内存 | 从聊天重建；不持久化 |

**禁止**把聊天消息再写进 IndexedDB；**禁止**让 pi 的消息数组成为可恢复数据的来源。

实现现状与本表的偏离（设置与密钥实际存在 localStorage）记录在[执行状态](07-execution-status.md)第 4 节。

### 4.2 目录布局

```text
/dsc/
  schema.json
  state.json
  characters/<name>.json
  worlds/<name>.json
  presets/<name>.json
  chats/<character>/<chat>.jsonl
  chats/<character>/<chat>.jsonl.worlds.json
  chats/<character>/<chat>.jsonl.scripts.json
  attachments/<sha256>.<ext>
  backups/<timestamp>.zip
```

布局与 DSH 的 `soulmojito/` 数据根保持同名同构；差异只允许出现在浏览器专属的 `schema.json` 与附件目录。

### 4.3 迁移与备份

- 导入：复用现有整库 ZIP 备份格式；导入前自动快照；`merge` / `replace` 语义沿用 DSH。
- 导出：不包含密钥、设置、草稿。
- 版本：`schema.json` 记录版本；破坏性迁移必须有前向迁移与回滚说明。
- 冲突：跨标签写冲突返回 409，UI 重新载入，不静默覆盖。

## 5. 宿主适配契约

`PluginContext` 在浏览器宿主里只实现业务需要的子集。调用点数量是快照，升级后复核。

| 服务 | 浏览器实现 | 说明 |
| --- | --- | --- |
| `llm` | `pi-ai` 的 `streamSimple` / `complete` | 现有 15 个调用点；ST 与 Agent 共用 |
| `systemPrompt` | Agent transcript 的 system 消息 + 我们的分面合成 | 现有 14 个调用点 |
| `agents` / `sessions` | 每聊天一个 `Agent`；绑定表由 Worker 持有 | 不持久化 |
| `tools` | `AgentTool[]` + 每预设的工具集 | 注册后不注销，用集合切换 |
| `agentPresets` | 我们的组合器 | 无宿主 registry |
| `compaction` | `prepareRequest` + 摘要单次调用 | 摘要写回聊天元数据 |
| `sessionProjections` | 我们的投影器 | 见 §7 |
| `sessionTitle` | 我们的标题器 | 生成后写回 |
| `webServer` | Worker 路由 + 桥 | 31 个模块 |
| `commands` | 命令面板 / UI 动作 | 无宿主命令系统 |
| `subagents` | 新 `Agent` 实例 | 并发上限 3 |
| `logger` | 结构化 console | 不记录密钥与正文 |
| `workspaceRegistry` | 自建聊天树 | DSH 专属，删除 |
| `update` / `im` | 不实现 | v1 裁剪 |

生命周期：

1. Worker 启动 → 探测能力（OPFS、Web Locks、持久化）→ 加载 `state.json` → 发布 `ready`。
2. 打开聊天 → 读取 JSONL → 构建 Agent → 绑定会话 → 发布 `chat.opened`。
3. 关闭聊天 → 中止运行 → dispose Agent → 释放 Blob URL。
4. 页面卸载 → 尽力 abort；不依赖卸载钩子保证一致性，写入本身在 Worker 内完成。

## 6. LLM 适配

### 6.1 通路

- 模型目录：`pi-ai` 的模型注册表 + 自定义 OpenAI 兼容端点；Base URL、API key、模型三项由用户配置。
- 密钥：IndexedDB；`getApiKey` / `StreamOptions.apiKey` 动态解析；不进入 OPFS、备份与导出、日志。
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
| `stop` / `logit_bias` | 供应商专属；pi-ai 未建模 | 不支持时在 UI 显式报错，不静默丢弃 |
| `seed` | 当前适配器不支持 | 直接从预设中淘汰，不发送也不告警 |

ST 的提示词装配仍走 `tavern-pipeline`；Agent 模式的 system 分面与预注入走我们现有的组合器。

### 6.3 缓存与用量

- 保留 prompt caching 语义（pi-ai 的 cache retention）。
- usage 从 pi-ai 事件映射到现有统计面；缺失时显示未知，不估算冒充真实值。
- 错误映射到现有 UI 错误码；保留供应商原文供排查。

## 7. Agent 运行时

### 7.1 实例与状态

- 每个打开的聊天一个 `Agent`；关闭即 dispose。
- 初始 `messages` 从聊天 JSONL 的活动分支重建；`prepareRequest` 每次请求前重新注入规范上下文，防止运行时与真源漂移。
- `convertToLlm` 过滤只用于展示的 process / tool 步骤；`transformContext` 做请求级裁剪。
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

- 中止：`api.abort` → Worker AbortController → Agent abort；已落盘内容不回滚，未完成的操作按现有回执恢复。
- 重生成：沿用现有 body 运行时；旧 turn 写入先回滚，新 turn 失败时恢复旧状态；回滚计划落 OPFS。
- 候选：`plugin:dsh-soulmojito/body` 记录继续使用；只有选中正文进入上下文。
- MVU 结算与脚本推进的禁用边界保持不变。

### 7.5 子代理

- `tavern_deduce` 派生 2–5 个无工具 Agent；并发上限 3；主 Agent 汇总。
- 小说写手子代理同样用新 Agent 实例；不依赖宿主子代理系统。
- 中止信号向所有子 Agent 传播。

## 8. 工具层

### 8.1 清单与裁剪

工具以现有注册点为准，P2 冻结浏览器清单。

| 组 | 例子 | v1 |
| --- | --- | --- |
| 角色 / 世界书 / 场景 / 历史 | `tavern_character_get`、`tavern_lore_search`、`tavern_history_search` | ✅ |
| 记忆 | `memory_search`、`memory_write`、`memory_update` | ✅（远程 embed 可选） |
| 变量 | `variable_get`、`variable_set`、`variable_list` | ✅ |
| 剧本 | `tavern_script_read`、`tavern_script_advance` | ✅ |
| 多 Agent | `tavern_deduce` | ✅ |
| MVU | `tavern_variable_settle` | ✅ |
| 游戏 | `game_*` 七件 | ✅ |
| 数据银行 | `data_bank_search` | v1.1 |
| 写卡工作台 | `card_*` | v1.1 |
| IM | `im_*` 四件 | ❌ 裁剪 |
| 前端桥 | `tavern_helper` | 以注册点为准，不是 Agent 工具 |

### 8.2 参数与执行

- 现有工具参数是自定义 `{ type, required, description }`；适配层转成 JSON Schema（`type: "object"`、`properties`、`required`）。
- 执行上下文（session / character / chat 绑定）由 Worker 注入，模型参数不能伪造身份。
- 失败必须 `throw`，由 pi-agent-core 标记 `isError`；不把错误文本当成功内容返回。
- 返回 `{ content, details }`；现有对象输出转成文本 JSON + details。
- 同一聊天的工具写入用聊天级互斥串行化；跨聊天可并行。
- 工具集按预设切换：`agent.state.tools = [...]`；不依赖注销语义。

## 9. HTTP-in-Worker

### 9.1 复用

- 直接调用现有 `handleApi` 与 31 个路由模块。
- 实现结构化 `HttpRequest` / `HttpResponse` 适配器：
  - `req.on('data')` / `headers` / `destroy()`；
  - `res.statusCode` / `setHeader()` / `write()` / `end()` / `on('close')`。
- 路由层不感知传输；Unit 测试继续用现有替身。

### 9.2 流式与二进制

- `POST /generate` 是 NDJSON：`res.write` → `api.chunk`；`end` → `api.end`。
- 中止：`api.abort` → 触发路由注册的 aborted / close 监听。
- 上传：`ArrayBuffer` 转移；解析保持现有 JSON 路径。
- 下载与图片：Worker 返回 Blob；主线程创建 object URL；路由卸载时 revoke。
- `http/frontend-routes.ts` 使用 `node:stream/promises` 的 `pipeline` 服务前端文档；浏览器端改为一次 `Blob` / `srcdoc` 响应（单模块替换），不引入流 polyfill。
- `http/io.ts` 的 `Buffer.concat` 用 `Uint8Array` 拼接替换；HTTP 层与存储层共用同一组运行时垫片。

### 9.3 客户端改动

- 单点 `API` 常量改为桥接请求函数。
- 逐项处理 8 个直接 `fetch(`${API}/...`)` 调用点与 1 个通用请求助手。
- 图片 / 文档类 URL（头像、人设头像、前端文档、游戏视图）改成 blob 解析；不在 Worker 里假装有 HTTP 服务器。
- **不引入 Service Worker**；桥接就够，少一层生命周期与缓存问题。

### 9.4 信任边界

- 没有网络来源，因此不需要 CORS / Origin 校验；但输入校验、Content-Type 检查、路径校验保持。
- 不可信 iframe 不能访问 Worker 桥；只有主线程可以发消息。
- 运行桥不暴露到 `window` 全局；用模块闭包。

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
  rm(path: string, options: { recursive?: boolean; force?: boolean }): Promise<void>
  unlink(path: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  stat(path: string): Promise<{ size: number; mtimeMs: number }>
}
```

现有使用面：`rm`、`mkdir`、`readFile`、`readdir`、`rename`、`unlink`、`stat`、`open`、`writeFile`、`appendFile`。`open` 只出现在小说原子写与 owner 锁；改为 `writeFile` + Web Locks，不实现文件句柄。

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

- 启动时探测：OPFS、Web Locks、BroadcastChannel、持久化。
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

- 聊天楼层 ↔ `Message`；`parentId` / `selectedChildId` 表达分支。
- ST `swipes` / `swipe_id` ↔ 兄弟 assistant 消息与当前选择。
- Agent 的 process / tool 步进作为附属节点，只展示、不进入模型上下文。
- 删除、复制、移动、重生成、继续、Impersonate 沿用现有语义；UI 动作直接调用我们的 API。

### 11.3 面板垫片与完整 bundle

- `window.__ModuleLoader__.load` 垫片：提供 `require('react')`、`require('react-dom')`、`require('react/jsx-runtime')` 与 UI 原语映射。
- `ctx.slots` 注册表：descriptor 形态（`name` / `id` / `order` / `inject`）、`entries`、挂载时注入 props；`conversation.view` 等 DSH 专属槽位不注册，只挂 footer、overlay 与设置入口。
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
- 构建可复现：锁定依赖；产物带版本与提交戳。

## 13. 安全与隐私

> 本节是安全目标。实现与它的偏离（密钥存储位置、模板在 v1 执行、尚无 CSP）记录在[执行状态](07-execution-status.md)第 4 节；已知但未修复的限制记录在[能力矩阵](05-capability-matrix.md)第 5 节。

- **密钥**：IndexedDB；不入 OPFS、不入备份、不入日志；导出明确排除。
- **XSS**：Markdown 渲染不经原始 HTML；美化前端、卡脚本、Mods 面板全部在 sandbox iframe，无 `allow-same-origin`。
- **模板**：v1 不执行；后续启用必须显式同意，并在 iframe / Worker 沙箱内运行。
- **Mods**：zip 安装、能力声明、审计日志；无 HTTP 子路由、无 git 安装、无宿主配额存储。
- **CSP**：默认只允许自身脚本与样式；外部资源按需白名单，不放开任意 HTTPS。
- **依赖**：精确版本 + 锁文件；升级独立 PR。
- **遥测**：无。
- **仓库**：不提交第三方角色卡 / 世界书 / 聊天记录 / 密钥 / 绝对路径。

## 14. 能力矩阵

| 能力 | v1 | 后续 | 裁剪 |
| --- | --- | --- | --- |
| ST 聊天 / 卡片 / 世界书 / 预设 / 正则 / JSONL | ✅ | | |
| Agent + 工具（角色 / 世界书 / 记忆 / 变量 / 剧本 / MVU / 游戏） | ✅ | | |
| 面板资产管理 | ✅ | | |
| 远程 embedding | ✅ | | |
| 本地 ONNX | | ✅ | |
| 小说 / 写卡工作台 / 数据银行 | | ✅ | |
| Mods（面板 / hooks / 工具） | | ✅ | |
| EJS 模板 | | ✅ | |
| IM / 自更新 / 云同步 / 多用户 | | | ❌ |

## 15. 开放问题

| 编号 | 问题 | 当前建议 |
| --- | --- | --- |
| O1 | 核心分发 | 提取可发布包；过渡期 vendor + 哈希清单 |
| O2 | 多标签写入 | Web Locks + 单写者；不可用则拒绝并发 |
| O3 | 聊天面 | 只保留 chat-demo 一个聊天面，不复用我们的 ST 视图 |
| O4 | 附件去重 | 内容寻址；删除按引用计数 |
| O5 | 长聊天渲染 | 先测量，再决定是否虚拟化 |
| O6 | 主题 | 映射变量，不复制色板 |
