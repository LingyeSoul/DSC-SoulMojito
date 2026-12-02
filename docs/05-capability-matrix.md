# 能力矩阵与已知限制

> 快照：2026-12-02。根路径 `/` 的 chat-demo 壳经 `services/tavern/rpc.ts` 连接 Tavern worker。下表区分 **runtime 已实现** 与 **UI 已接线**，不把未接线写成可用；证据列只列真实存在的测试或文件。

## 1. 能力矩阵

| 能力 | Runtime | UI | 证据 |
| --- | --- | --- | --- |
| 角色卡 V2/V3 JSON / PNG / CHARX 导入 | ✅ | ✅ 导入、新建、编辑、复制、重命名、收藏、头像、还原原始卡、导出 | `tavern/store.ts`、`components/library/CharactersSection.tsx`、`tavern-chat.spec.ts` |
| 世界书解析、关键词激活、导出 | ✅ | ✅ 新建、导入、条目编辑、重命名、删除、导出；在聊天侧栏绑定 | vendor `tavern-lore`、`components/library/WorldsSection.tsx`、`panel/BindingsTab.tsx`、`tavern-chat.spec.ts` |
| Chat Completion 预设导入、prompt_order / marker 装配、导出 | ✅ | ✅ 导入、编辑（content / enabled / role / system prompt / 注入位置与深度 / 排序 / 增删）、重命名、复制、删除、导出；按聊天固定预设 | vendor `tavern-pipeline`、`components/library/PresetsSection.tsx`、`preset-prompts.spec.ts` |
| 正则脚本 | ✅ | ✅ 列表编辑、导入、导出 | `components/library/RegexSection.tsx`、`tavern-library.test.ts` |
| 用户人设 | ✅ | ✅ 新建、编辑、删除、启用、导入 | `components/library/PersonasSection.tsx`、`tavern-library.test.ts` |
| 快捷回复 | ✅ | ✅ 集合编辑；输入框一键执行（`/run`） | `components/library/QuickRepliesSection.tsx`、`chatInput/Composer.tsx`、`quick-replies.spec.ts` |
| 群组资产与群聊 | ✅ 群文件 CRUD / 导入导出、群问候、发言者策略 0/1/2、nudge、`{{group}}`、成员署名 | ✅ 资料库建群/改群/删群/导入导出、侧栏群列表、群开始页、成员选择器、群转录署名 | `tavern/handlers/groups.ts`、`group-turn.ts`、`components/library/GroupsSection.tsx`、`sider/GroupList.tsx`、`group-chat.spec.ts` |
| JSONL 聊天创建、读写、CAS 保存、刷新恢复 | ✅ | ✅ 新建、重命名、复制、删除、导入、导出 | `tavern/store.ts`、`tavern-chat-actions.test.ts`、`tavern-chat.spec.ts` |
| 分支与检查点 | ✅ | ✅ 从某条消息分支；整聊天检查点 | `tavern/chat-actions.ts`、`chat/MessageActions.tsx`、`tavern-chat-actions.test.ts` |
| 消息编辑、隐藏、移动、删除 | ✅ | ✅ | `chat/MessageItem.tsx`、`chat/MessageActions.tsx`、`tavern-chat-actions.test.ts` |
| 流式正文、中止、错误映射、usage | ✅ | ✅ 流式 / 中止；每条回复显示 token 数 | `tavern/generate.ts`、`services/chat/runs.ts`、`chat/MessageActions.tsx` |
| swipe / regenerate / continue / impersonate / trigger | ✅ | ✅ 全部（代写在输入框） | `tavern/chat-actions.ts`、`handlers/generation.ts`、`chat/SwipeBar.tsx`、`chatInput/Composer.tsx` |
| STscript | ✅ | ✅ 输入框中以 `/` 开头的命令；`/trigger <member>`、`/gen`、`/message`、`/emote`、`/inject` 可用 | `tavern/stscript.ts`、`chatInput/Composer.tsx`、`tavern-stscript.test.ts`、`tavern-group.test.ts` |
| 切换开场白 | ✅ | ✅ 聊天菜单弹窗列出全部开场白 | `handlers/chat.ts`、`chat/SwitchGreetingDialog.tsx`、`chat-session-controls.spec.ts` |
| 上下文压缩 | ✅ usage 比例闸门 + RP 检查点摘要 + 可配置保留窗口/摘要 token | ✅ 聊天菜单确认后手动压缩；默认设置页可调触发比例、保留消息数与摘要 token | `tavern/compaction.ts`、`tavern/handlers/generation.ts`、`settings/DefaultsSection.tsx`、`compaction.test.ts` |
| 作者注释与行为指南 | ✅ | ✅ 侧栏「笔记」页 | `tavern/notes.ts`、`panel/NotesTab.tsx`、`tavern-chat-actions.test.ts` |
| 提示词查看器（最终消息、参数、世界书命中轨迹） | ✅ | ✅ 侧栏「提示词」页 | `tavern/prompt-views.ts`、`panel/PromptsTab.tsx`、`tavern-chat-actions.test.ts` |
| 聊天变量与记忆 | ✅ 工具读写、`chat.variables` / `chat.memories`、记忆进系统提示词 | ✅ 侧栏「上下文」页编辑变量与记忆 | `tavern/tools.ts`、`request/blocks.ts`、`panel/ContextTab.tsx`、`agent-observability.test.ts` |
| MVU 变量结算（确定性补丁 + 守卫 + 规则 + 回执） | ✅ `<UpdateVariable>` JSON Patch、宽松操作、CAS 写回、20 条回执环；`$schema` 结构/类型/`$enum`/`$ro`/`$range`/`$step` 守卫（根或 `stat_data` 内声明）；`$rules` 链式条件规则与 3 轮不动点；`when`/`then` 默认走 `vars`/`getvar`/`Math` 子集，设置 `allowMvuRuleScripts` 开启后按任意 JS 求值；回执撤销与重试 RPC。切换 swipe 不重跑结算；undo 只从最新未撤销回执逐次回退（刻意从严的 v1 语义） | ✅ 侧栏「上下文」页显示回执/变更/失败/规则标注、撤销与重试按钮 | `tavern/mvu.ts`、`tavern/mvu-guard.ts`、`tavern/mvu-rules.ts`、`handlers/message.ts`、`panel/ContextTab.tsx`、`mvu.test.ts`、`mvu-guard.test.ts` |
| Agent 托管模式（Managed） | ✅ 每聊天可切；每轮从已存聊天重建上下文；加载轮数（0 = 按上下文长度）、单轮工具调用上限、顺序/并行执行、工具白名单实际传入 Agent；托管提示词在工具可用时追加工具使用策略（模型需支持工具调用）；Reasoning 与工具步骤按发生顺序记录进 swipe 并按序展示（单步 Tool Steps，不合并成组） | ✅ 侧栏「会话」开关；设置里可让新聊天默认开启并配置加载轮数、上限、执行方式与工具白名单 | `tavern/managed-agent.ts`、`request/stored.ts`、`handlers/generation.ts`、`panel/SessionTab.tsx`、`settings/DefaultsSection.tsx`、`chat/AgentTrace.tsx`、`managed-agent.test.ts`、`agent-trace.spec.ts`、`agent-mode.spec.ts` |
| Agent 工具（角色 / 世界书 / 历史 / 变量 / 记忆 / 数据银行 / 剧本） | ✅ 11 件，按聊天身份绑定 | ✅ 工具步骤在回复内可展开 | `tavern/tools.ts`、`data-bank-context.ts`、`chat/AgentTrace.tsx`、`ui/tool-steps.tsx`、`ui/reasoning.tsx`、`agent-observability.test.ts` |
| 数据银行（文本入库、分块、词法检索、聊天附件、提示词注入） | ✅ 无向量；同内容幂等；单文件 2 MiB | ✅ 资料库导入/删除/检索；侧栏按聊天附加与检索 | `tavern/data-bank-core.ts`、`data-bank-store.ts`、`handlers/data-bank.ts`、`library/DataBankSection.tsx`、`data-bank-rpc.test.ts`、`data-bank.spec.ts` |
| 记忆混合检索 | ✅ 远程 OpenAI 兼容 `/embeddings`；词法 + 向量 RRF/加权；sidecar 缓存 | ✅ 设置页开关与嵌入模型 | `tavern/memory-hybrid.ts`、`settings/DefaultsSection.tsx`、`p0-p1-features.test.ts` |
| 行动候选 / 试写 / 带意见重写 | ✅ 候选解析、零副作用试写、feedback 重写 | ✅ composer 候选弹窗、聊天菜单试写、消息菜单重写 | `tavern/candidates.ts`、`tavern/handlers/generation.ts`、`chat/CandidatesDialog.tsx`、`chat/PreviewDialog.tsx`、`chat/RewriteDialog.tsx`、`p0-generation-ui.spec.ts` |
| 剧本游玩 | ✅ TXT/MD/EPUB 导入、分块、卡绑定、进度、工具与提示词注入 | ✅ 资料库剧本分区、绑定/分段查看、聊天进度卡 | `tavern/script-play.ts`、`handlers/script-play.ts`、`library/ScriptsSection.tsx`、`chat/ScriptProgressCard.tsx`、`p0-p1-features.test.ts` |
| 写卡工作台（plan-first + 原生 Agent + 卡转 MVU） | ✅ 角色卡/世界书/预设的字段级方案、diff、批准写入、角色试演；原生 Agent 会话带 inventory/read/propose 工具；卡转 MVU 写入 statusTemplate/initialVariables 并给新聊天播种 | ✅ 资料库工作台分区（面板方案 / 原生 Agent 双模式）；聊天状态栏按 statusTemplate 渲染 | `tavern/workbench.ts`、`tavern/native-workbench.ts`、`handlers/workbench.ts`、`handlers/chat.ts`、`library/WorkbenchSection.tsx`、`chat/StatusPanel.tsx`、`p0-p1-features.test.ts`、`p1-structured-ui.spec.ts` |
| AgentNovel（panel-driven + 调度器 + 写手子代理） | ✅ 大纲规划、原作导入续写、逐场正文、不可变提交、待确认修订、后台单元调度（pause/resume/stop、run/units 持久化）、LLM claim/commit 工具编排、W1 纯稿 + W2 自提交写手子代理（独立 Agent，3 次派发上限，body read/search + 跨小说 library search 检索工具，每本小说可配 1–4 的批量草稿并发/按序提交、跨小说 canon 合并（目标侧可移除、幂等去重）、正文 canon 抽取、确定性冲突检测与待审提案） | ✅ 资料库小说分区与运行状态 | `tavern/novel.ts`、`handlers/novel.ts`、`library/NovelsSection.tsx`、`p0-p1-features.test.ts`、`p1-structured-ui.spec.ts` |
| OpenAI 兼容端点（自定义 Base URL / model / key） | ✅ | ✅ 设置中的「模型服务」；可拉取模型列表 | `services/provider.ts`、`tavern/provider-probe.ts`、`provider-key.spec.ts` |
| 多 provider 档案 | ✅ | ✅ 名称 / Base URL / 模型 / 密钥 / 温度 / 最大回复长度，启用与删除；其他标签页的改动即时跟上；模型匹配走 models.dev 公开目录 | `components/settings/ModelsSection.tsx`、`services/modelCatalog.ts`、`provider-key.spec.ts` |
| 输入框模型选择与思考强度 | ✅ | ✅ Solid Glass / shadcn/ui 玻璃弹层搜索已保存的模型服务；滑杆切换 off / low / medium / high，带流动渐变与光点动画，按档案持久化并以 `reasoning_effort` 发送 | `chatInput/ModelPicker.tsx`、`components/ui/`、`app/ui.css`、`services/provider.ts`、`agent/providers.ts`、`model-picker.spec.ts` |
| 美化前端（完整 HTML / 片段 / html 围栏，围栏外正文保留） | — | ✅ 沙箱 iframe（无 `allow-same-origin`）、CSP、自动高度、源码切换；内嵌 TavernHelper 运行（message 模式默认提供当前角色与当前聊天的只读 snapshot、当前角色读取，以及卡内虚拟 localStorage / IndexedDB；宿主写操作与生成默认拒绝，设置 `allowMessageFrontendWrites` 开启后放行，EJS 仍只在角色「脚本」对话框显式运行时可用）；最新楼层的 enabled 卡脚本共享该文档自动运行（设置可关），群聊楼层按发言者绑卡；虚拟 IndexedDB 持久化（小记录进宿主 IDB，>1 MiB 进 OPFS，资源包库跨卡共享）；外部脚本/样式默认走固定白名单 + Google Fonts，可在设置中放开任意 HTTPS；支持手动拖拽高度与双击复位、全屏（全屏时隐藏预览栏，浮动退出按钮/ESC） | `components/frontend/frontendDocuments.ts`、`frontend/FrontendFrame.tsx`、`frontend/frontendIdb.ts`、`tavern/frontend.ts`、`tavern/frontend-idb.ts`、`frontend-frame.spec.ts`、`frontend-jsr.spec.ts`、`frontend-external.spec.ts`、`frontend-idb.spec.ts`、`frontend-group.spec.ts` |
| 卡脚本 JSR 查看、运行与宿主桥 | ✅ 查看脚本树 + 沙箱 srcdoc + token 校验的 helper 应答；写面覆盖消息增删改/旋转、世界书读写、角色整卡 create/replace/delete/update、角色/预设/全局脚本树、character/message 变量（chat 变量支持嵌套 JSON 对象/数组/null）、预设/人设写、character/preset 正则与全局正则、模型列表与生成/停止、MVU 直写（过守卫）、composer、iframe 广播；仍无宿主存储的作用域继续显式拒绝，不伪造成功 | ✅ 资料库角色行「脚本」；单脚本运行/停止；美化前端自动运行 + 脚本按钮；读写与 GM 写面可用 | `tavern/characters.ts`、`tavern/script-assets.ts`、`frontend/tavernHelperBridge.ts`、`library/CardScriptsDialog.tsx`、`card-scripts.spec.ts`、`card-scripts-bridge.spec.ts`、`frontend-jsr.spec.ts`、`tavern-library.test.ts`、`tavern-chat-actions.test.ts` |
| EJS Prompt Template（preset + JSR EjsTemplate） | ✅ 默认不执行；卡脚本调用 `EjsTemplate` 时在**卡前端同一个 iframe** 内执行（`template.prepare` 取数据、iframe 求值、`template.apply` 落写），与卡 HTML/卡脚本共享 realm；无卡前端的预设预览走页面侧不透明源沙箱；作者面是预设 prompt content / 世界书特殊条目 | ✅ 编辑 content；预设编辑器可对含 `<% %>` 的 prompt 做真实预览/错误展示 | `services/templateSandbox.ts`、`template/evaluator.ts`、`template/runtime.ts`、`template/prompt.ts`、`library/PresetsSection.tsx`、`preset-prompts.spec.ts`、`card-scripts-bridge.spec.ts` |
| JSR generate / stop / slash / template.render | ✅ | 显式运行的卡脚本经 helper 桥可用；message 前端默认只读，写操作与生成被拒绝，设置 `allowMessageFrontendWrites` 开启后放行完整 helper 面；卡未显式带 `max_tokens` 时使用当前预设的 `maxResponseTokens`；`should_stream` 的增量事件已转发 | `handlers/script.ts`、`frontend/tavernHelperBridge.ts`、`services/tavern/rpc.ts` |
| 整库 ZIP 备份 / 恢复 | ✅ | ✅ 资料库「备份」页；合并或替换 | `tavern/backup.ts`、`components/library/BackupSection.tsx` |
| 导入大小上限 | — | ✅ 读入前拒绝：单个文件 64 MiB、备份 1 GiB、数据银行单文件 2 MiB | `utils/files.ts`、`import-limits.spec.ts`、`tavern/data-bank-core.ts` |
| 渲染错误边界 | — | ✅ 根与聊天记录区各一层；可重新加载，或不再自动打开当前聊天 | `components/base/ErrorBoundary.tsx`、`session/RenderFailed.tsx` |
| 设置：外观、语言、发送键、我的名字、默认上下文与回复长度、流式、默认 Agent 模式与托管加载轮数、世界书扫描、存储用量、窗口侧持久化申请（Chromium / Edge）与美化前端存储清理 | ✅ | ✅ | `components/settings/*.tsx` |
| 聊天侧面板 | — | ✅ 桌面可拖拽/方向键调宽并持久化；窄宽页签换行；移动端全屏 sheet | `panel/SidePanel.tsx`、`panel/panelState.ts`、`panel-resize.spec.ts` |
| 简体中文 / English，浅色 / 深色 / 跟随系统，桌面 / 移动布局 | — | ✅ | `i18n/`、`app/theme.ts`、`app/viewport.ts` |
| 面板宿主垫片（ModuleLoader / slots / primitives / icons / locale / `--dsw-*` 映射） | ✅ `window.__ModuleLoader__`、`apply(ctx)` 挂载入口、descriptor 槽位与注入 props、23 个宿主图标名、namespace locale 服务、主题别名 | ✅ shell overlay、设置「扩展面板」、侧栏底部、聊天头部、输入框五个槽位已挂载；无 bundle 时不占位 | `packages/panel`、`services/panel/host.ts`、`services/panel/icons.tsx`、`components/panel/PanelSlot.tsx`、`panel-host.spec.ts` |
| 管理面板 bundle（资料库 + 设置 + 会话 + JSR 合一） | ✅ 真实 ModuleLoader bundle：`apply(ctx)` 注册 footer、overlay；JSR 全局/预设脚本树与全局变量走 typed RPC 持久化；设置分区复用现有设置组件 | ✅ 侧栏底部全宽「管理面板」按钮；总览、角色、聊天、群组、世界书、预设、人设、快捷回复、正则、数据银行、JSR 脚本、上下文、笔记、会话、提示词、绑定、设置（通用 / 模型 / 默认 / 存储 / 关于，关于置末）、备份；已移除重复的“扩展面板”项 | `components/panel/bundle/*`、`components/panel/bundle/jsr/*`、`panel-host.spec.ts` |
| parity CLI 与合成夹具 | ✅ | — | `scripts/compare-prompts.mjs`、`tests/parity` |

