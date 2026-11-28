# DSC-SoulMojito

浏览器内运行的角色扮演工作台：以 `chat-demo` 的 React 界面为壳，以 `pi` 的 Agent 循环为内核，复用 `DSH-SoulMojito` 的角色卡、世界书、预设、聊天与工具逻辑。

> 状态：设计阶段（2026-11-28），P0 预研进行中。仓库已有 `chat-demo` fork 骨架；P0 四项 spike 未全部通过前不进入 P1，也不宣称实现完成。

## 目标

- **纯静态、零后端**：打开页面即可用；数据存在 OPFS，密钥留在浏览器，只发往用户选择的模型供应商。
- **兼容 SillyTavern 资产**：角色卡 V2/V3、世界书、预设、正则、JSONL 聊天可导入导出，尽量无损往返。
- **原生 Agent**：工具调用、流式思考、可中止、可压缩，由 `pi-agent-core` 驱动，而不是另造循环。
- **双宿主共享核心**：浏览器宿主与现有 DSH 插件共用同一份业务逻辑，只替换宿主适配层。

## 非目标（v1）

IM（QQ / 微信 / OneBot）、自更新、本地 ONNX embedding、EJS Prompt Template、Mods 的 HTTP 子路由与 git 安装、多用户与云同步。

## 文档

| 文档 | 用途 |
| --- | --- |
| [实现计划](docs/01-implementation-plan.md) | 阶段、WBS、里程碑、质量门禁、风险与止损 |
| [实现说明](docs/02-implementation-spec.md) | 架构、契约、数据真源、pi 适配、UI / 构建 / 安全 |
| [参考说明](docs/03-references.md) | 上游证据、版本、许可证、复核命令 |
| [P0 预研报告](docs/04-p0-report.md) | 四项 spike 的实测证据、缺口与风险 |

## 关键决策

1. **运行时**：`pi-agent-core` + `pi-ai` 在浏览器 Worker 内运行；不使用 Node 版 `pi-coding-agent`。
2. **真源**：聊天与资产由 `TavernStore`（OPFS）拥有；pi Agent 只是运行时，不持久化会话。
3. **界面**：fork `chat-demo` 作为壳，替换其服务层；SoulMojito 面板通过宿主垫片挂载。
4. **复用**：HTTP 路由层原样进 Worker；纯核心包与 DSH 插件共享，禁止复制后各改各的。
5. **对照**：DSH 插件保留为 parity oracle；同一夹具的提示词与行为对齐是发布门禁。
6. **供应商**：OpenAI 兼容端点为一等公民，用户自填 Base URL、API key 与模型；浏览器直连，密钥只进 IndexedDB，CORS 被拒时明确报错，不做隐藏中继。

## 计划结构

```text
packages/
  web/               # chat-demo fork（React 19）
  panel/             # SoulMojito 面板宿主垫片与挂载
  browser-runtime/   # Worker：存储垫片、pi 宿主适配、HTTP 桥
  contracts/         # API 与宿主契约类型
docs/
```

## 下一步

P0 预研（2 周）：OPFS 存储语义、Worker 内 pi Agent、`prepareRequest` 规范上下文、chat-demo 工具步渲染。四条全部通过才进入 P1。

## 许可证

本项目将复用 GPL-3.0 的 `DSH-SoulMojito` 代码，因此整体必须保持 GPL-3.0 兼容；`chat-demo` 与 `pi` 为 MIT，分发时保留其版权与许可声明。仓库根已包含 `LICENSE`（GPL-3.0）与 `NOTICE`（第三方声明）。
