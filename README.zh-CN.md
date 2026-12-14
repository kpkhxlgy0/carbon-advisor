# Carbon Advisor

[English](README.md) | [简体中文](README.zh-CN.md)

一个 Antigravity 插件及零依赖本地 stdio MCP 服务：让你的主力编程模型（如 **Gemini 4 Neon**、**Claude Opus**）在日常开发全程主导，仅在需要方案把关、疑难排查或最终验收时，按需调用 **Gemini 4 Carbon (High)** 作为只读技术顾问——在 **Antigravity** 和 **OpenCode** 中复刻 Claude Code `/advisor` 的工作体验。

## 为什么做 Carbon Advisor？

Antigravity 原生的 **Orchestrator** 模式是“每轮先由高配 Planner 规划 → 再下放给 Executor 执行”；而 **Carbon Advisor** 实现的是相反的“主力全程主跑 + 按需召唤顶级顾问”模式：

| 模式 | 日常主力由谁主导 | Gemini 4 Carbon 何时出场 | 上下文与验收机制 |
| --- | --- | --- | --- |
| **Antigravity 原生 Orchestrator** | Carbon 每单先做规划，再交 Executor 执行 | 几乎每轮都会出场 | 平台自动内部交接 |
| **Carbon Advisor（本插件）** | 主模型（如 **Gemini 4 Neon**）全程主跑 | **按需触发**：复杂方案评审、卡壳难题、最终验收闭环 | 主代理传入 diff 与原始测试输出；Carbon 通过 `conversation_id` 跨轮保留上下文 |

## 核心特性

- **零第三方依赖**：纯 Node.js ESM（`scripts/mcp-server.mjs`），跨 Windows / macOS / Linux 开箱即用。
- **严格只读且超省 Token**：使用独立 `carbon-advisor` Agent（`excludeDefaultComponents: true`、`tools: []`），并在空目录 `runtime/` 下运行无头 `agy`——绝不改文件、不跑命令、不拉起项目 MCP，单轮系统提示词输入开销降低约 80%。
- **同任务多轮续聊**：通过 `agy --input-format stream-json --output-format stream-json` 经 stdin 传大段 diff/日志（规避 Windows 命令行长度限制），并用 `conversation_id` 串起第 1~3 轮评审。
- **防递归隔离**：子进程自动剥离父会话环境变量，并通过 `CARBON_ADVISOR_NESTED=1` 禁用嵌套工具暴露。
- **中英文自适应**：自动跟随调用方提问语言回复（中文问回中文，英文问回英文）。
- **跨客户端复用**：既可作为 Antigravity 原生插件一键开关，也可直接挂进 **OpenCode** 或任意 stdio MCP 客户端。

## 前置条件

1. 已安装 **Node.js 18+** 并在 `PATH` 中可用。
2. 已安装 **Antigravity CLI（`agy`）** 并完成登录（可用 `agy usage` 确认已登录）。
3. 当前账号有 **`gemini-4-carbon-high`** 模型权限（可用 `agy models` 确认）。

## 安装方法

### 1. Antigravity（App 与 CLI）

先克隆仓库：

```bash
git clone https://github.com/kpkhxlgy0/carbon-advisor.git
```

**方式 A — 通过 CLI 安装：**

```bash
agy plugin install ./carbon-advisor
```

**方式 B — 在 `~/.gemini/config/plugins.json` 中注册（直接指向本地 git 仓库，方便随时 `git pull` 更新）：**

```json
{
  "entries": [
    {
      "path": "/你的路径/carbon-advisor"
    }
  ]
}
```

启用后 Antigravity 会自动加载：
- MCP 服务 `carbon-advisor_carbon`，暴露 `consult_carbon` 工具（`eager: true` 直接注册，超时 600 秒）
- 零工具纯思考 Agent：`carbon-advisor`
- 常驻验收闭环规则：`rules/AGENTS.md`

新开对话并将主模型选为 **Gemini 4 Neon** 时自动生效；若主模型不是 Neon（如已是 Carbon、Hydrogen 或其他模型），规则会自动跳过闭环（除非你本轮显式要求调用）。

### 2. OpenCode（独立配置，零绝对路径）

若希望 OpenCode 完全独立、跨盘符/跨机器只同步 `$OPENCODE_CONFIG_DIR` 即可用，可将 `scripts/mcp-server.mjs`（和空目录 `runtime/.keep`）放到 `$OPENCODE_CONFIG_DIR/mcp/carbon-advisor/` 下，然后在 `$OPENCODE_CONFIG_DIR/opencode.json` 的 `mcp.servers` 中添加：

```json
{
  "mcp": {
    "servers": {
      "carbon-advisor": {
        "type": "local",
        "protocol": "legacy",
        "command": [
          "node",
          "{env:OPENCODE_CONFIG_DIR}/mcp/carbon-advisor/scripts/mcp-server.mjs"
        ],
        "cwd": "{env:OPENCODE_CONFIG_DIR}",
        "environment": {
          "CARBON_ADVISOR_MODEL": "gemini-4-carbon-high",
          "CARBON_ADVISOR_AGENT": "auto",
          "CARBON_ADVISOR_TIMEOUT_MS": "480000"
        },
        "timeout": {
          "startup": 30000,
          "catalog": 30000,
          "execution": 600000
        }
      }
    }
  }
}
```

