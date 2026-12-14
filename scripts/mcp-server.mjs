#!/usr/bin/env node
/**
 * Standalone zero-dependency stdio MCP server exposing `consult_carbon`,
 * backed by Antigravity CLI (`agy`) headless stream-json mode locked to
 * Gemini 4 Carbon. Supports CARBON_ADVISOR_AGENT="auto" so OpenCode works
 * both with and without the Antigravity carbon-advisor plugin installed.
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BASE_ROOT =
  path.basename(__dirname) === "scripts" ? path.resolve(__dirname, "..") : __dirname;
const RUNTIME_DIR =
  process.env.CARBON_ADVISOR_RUNTIME_DIR || path.join(BASE_ROOT, "runtime");

const DEFAULT_MODEL = process.env.CARBON_ADVISOR_MODEL || "gemini-4-carbon-high";
const CONFIGURED_AGENT =
  process.env.CARBON_ADVISOR_AGENT !== undefined
    ? process.env.CARBON_ADVISOR_AGENT.trim()
    : "auto";
const DEFAULT_TIMEOUT_MS = Number.parseInt(
  process.env.CARBON_ADVISOR_TIMEOUT_MS || "480000",
  10
);
const IS_NESTED = process.env.CARBON_ADVISOR_NESTED === "1";

const SUPPORTED_STAGES = new Set(["plan", "review", "clarify", "consult"]);

const FALLBACK_ADVISOR_PREAMBLE = [
  "[Advisor Role — Strictly Read-Only]",
  "You are a senior software architect and technical advisor. Do NOT read files, edit files, or run commands.",
  "Judge strictly from the context, plan, diffs, and verbatim command outputs supplied below.",
  "Reply in the same language as the prompt (Chinese for Chinese prompts, English for English prompts). Be concise and high-signal.",
  "- plan: start with 'Verdict: PASS / REVISE / INSUFFICIENT_EVIDENCE' (or '结论: 通过 / 需修改 / 证据不足').",
  "- review: start with 'Verdict: PASS / FAIL / INSUFFICIENT_EVIDENCE' (or '结论: 通过 / 不通过 / 证据不足'); tag issues [BLOCKER]/[SUGGESTION] (or [阻塞]/[建议]).",
  "- clarify: objectively re-evaluate against the new raw evidence and retract prior objections if disproven.",
  "- consult: lead with the recommendation, root cause, key trade-offs, and next minimal verification step.",
].join("\n");

const TOOL_DEFINITION = {
  name: "consult_carbon",
  description:
    "Consult Gemini 4 Carbon (High) as a read-only technical advisor (plan review, final acceptance review with diff/test evidence, discrepancy clarification, or hard-problem guidance). Pass the returned conversation_id on subsequent rounds of the same task to keep context and hit prompt cache.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["stage", "task", "content"],
    properties: {
      stage: {
        type: "string",
        enum: ["plan", "review", "clarify", "consult"],
        description:
          "Consultation stage: 'plan' before complex edits, 'review' for acceptance with diff & test output, 'clarify' when advisor feedback conflicts with evidence, or 'consult' for hard technical questions.",
      },
      task: {
        type: "string",
        description:
          "Concise task goal, scope, and constraints (can be brief on follow-up turns using conversation_id).",
      },
      content: {
        type: "string",
        description:
          "Main material for Carbon to evaluate: proposed plan, technical dilemma, changed file list + key diff summary, or disputed point.",
      },
      evidence: {
        type: "string",
        description:
          "Verifiable raw evidence: commands executed and verbatim pass/fail outputs, error logs, or key source snippets. Required for 'review' and 'clarify' whenever applicable.",
      },
      conversation_id: {
        type: "string",
        description:
          "Optional conversation_id returned by an earlier consult_carbon call for the same task, enabling multi-round context continuity and cache hits.",
      },
      model: {
        type: "string",
        description:
          "Optional Antigravity model slug override (defaults to gemini-4-carbon-high).",
      },
    },
  },
};

function logErr(msg) {
  process.stderr.write(`[carbon-advisor] ${msg}\n`);
}

function sendMessage(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function sendResult(id, result) {
  sendMessage({ jsonrpc: "2.0", id, result });
}

function sendError(id, code, message, data) {
  const err = { code, message };
  if (data !== undefined) err.data = data;
  sendMessage({ jsonrpc: "2.0", id, error: err });
}

function resolveAgyExecutable() {
  if (process.env.CARBON_ADVISOR_AGY_BIN) {
    return process.env.CARBON_ADVISOR_AGY_BIN;
  }
  const candidates =
    process.platform === "win32" ? ["agy.exe", "agy.cmd", "agy"] : ["agy"];
  const pathDirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    for (const name of candidates) {
      const full = path.join(dir, name);
      try {
        if (fs.existsSync(full) && fs.statSync(full).isFile()) {
          return full;
        }
      } catch {
        // Ignore unreadable PATH entries.
      }
    }
  }
  return process.platform === "win32" ? "agy.exe" : "agy";
}

function buildChildEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (
      key.startsWith("ANTIGRAVITY_") ||
      key.startsWith("AGY_REQUIRE_") ||
      key.startsWith("OPENCODE_")
    ) {
      delete env[key];
    }
  }
  env.CARBON_ADVISOR_NESTED = "1";
  return env;
}

let cachedAutoAgentPromise = null;

function resolveEffectiveAgent(agyBin) {
  if (CONFIGURED_AGENT !== "auto") {
    return Promise.resolve(CONFIGURED_AGENT);
  }
  if (!cachedAutoAgentPromise) {
    cachedAutoAgentPromise = new Promise((resolve) => {
      fs.mkdirSync(RUNTIME_DIR, { recursive: true });
      const child = spawn(agyBin, ["agents"], {
        cwd: RUNTIME_DIR,
        env: buildChildEnv(),
        stdio: ["ignore", "pipe", "ignore"],
        windowsHide: true,
      });
      let out = "";
      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        clearTimeout(t);
        resolve(val);
      };
      const t = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // Ignore kill error.
        }
        finish("");
      }, 10000);
      child.stdout.on("data", (d) => (out += d.toString("utf8")));
      child.on("error", () => finish(""));
      child.on("close", () => {
        const names = out
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
        finish(names.includes("carbon-advisor") ? "carbon-advisor" : "");
      });
    });
  }
  return cachedAutoAgentPromise;
}

function buildAdvisorPrompt({ stage, task, content, evidence, includePreamble }) {
  const sections = [];
  if (includePreamble) {
    sections.push(FALLBACK_ADVISOR_PREAMBLE);
  }
  sections.push(
    `[Stage] ${stage}`,
    `[Task & Constraints]\n${task.trim()}`,
    `[Content to Evaluate]\n${content.trim()}`
  );
  if (evidence && evidence.trim().length > 0) {
    sections.push(`[Verifiable Raw Evidence]\n${evidence.trim()}`);
  }
  return sections.join("\n\n");
}

async function runCarbonTurn({ stage, task, content, evidence, conversationId, model }) {
  fs.mkdirSync(RUNTIME_DIR, { recursive: true });

  const agyBin = resolveAgyExecutable();
  const effectiveAgent = await resolveEffectiveAgent(agyBin);
  const effectiveModel = (model && model.trim()) || DEFAULT_MODEL;
  const trimmedConvId = conversationId ? conversationId.trim() : "";

  const prompt = buildAdvisorPrompt({
    stage,
    task,
    content,
    evidence,
    includePreamble: !effectiveAgent && !trimmedConvId,
  });

  return new Promise((resolve, reject) => {
    const args = [
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--model",
      effectiveModel,
      "--disable-slash-commands",
    ];
    if (effectiveAgent) {
      args.push("--agent", effectiveAgent);
    } else {
      args.push("--mode", "plan");
    }
    if (trimmedConvId) {
      args.push("--conversation", trimmedConvId);
    }

    const child = spawn(agyBin, args, {
      cwd: RUNTIME_DIR,
      env: buildChildEnv(),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    let settled = false;
    let initConversationId = trimmedConvId;
    let resultEvent = null;
    const stderrChunks = [];
    const textDeltas = [];

    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(val);
    };

    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // Ignore kill error.
      }
      finish(
        new Error(
          `Carbon advisor timed out after ${Math.round(DEFAULT_TIMEOUT_MS / 1000)}s.`
        )
      );
    }, DEFAULT_TIMEOUT_MS);

    child.on("error", (err) => {
      finish(new Error(`Failed to spawn agy (${agyBin}): ${err.message}`));
    });

    child.stderr.on("data", (chunk) => {
      stderrChunks.push(chunk.toString("utf8"));
    });

    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let parsed;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        return;
      }
      if (parsed.event === "init" && parsed.conversation_id) {
        initConversationId = parsed.conversation_id;
      } else if (
        parsed.event === "step_update" &&
        parsed.step_update &&
        parsed.step_update.step_type === "agent_response" &&
        typeof parsed.step_update.text_delta === "string"
      ) {
        textDeltas.push(parsed.step_update.text_delta);
      } else if (parsed.event === "result" && parsed.result) {
        resultEvent = parsed.result;
        try {
          child.stdin.end();
        } catch {
          // Ignore already-closed stdin.
        }
      }
    });

    child.on("close", (code) => {
      rl.close();
      const stderrText = stderrChunks.join("").trim();
      if (resultEvent) {
        if (resultEvent.status && resultEvent.status !== "SUCCESS") {
          finish(
            new Error(
              `agy returned status=${resultEvent.status}: ${resultEvent.error || stderrText || "unknown error"}`
            )
          );
          return;
        }
        const finalText =
          (typeof resultEvent.response === "string" && resultEvent.response.trim()) ||
          textDeltas.join("").trim();
        finish(null, {
          conversationId: resultEvent.conversation_id || initConversationId,
          model: effectiveModel,
          agent: effectiveAgent || "default(plan)",
          response: finalText,
          durationSeconds: resultEvent.duration_seconds,
          numTurns: resultEvent.num_turns,
          usage: resultEvent.usage || null,
        });
        return;
      }
      finish(
        new Error(
          `agy exited with code ${code} without a result event.${stderrText ? ` stderr: ${stderrText}` : ""}`
        )
      );
    });

    const userEvent = {
      event: "user",
      message: { content: prompt },
    };
    child.stdin.write(`${JSON.stringify(userEvent)}\n`, "utf8");
  });
}

function formatAdvisorResult(res) {
  const metaParts = [
    `conversation_id: ${res.conversationId || "(none)"}`,
    `model: ${res.model}`,
    `agent: ${res.agent}`,
  ];
  if (typeof res.numTurns === "number") {
    metaParts.push(`turn: ${res.numTurns}`);
  }
  if (typeof res.durationSeconds === "number") {
    metaParts.push(`duration: ${res.durationSeconds.toFixed(1)}s`);
  }
  if (res.usage) {
    const u = res.usage;
    metaParts.push(
      `tokens(in=${u.input_tokens ?? 0}, cache=${u.cache_read_tokens ?? 0}, think=${u.thinking_tokens ?? 0}, out=${u.output_tokens ?? 0})`
    );
  }
  return `${res.response}\n\n---\n${metaParts.join(" | ")}`;
}

async function handleRequest(msg) {
  const { id, method, params } = msg;

  if (id === undefined || id === null) {
    return;
  }

  try {
    if (method === "initialize") {
      const requestedVersion =
        params && typeof params.protocolVersion === "string"
          ? params.protocolVersion
          : "2025-03-26";
      sendResult(id, {
        protocolVersion: requestedVersion,
        capabilities: {
          tools: {},
        },
        serverInfo: {
          name: "carbon-advisor",
          version: "1.0.0",
        },
      });
      return;
    }

    if (method === "ping") {
      sendResult(id, {});
      return;
    }

    if (method === "tools/list") {
      sendResult(id, {
        tools: IS_NESTED ? [] : [TOOL_DEFINITION],
      });
      return;
    }

    if (method === "resources/list") {
      sendResult(id, { resources: [] });
      return;
    }

    if (method === "prompts/list") {
      sendResult(id, { prompts: [] });
      return;
    }

    if (method === "tools/call") {
      if (IS_NESTED) {
        sendResult(id, {
          isError: true,
          content: [
            {
              type: "text",
              text: "consult_carbon is disabled inside nested Carbon advisor turns to prevent recursion.",
            },
          ],
        });
        return;
      }

      const toolName = params?.name;
      const args = params?.arguments || {};

      if (toolName !== "consult_carbon") {
        sendError(id, -32602, `Unknown tool: ${toolName}`);
        return;
      }

      const stage = typeof args.stage === "string" ? args.stage.trim() : "";
      const task = typeof args.task === "string" ? args.task : "";
      const content = typeof args.content === "string" ? args.content : "";
      const evidence = typeof args.evidence === "string" ? args.evidence : "";
      const conversationId =
        typeof args.conversation_id === "string" ? args.conversation_id : "";
      const model = typeof args.model === "string" ? args.model : "";

      if (!SUPPORTED_STAGES.has(stage)) {
        sendResult(id, {
          isError: true,
          content: [
            {
              type: "text",
              text: `Invalid stage "${stage}". Must be one of: plan, review, clarify, consult.`,
            },
          ],
        });
        return;
      }
      if (!task.trim() || !content.trim()) {
        sendResult(id, {
          isError: true,
          content: [
            {
              type: "text",
              text: "Both 'task' and 'content' must be non-empty strings.",
            },
          ],
        });
        return;
      }

      const res = await runCarbonTurn({
        stage,
        task,
        content,
        evidence,
        conversationId,
        model,
      });
      sendResult(id, {
        content: [
          {
            type: "text",
            text: formatAdvisorResult(res),
          },
        ],
      });
      return;
    }

    sendError(id, -32601, `Method not found: ${method}`);
  } catch (err) {
    logErr(`Request error (${method}): ${err?.stack || err}`);
    if (method === "tools/call") {
      sendResult(id, {
        isError: true,
        content: [
          {
            type: "text",
            text: `consult_carbon failed: ${err?.message || String(err)}`,
          },
        ],
      });
    } else {
      sendError(id, -32603, err?.message || "Internal error");
    }
  }
}

const inputRl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

inputRl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch (err) {
    logErr(`Invalid JSON on stdin: ${err.message}`);
    return;
  }
  handleRequest(msg);
});

inputRl.on("close", () => {
  process.exit(0);
});
