# Carbon Advisor

[English](README.md) | [简体中文](README.zh-CN.md)

An Antigravity plugin and zero-dependency stdio MCP server that lets your primary coding model (e.g., **Gemini 4 Neon** or **Claude Opus**) consult **Gemini 4 Carbon (High)** on demand as a read-only technical advisor—mirroring the Claude Code `/advisor` workflow across **Antigravity** and **OpenCode**.

## Why Carbon Advisor?

Antigravity's built-in **Orchestrator** mode routes every task through a top-tier planner *first* and delegates edits to a faster executor. **Carbon Advisor** enables the opposite, advisor-style pattern:

| Pattern | Who drives day-to-day work | When Gemini 4 Carbon runs | Context & Verification |
| --- | --- | --- | --- |
| **Antigravity Orchestrator** | Carbon plans every task up front; executor implements | Almost every turn | Automatic handoff managed by platform |
| **Carbon Advisor (this plugin)** | Main model (e.g., **Gemini 4 Neon**) runs the whole session | **Only on demand**: complex plans, tough bugs, and final acceptance gates | Main agent passes structured diffs + raw test output; Carbon keeps multi-round state via `conversation_id` |

## Key Features

- **Zero external dependencies**: Pure Node.js ESM (`scripts/mcp-server.mjs`), works on Windows, macOS, and Linux.
- **Strictly read-only & lean**: Runs a dedicated `carbon-advisor` agent (`excludeDefaultComponents: true`, `tools: []`) in an isolated empty `runtime/` directory—no file writes, no shell commands, no workspace MCP startup overhead, and ~80% smaller system-prompt token footprint.
- **Multi-round context continuity**: Uses `agy --input-format stream-json --output-format stream-json` (avoiding Windows CLI length limits) and resumes the same Carbon thread across rounds via `conversation_id`.
- **Recursion-safe**: Strips parent session env vars and disables tool exposure whenever `CARBON_ADVISOR_NESTED=1`.
- **Bilingual ready**: Automatically responds in the same language as the prompt (English or Chinese).
- **Cross-client**: Native Antigravity plugin, and directly reusable in **OpenCode** or any stdio MCP client.

## Prerequisites

1. **Node.js 18+** on `PATH`.
2. **Antigravity CLI (`agy`)** installed on `PATH` and already authenticated (`agy login` / verify with `agy usage`).
3. An Antigravity plan with access to **`gemini-4-carbon-high`** (check `agy models`).

## Installation

### 1. Antigravity (App & CLI)

Clone the repository and install or register it as a local plugin:

```bash
git clone https://github.com/kpkhxlgy0/carbon-advisor.git
```

**Option A — CLI install:**

```bash
agy plugin install ./carbon-advisor
```

**Option B — Register in `~/.gemini/config/plugins.json` (keeps your git checkout as the live source):**

```json
{
  "entries": [
    {
      "path": "/absolute/path/to/carbon-advisor"
    }
  ]
}
```

Once enabled, Antigravity automatically loads:
- MCP server `carbon-advisor_carbon` exposing `consult_carbon` (eagerly loaded, 600s timeout)
- Pure-reasoning agent `carbon-advisor` (`tools: []`)
- Always-on acceptance loop rule (`rules/AGENTS.md`)

Start a new conversation with **Gemini 4 Neon** to activate the loop automatically. When the primary model is not Neon (e.g., Carbon, Hydrogen, or another model), the rule automatically skips the advisor loop unless you explicitly ask to consult Carbon.

### 2. OpenCode (Standalone, No Absolute Paths)

To keep OpenCode completely self-contained and portable across machines/drives, copy `scripts/mcp-server.mjs` (and an empty `runtime/.keep`) into `$OPENCODE_CONFIG_DIR/mcp/carbon-advisor/`, then add `carbon-advisor` under `mcp.servers` in `$OPENCODE_CONFIG_DIR/opencode.json`:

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

> **Note:** With `CARBON_ADVISOR_AGENT=auto`, the server automatically uses the zero-tool `carbon-advisor` agent whenever the Antigravity plugin is installed on the machine, and falls back to `agy --mode plan` with an embedded read-only advisor prompt if OpenCode is used completely standalone.