## 2. 未完成 / 推迟

| 能力 | 状态 | 原因 |
| --- | --- | --- |
| 游戏桥与 Mods | 未迁移 | 需要新的宿主编排与能力声明；不属于本轮 RP 主链路 |
| JSR 仍不可承载的作用域 | 明确拒绝 | character/preset 正则与脚本树已可写；其余没有宿主存储的作用域继续报错，不偷写进全局表 |
| DSH 上游二进制 panel bundle 原样分发 | 不随包分发 | 上游 bundle 直接调 `/api/dsh-soulmojito/*` 并依赖 DSH session/workspace 服务；静态壳没有这层 HTTP 宿主。本仓库用同一 ModuleLoader / 图标 / locale / descriptor 槽位契约提供一等 bundle，数据走 typed RPC，不用空数据伪装上游面板 |
| 美化前端自动运行 enabled 卡脚本 | 默认开启（设置可关） | 实现见 `chat/Transcript.tsx`、`tavern/frontend.ts`；脚本在无 same-origin 的沙箱内，但 helper 桥可按白名单写聊天/变量，导入不可信卡前应确认 |
| 美化前端外部资源 | 默认固定白名单，可放开任意 HTTPS | 默认放行内置 CDN 与 Google Fonts 样式表；开启「允许美化前端加载外部资源」后脚本/样式可来自任意 HTTPS 源，仅对信任的卡开启 |
| 虚拟 IndexedDB 大记录 | 依赖 OPFS | 超过 1 MiB 的记录写 Origin Private File System；浏览器不暴露 OPFS 时显式失败，不伪造持久化 |
| 聊天附件 | 未实现 | 设计目标为 `/dsc/attachments/` 内容寻址；当前聊天没有附件模型，v1.1 再定 |
| Agent 子代理 / MVU 结算工具 / 游戏工具 | 未实现 | 当前 Agent 工具 11 件；`tavern_deduce`、`tavern_variable_settle`、`game_*` 未注册 |
| 多标签失效推送 | 未实现 | Web Locks + CAS 保护写入；没有 BroadcastChannel，其他标签下一次读取/刷新才看到新状态 |
| 宿主 `subagents` 服务 | 未实现 | `BrowserPluginContext` 只暴露 llm/sessions/tools/logger |
| 本地 ONNX embedding / 数据银行向量 | 推迟 | 记忆已支持远程嵌入；本地运行时与数据银行向量仍暂缓 |
| IM（QQ / 微信 / OneBot） | 推迟 | 用户明确暂缓；浏览器静态站不接长连接 |
| CSP / worker → 主线程消息校验 | 未做 | 需要逐项核对 worker、字体、iframe 与 Mermaid 来源 |
| DSH HTTP 路由复用 | 未采用 | 浏览器宿主使用 typed RPC |