> **提示**：`CARBON_ADVISOR_AGENT=auto` 会自动探测 `agy agents`——本机装了 Antigravity `carbon-advisor` 插件时自动使用零工具精简 Agent 省 token；若只装了 OpenCode 没装 Antigravity 插件，则自动降级为 `agy --mode plan` + 内置只读提示词，无需任何额外依赖。

随后将 [docs/AGENTS.zh-CN.md](docs/AGENTS.zh-CN.md)（或英文版 [rules/AGENTS.md](rules/AGENTS.md)）的内容加入 OpenCode 全局 `AGENTS.md` 即可启用完整验收闭环。

### 3. 其他 stdio MCP 客户端

在任意支持 stdio MCP 的客户端中配置：

- **Command**：`node`
- **Args**：`["/你的路径/carbon-advisor/scripts/mcp-server.mjs"]`

## 工具参数：`consult_carbon`

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `stage` | `"plan" \| "review" \| "clarify" \| "consult"` | 是 | 调用阶段：`plan` 方案评审、`review` 验收评审、`clarify` 分歧澄清、`consult` 难题咨询。 |
| `task` | `string` | 是 | 任务目标、范围与约束摘要（同任务续聊时可简写本轮焦点）。 |
| `content` | `string` | 是 | 待评审核心材料：实现方案、技术卡点、改动文件列表与关键 diff 摘要，或分歧点说明。 |
| `evidence` | `string` | 否 | 可核对的客观证据原文：实际运行的构建/测试命令及其通过或失败的原始输出、错误日志、关键代码片段。 |
| `conversation_id` | `string` | 否 | 上一轮 `consult_carbon` 返回的 `conversation_id`，用于延续同一任务的 Carbon 上下文。 |
| `model` | `string` | 否 | 可选的模型 slug 覆盖（默认 `gemini-4-carbon-high`）。 |

## 环境变量配置

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `CARBON_ADVISOR_MODEL` | `gemini-4-carbon-high` | 默认调用的 Antigravity 模型 slug（见 `agy models`）。 |
| `CARBON_ADVISOR_AGENT` | `auto` | `"auto"` 在检测到 `carbon-advisor` 时自动启用零工具 Agent，否则降级为 `--mode plan`；也可显式指定 Agent 名，或设 `""` 固定走 `--mode plan`。 |
| `CARBON_ADVISOR_TIMEOUT_MS` | `480000` | 单轮超时时间（毫秒，默认 8 分钟）。 |
| `CARBON_ADVISOR_RUNTIME_DIR` | `<base>/runtime` | 无头子进程 `agy` 使用的隔离空工作目录。 |
| `CARBON_ADVISOR_AGY_BIN` | _（自动从 `PATH` 查找）_ | 手动指定 `agy` / `agy.exe` 可执行文件路径。 |

## 7 步 Advisor 验收闭环

规则正文见 [docs/AGENTS.zh-CN.md](docs/AGENTS.zh-CN.md)（插件默认加载精简英文版 [rules/AGENTS.md](rules/AGENTS.md)）：

1. **仅主模型为 Gemini 4 Neon 时自动触发**：主模型为 Carbon、Hydrogen 或其他模型时默认跳过（显式要求除外）。
2. **方案先行**：非简单任务动手前先调 `consult_carbon(stage="plan")`，记录 `conversation_id`。
3. **执行并收集证据**：实现后保留改动文件列表、关键 diff 摘要和验证命令原始输出。
4. **带证据验收**：调用 `consult_carbon(stage="review", conversation_id=...)` 进行客观验收。
5. **修复与分歧澄清**：存在 `[阻塞]` 项则修复复审；若意见与客观证据矛盾，摆出原始证据调 `stage="clarify"` 澄清。
6. **最多 3 轮上限**：3 轮仍未通过则暂停并向用户汇报现状、分歧与建议。
7. **签字放行**：仅在 advisor 验收通过后汇报完成，并简述验收轮数与主要修复点。

## 目录结构

```text
carbon-advisor/
├── plugin.json             # Antigravity 插件清单
├── mcp_config.json         # Antigravity MCP 配置
├── assets/logo.svg         # 插件图标
├── agents/
│   └── carbon-advisor.md   # 零工具纯思考 Carbon Advisor Agent
├── rules/
│   └── AGENTS.md           # 常驻验收闭环规则（英文，节省 token）
├── docs/
│   └── AGENTS.zh-CN.md     # 验收闭环规则中文参考版
├── scripts/
│   └── mcp-server.mjs      # 零依赖 Node.js stdio MCP 服务
├── runtime/
│   └── .keep               # 无头 agy 专用隔离运行目录
├── README.md               # 英文文档
├── README.zh-CN.md         # 中文文档
└── LICENSE                 # MIT 许可证
```

## 许可证

[MIT](LICENSE)
