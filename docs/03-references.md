# 参考说明

> 快照日期：2026-11-30。本文记录设计依据与可复核证据；上游升级后按文末命令重跑并更新，不凭记忆改结论。

## 1. 上游与许可证

| 项目 | 版本 / 提交 | 许可证 | 在本项目中的角色 |
| --- | --- | --- | --- |
| `deepseek-ai/chat-demo` | `cdf9617`（v0.1.4） | MIT | 聊天壳的起点；fork 后替换服务层 |
| `@earendil-works/pi-agent-core` | 1.7.0 | MIT | 浏览器内 Agent 循环与工具执行 |
| `@earendil-works/pi-ai` | 1.7.0 | MIT | 模型目录、provider 认证、流式调用 |
| `@earendil-works/pi-schema` | 1.7.0 | MIT | 工具参数 Schema 构建（可选） |
| `@earendil-works/pi-coding-agent` | 1.7.0 | MIT | **不使用**：Node 专属，含 fs / 子进程 / 会话文件 |
| `@earendil-works/pi-web-ui` | 0.75.3 | MIT | 参考实现；Lit 栈，版本落后，不直接依赖 |
| [`DSH-SoulMojito`](https://github.com/LingyeSoul/DSH-SoulMojito) | `a164227`（2026-11-30） | GPL-3.0 | 业务核心、行为基准（parity oracle） |
| `SillyTavern` | — | AGPL-3.0 | 仅作语义参考；不引入代码 |

## 2. chat-demo 证据

| 结论 | 证据 |
| --- | --- |
| 纯静态、无应用后端 | `README.md`：浏览器直连 DeepSeek，无需应用后端 |
| API 地址构建期写死 | `src/services/api/client.ts:14-16`（`API_ORIGIN`）；`rspack.config.ts` 的 `createConfig({ apiOrigin })` |
| 客户端工具调用被忽略 | `src/services/api/parseEvent.ts:141`：「不展示客户端工具内容」 |
| 仅服务端工具（搜索 / 读链接）有 UI | `src/components/search/**`；无通用工具步组件 |
| 数据在 IndexedDB | `src/services/chat/db.ts:1`（`idb`） |
| 消息是树，可映射 swipe | `src/services/chat/types.ts:9-26`（`parentId` / `selectedChildId`）；`branches.ts` |
| 技术栈（上游 `cdf9617`） | `package.json`：React 18.3.1 / react-dom 18.3.1 / @types/react ~18.3.1、zustand 4.4.7、rspack、fflate、katex、mermaid、prismjs |
| 技术栈（本仓库 fork） | `packages/web/package.json`：React 19.3.1 / react-dom 19.3.1 / @types/react 19.3.3 / @types/react-dom 19.3.0；zustand 仍为 4.4.7 |
| React 19 升级验证 | 仅改 React 与 `@types` 的上游临时副本通过 `tsc -p tsconfig.json` 与 production rspack build（rspack 2.0.2；Windows / Node 24.22.1 / pnpm 12.21.0）；未跑 e2e |
| 规模 | `src/` 约 19.8k 行（含样式）；`components/` 约 10.3k；`services/chat` 约 4.7k；`services/api` 约 1.0k |
| 分发义务 | MIT；README 要求分发时附带 `LICENSE` |

## 3. pi 证据

### 3.1 运行时边界

| 结论 | 证据 |
| --- | --- |
| `pi-agent-core` 可在浏览器运行 | `dist/` 中 `node:` 说明符 0 个；依赖仅 `pi-ai` 与 `pi-schema` |
| `pi-ai` 对 Node 模块做惰性加载 | `dist/auth/context.js` 注释：用变量说明符避免打包器解析 Node 内置模块 |
| `pi-coding-agent` 不能进浏览器 | `dist/` 中出现 33 个不同的 `node:` 说明符（fs、child_process、readline 等） |
| 浏览器组合已被验证 | `pi-web-ui` 在浏览器内使用 `pi-ai` 与 `pi-agent-core` + IndexedDB |
| `pi-web-ui` 版本滞后 | 0.75.3，依赖 `pi-ai ^0.75.3`；当前核心 1.7.0；且为 Lit / mini-lit 组件 |

### 3.2 可用 API

| 能力 | 位置 / 说明 |
| --- | --- |
| Agent 选项 | `pi-agent-core` README「Agent Options」：`initialState`、`convertToLlm`、`transformContext`、`streamFn`、`prepareRequest`、`beforeToolCall` / `afterToolCall`、`toolExecution`、`getApiKey`、`sessionId` |
| 规范上下文注入 | `prepareRequest`：每次 provider 请求前重建最终上下文；等价于 DSH 缺失的 `agent/context` 缝 |
| 工具定义 | `AgentTool`：`parameters` 为 JSON Schema；`execute` 抛错即 `isError`；支持流式 `onUpdate` |
| 事件 | `agent_start`、`turn_start`、`message_*`、`tool_execution_*`、`turn_end`、`agent_end` |
| 浏览器代理 | `streamProxy(model, context, { proxyUrl, authToken })` |
| 会话 | `pi-agent-core` 不负责持久化；`pi-coding-agent` 的 `SessionManager` 是 Node 专属 |
| 子代理 | pi 明确不内置 sub-agents；需要自己实例化 `Agent` |
| 采样 | `StreamOptions.temperature`、`maxTokens`、`samplingParams`（仅 OpenAI 兼容适配器） |
| OpenAI 兼容端点 | `Model.baseUrl`（`dist/types.d.ts:670`）+ `openai-completions` 适配器；`streamSimple` 见 `dist/api/openai-completions.d.ts:24`；密钥经 `StreamOptions.apiKey`（`dist/types.d.ts:52`，继承自 `ProviderRequestOptions`）；chat-demo 已验证浏览器直连 DeepSeek，本项目用该适配器承载同类端点 |

## 4. DSH-SoulMojito 证据

### 4.1 宿主触点（快照）

| 指标 | 数量 |
| --- | --- |
| 插件服务端 | 84,817 行 / 252 个 `.ts` |
| 客户端 `client-src` | 20,659 行 |
| 纯核心 `tavern-*` | 40,758 行 |
| `ctx.llm` 调用点 | 15 |
| `ctx.on` 注册点 | 19 |
| `ctx.slots`（客户端） | 23 |
| `ctx.sessions`（客户端） | 12 |
| `ctx.workspaces`（客户端） | 5 |
| `DshBindClient` 引用 | 12 |
| `ModuleLoader` 引用 | 4 |
| `React.createElement` 调用 | 2,465 |
| `--dsw-*` CSS 变量 | 29 |
| HTTP 路由模块 | 31（约 7.4k 行） |
| 工具名字面量 | 31（含写卡 / 数据银行 / IM） |

### 4.2 浏览器阻断点

| 结论 | 证据 |
| --- | --- |
| 存储直连 Node fs | `tavern-store/src` 有 11 个文件 `import { promises as fs } from 'node:fs'` |
| fs 使用面 | `rm` 18、`mkdir` 17、`readFile` 13、`readdir` 9、`rename` 6、`unlink` 5、`stat` 5、`open` 2、`writeFile` 1、`appendFile` 1（调用次数快照） |
| 同步哈希 | `createHash('sha256')` 16 处（CAS 修订、向量 id 等） |
| Node 全局 | `Buffer.` 26 处、`process.` 10 处（含 tmp 名里的 `process.pid`） |
| 排他创建 | `novel.ts` 用 `fs.open(path, 'wx')` 做 owner 锁；OPFS 无等价语义 |
| 模板 | `tavern-template` 依赖 `node:vm`，EJS 内是同步资产读取 |
| Agent 对话面由宿主提供 | `client-src/89-ui-assistant.js:1-10` 注释：AgentTavern 跑在 DSH 原生对话面 |
| 路由可结构化替换 | `http/io.ts` 的请求 / 响应是结构化接口，测试本来使用替身 |
| 生成是 NDJSON 流 | `generation/pipeline.ts:84-91`（`application/x-ndjson`，`res.write`） |
| 客户端直连 fetch | 1 个通用助手 + 8 个直接 `fetch(`${API}/...`)` 调用点 |

## 5. 浏览器 API 参考

| API | 用途 | 备注 |
| --- | --- | --- |
| File System Access / OPFS | 存储真源 | 需 Worker；`createWritable`、`move` 的浏览器支持不一致 |
| Web Locks | 跨标签写入串行化 | 关键能力；缺失时明确拒绝并发 |
| BroadcastChannel | 跨标签失效通知 | 不承载数据 |
| `navigator.storage.estimate()` / `persist()` | 配额与持久化 | 设置页展示 |
| `URL.createObjectURL` | Blob 资源 | 路由卸载时 revoke |
| iframe `sandbox` | 前端 / 脚本 / Mods 隔离 | 不给 `allow-same-origin` |

## 6. 先例与替代方案

| 项目 | 关系 | 结论 |
| --- | --- | --- |
| Liyuan（梨园） | pi 内核 + SillyTavern 生态的 RP Agent | 证明 pi 路线可行；许可证使用前复核 |
| tavern2agent | 把 ST 卡编译为 pi 原生运行时 | 证明卡 → pi 的转换路径可行；MIT |
| fati-tavern | 浏览器端 ST 兼容酒馆，BYOK、无后端 | 证明纯浏览器形态有市场；功能与许可需自行核对 |
| pi-web-ui | pi 官方浏览器聊天组件 | 可借鉴存储 / 代理 / 工具步；Lit 栈不适合直接承载我们的 React 面板 |
| LobeChat / Open WebUI / LibreChat | 通用聊天服务端 | 数据模型与插件体系冲突，集成成本高于自建 |
| SillyTavern | ST 语义来源 | AGPL-3.0；并入会迫使整包切换许可，不采用 |

## 7. 许可证义务

- `chat-demo` 与 `pi` 均为 MIT：分发时保留版权声明与许可文本；修改文件保留原声明。
- 本项目复用 GPL-3.0 的 DSH-SoulMojito 代码：整体必须 GPL-3.0 兼容；首个代码提交前补 `LICENSE`。
- 不引入 AGPL 代码（SillyTavern 等）；第三方素材（卡、世界书、聊天）不入仓。
- 依赖升级时同步更新本文的版本表与许可证复核。

## 8. 复核命令

以下命令用于在升级后重新核对本文数字；在对应仓库根目录执行。

```sh
# DSH-SoulMojito
find packages/plugin/src -name '*.ts' | xargs wc -l | tail -1
find packages/plugin/client-src -name '*.js' | xargs wc -l | tail -1
find packages/tavern-* -name '*.ts' -not -path '*/node_modules/*' | xargs wc -l | tail -1
grep -rho 'ctx\.llm' packages/plugin/src | wc -l
grep -rho 'ctx\.on' packages/plugin/src | wc -l
grep -rl 'node:fs' packages/tavern-store/src | wc -l
grep -rho 'createHash' packages/tavern-store/src | wc -l
grep -rho 'Buffer\.' packages/tavern-store/src | wc -l
```

```sh
# chat-demo
git rev-parse HEAD
find src -type f | xargs wc -l | tail -1
grep -n 'tool_use' src/services/api/parseEvent.ts
```

```sh
# pi 包
npm view @earendil-works/pi-agent-core version
npm view @earendil-works/pi-ai version
npm view @earendil-works/pi-web-ui version
# 解包后统计浏览器阻断点
grep -rhoE "['\"]node:[a-z/]+['\"]" <pkg>/dist | sort -u | wc -l
```

## 9. 参考链接

- chat-demo：https://github.com/deepseek-ai/chat-demo
- pi：https://github.com/earendil-works/pi
- pi 文档：`packages/coding-agent/docs/`（extensions、sdk、rpc、compaction、session-format）
- pi-web-ui：https://www.npmjs.com/package/@earendil-works/pi-web-ui
- MDN File System API：https://developer.mozilla.org/docs/Web/API/File_System_API
- MDN Web Locks：https://developer.mozilla.org/docs/Web/API/Web_Locks_API
- MDN StorageManager：https://developer.mozilla.org/docs/Web/API/StorageManager
- tavern2agent：https://github.com/Xerxes-2/tavern2agent
- Liyuan：https://github.com/weidu12123/Liyuan
- fati-tavern：https://github.com/dongzhang777-source/fati-tavern