Then append [rules/AGENTS.md](rules/AGENTS.md) (or the Chinese version [docs/AGENTS.zh-CN.md](docs/AGENTS.zh-CN.md)) into your OpenCode global `AGENTS.md`.

### 3. Other Stdio MCP Clients

Point any stdio MCP client to:

- **Command**: `node`
- **Args**: `["/absolute/path/to/carbon-advisor/scripts/mcp-server.mjs"]`

## Tool Reference: `consult_carbon`

| Parameter | Type | Required | Description |
| --- | --- | :---: | --- |
| `stage` | `"plan" \| "review" \| "clarify" \| "consult"` | Yes | Consultation stage: plan review, acceptance review, discrepancy clarification, or hard-problem guidance. |
| `task` | `string` | Yes | Concise task goal, scope, and constraints. |
| `content` | `string` | Yes | Proposed plan, technical dilemma, changed file list + key diff summary, or disputed point. |
| `evidence` | `string` | No | Verifiable raw evidence: commands run and verbatim pass/fail outputs, error logs, or source snippets. |
| `conversation_id` | `string` | No | `conversation_id` returned by an earlier turn of the same task to keep Carbon's context across rounds. |
| `model` | `string` | No | Optional `agy` model slug override (defaults to `gemini-4-carbon-high`). |

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `CARBON_ADVISOR_MODEL` | `gemini-4-carbon-high` | Default Antigravity model slug (`agy models`). |
| `CARBON_ADVISOR_AGENT` | `auto` | `"auto"` uses `carbon-advisor` when registered in `agy agents` and falls back to `--mode plan`; pass a specific agent name to pin it, or `""` to always use `--mode plan`. |
| `CARBON_ADVISOR_TIMEOUT_MS` | `480000` | Per-turn timeout in milliseconds (8 minutes). |
| `CARBON_ADVISOR_RUNTIME_DIR` | `<base>/runtime` | Isolated empty working directory for child `agy` processes. |
| `CARBON_ADVISOR_AGY_BIN` | _(auto from `PATH`)_ | Explicit path to the `agy` / `agy.exe` executable. |

## Acceptance Loop Overview

Bundled in [rules/AGENTS.md](rules/AGENTS.md) (Chinese copy: [docs/AGENTS.zh-CN.md](docs/AGENTS.zh-CN.md)):

1. **Neon-only auto trigger**: Automatically activates only when the primary model is **Gemini 4 Neon** (skips Carbon, Hydrogen, and other models unless explicitly requested).
2. **Plan first**: Call `consult_carbon(stage="plan")` on non-trivial tasks and save `conversation_id`.
3. **Execute & gather evidence**: Collect changed files, key diffs, and raw command/test outputs.
4. **Evidence-backed review**: Call `consult_carbon(stage="review", conversation_id=...)` with concrete evidence.
5. **Fix or clarify**: Fix `[BLOCKER]` items and re-review, or call `stage="clarify"` with raw evidence if the advisor contradicts facts.
6. **Cap at 3 rounds**: Escalate to the user after 3 unresolved rounds.
7. **Gate completion**: Claim completion only after advisor approval, noting review rounds and key fixes.

## Directory Structure

```text
carbon-advisor/
├── plugin.json             # Antigravity plugin manifest
├── mcp_config.json         # Antigravity MCP server definition
├── assets/logo.svg         # Plugin icon
├── agents/
│   └── carbon-advisor.md   # Read-only, zero-tool Carbon advisor agent
├── rules/
│   └── AGENTS.md           # Always-on acceptance loop rule (English)
├── docs/
│   └── AGENTS.zh-CN.md     # Chinese reference copy of the acceptance loop rule
├── scripts/
│   └── mcp-server.mjs      # Zero-dependency Node.js stdio MCP server
├── runtime/
│   └── .keep               # Isolated working directory for headless agy runs
├── README.md
├── README.zh-CN.md
└── LICENSE
```

## License

[MIT](LICENSE)