## 3. 浏览器矩阵

| 引擎 | OPFS / 根路径聊天 | 说明 |
| --- | --- | --- |
| Chromium | ✅ | 上一轮 56 条：55 通过、1 条 WebKit-only 跳过、0 失败 |
| Firefox | ✅ | 上一轮 56 条：55 通过、1 跳过、0 失败；CORS 预检需允许 `x-stainless-*` 头 |
| WebKit (Playwright) | ❌ | `navigator.storage.getDirectory()` 抛 `UnknownError`（microsoft/playwright#18235）。界面显式报「工作区无法加载」并给出重试，不会把读不出的工作区当成空的；上一轮 56 条中 6 通过、50 跳过（依赖 OPFS），跳过不等于通过 |

Solid Glass 玻璃层使用 `oklch()` / `color-mix()`；构建目标为 Chromium / Edge 111、Safari 16.2、Firefox 113。低于此版本的浏览器会丢失玻璃面板的颜色与阴影层。具体跑过的用例数见[执行状态](07-execution-status.md)。真机 Safari 仍需单独验证；当前证据不能外推。

## 4. 数据与隐私

- 密钥只存 localStorage（`soulmojito:provider-key:*`），不写 OPFS、不写日志、不进导出与备份。
- 设备偏好与草稿存 localStorage（草稿为 `soulmojito:draft:*`，每个聊天一条，页面刷新后恢复，不进备份）；工作区设置（世界书/预设/Agent 默认等）随 `state.json` 存 OPFS，并进整库备份。
- 密钥绑定端点的 origin（协议 + 主机 + 端口）：把 Base URL 改到另一个 origin 时，保存和拉取模型列表都会被拒绝，直到重新输入密钥（`services/provider.ts`、`provider-key.spec.ts`）。
- 生成与拉取模型列表只用 worker 启动时捕获的 `fetch`（`browser-runtime/src/trustedFetch.ts`），预设模板替换 `globalThis.fetch` 也截不到密钥（`trusted-fetch.test.ts`）。
- 模型目录从 models.dev 公开 API（`https://models.dev/catalog.json?type=all`）按需拉取，请求不携带密钥、聊天或本地配置；原始响应存入 IndexedDB（`soulmojito:model-catalog`），24 小时内直接复用，过期后用 ETag 后台刷新（`services/modelCatalog.ts`、`services/modelCatalogCache.ts`）。
- EJS 求值只接收白名单载荷（模板输入、聊天变量、世界书条目、预设 prompt），provider 配置与密钥结构上不进入卡 iframe 或预览沙箱；卡 iframe 是 `sandbox="allow-scripts allow-modals allow-forms"` 的不透明源（无 `allow-same-origin`，CSP 用 `form-action` 收紧提交），`template.render` 通过每轮 token 校验；没有卡 iframe 的预览沙箱 worker `self.origin` 为 `null`，IndexedDB 抛 `SecurityError`，`fetch` 被 CSP 拦截（`template/evaluator.ts`、`services/templateSandbox.ts`、`preset-prompts.spec.ts`、`card-scripts-bridge.spec.ts`）。
- Markdown 里的原始 HTML 只按文本显示（`<br>` 除外），图片渲染为链接、不自动请求外部资源；Mermaid 用 `securityLevel: 'strict'`，KaTeX 用默认 `trust: false`。
- 美化前端在 `sandbox="allow-scripts allow-modals allow-forms"` 的 iframe 中运行，**没有 `allow-same-origin`**；宿主只接受 token 匹配、`event.source` 为该 iframe 的 helper 请求，以及它上报的高度；主题/视口消息只由宿主流向 iframe。helper 按已实现 op 白名单应答，未实现 op 显式拒绝。
- 卡脚本 helper 桥只接受 `event.source === iframe.contentWindow` 且 token 匹配的请求；未实现的 op 返回显式错误，不会伪造成功。
- 数据银行与聊天、角色卡同存 OPFS；文件只按内容哈希落盘，同内容幂等。
- 导入在读入前拒绝过大的文件：单个文件 64 MiB、备份 1 GiB（`utils/files.ts`）；worker 在解压前校验归档：备份 20k 条目 / 单文件 64 MiB / 总量 512 MiB，CHARX 用 vendor 的默认上限（`tavern/backup.ts`、vendor `tavern-format/src/charx.ts`）。replace 导入前先校验归档里的 `schema.json` 版本，再写 `backups/pre-import-<timestamp>.zip`，并保留 `backups/` 子树。
- `schema.json` 当前只接受 `version: 1`；未知或损坏的版本在首次 RPC 时显式失败，不按 v1 猜测读取（`tavern/store.ts`）。
- 一次写入没写完就断了（刷新、关闭页面、崩溃），下次启动会按日志续写或清理；只留下空日志的写入直接清理（`fs/atomic.ts`）。
- OPFS 根为 `/dsc`；角色、世界书、预设、人设、群组、数据银行、聊天与 DSH 数据根同构。
- 仓库不包含第三方角色卡、世界书、聊天或密钥；测试只用合成夹具。

## 5. 已知安全限制（未修复）

| 限制 | 位置 | 没修的原因 |
| --- | --- | --- |
| 世界书关键词的正则可以卡死 worker（ReDoS） | vendor `tavern-lore/src/buffer.ts` | 在 vendor 内，禁止手改 |
| 正则安全检查仍是启发式，未覆盖全部多项式形状 | vendor `tavern-script/src/regex-safety.ts` | 已加固单字符桥接的重叠无界量词；彻底解决仍要换正则引擎 |
| 打开聊天就会执行卡里的展示层脚本 | `tavern/handlers/project.ts` | 脚本在 JSR sandbox iframe 内，但「打开即执行」是 SillyTavern 兼容行为 |
| 开启 `allowMvuRuleScripts` 后，`$rules` 的 `when`/`then` 经 `new Function` 在 worker 内执行任意 JS | `tavern/mvu-rules.ts` | 默认关闭；开启后规则代码可触达 worker 全局；只对信任的卡开启 |
| 开启 `allowMessageFrontendWrites` 后，message 前端可调用完整 TavernHelper 写面 | `frontend/tavernHelperBridge.ts` | 默认关闭；开启后卡 UI 可改消息、预设并消耗生成额度；只对信任的卡开启 |
| 主线程不校验 worker 发来的消息 | `services/tavern/rpc.ts` | 被攻破的 worker 本就握着密钥和 OPFS，伪造消息只会让界面出错；错误边界能兜住白屏，但不构成隔离 |
| 没有 CSP | `packages/web/src/index.html` | 设计要求见 `02-implementation-spec.md` §13；加之前要逐项核对 worker、字体、iframe 与 Mermaid 的来源 |
| 美化前端 iframe 默认只允许内置 CDN 与 Google Fonts；开启 `frontendExternalResources` 后放开任意 HTTPS | `components/frontend/FrontendFrame.tsx` | 沙箱没有 same-origin；默认收紧出站，外部资源是显式信任决定 |
| 头像等图片只限文件大小，不限像素尺寸 | `character.avatar.set`、角色卡 PNG | 解码炸弹由浏览器的图片上限兜底 |
| 保存进行中（点下保存后约 20 毫秒内）刷新或关闭页面，会丢掉这一次保存 | 各编辑器、`services/library.ts` | 没有离开确认；已完成的保存和被中断的写入本身都能恢复 |
| 开始界面（没有打开聊天）出错时只有「重新加载」一个出口 | `session/RenderFailed.tsx` | 不丢数据的出口只对「当前聊天」有意义 |

## 6. 运行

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

`pnpm dev` 打开根路径的酒馆界面；`/spike.html` 只留给存储与启动恢复的端到端用例。Playwright 需要浏览器缓存；`PLAYWRIGHT_CHROMIUM_EXECUTABLE` 可覆盖 Chromium 可执行文件，仓库不写绝对路径。改过 `rspack.config.ts` 之后要重启 dev server：运行中的实例不会重新读取配置。