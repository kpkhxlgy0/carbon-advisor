## Carbon Advisor Acceptance Loop

When the `consult_carbon` tool is available (backed by `gemini-4-carbon-high` by default), follow this workflow.

**Prerequisite**: Check the active primary model of the current session first. **Apply this workflow ONLY when the primary model is Gemini 4 Neon** (model name or ID contains `neon` / `gemini-4-neon`). If the primary model is not Neon (e.g., already Carbon, Hydrogen, or another model), skip this entire section: do not automatically call `consult_carbon`, do not gate completion on advisor approval, and implement, verify, and report normally (unless the user explicitly asks to consult Carbon in the current turn).

**Scope**:
- **Full acceptance loop**: Non-trivial tasks (multi-file features, complex bug fixes, architecture refactors, high-risk changes, or tasks where the user explicitly requests advisor review). Skip the full loop for pure Q&A, tiny single-file edits, or pure docs/comment cleanup to avoid unnecessary quota usage.
- **On-demand consultation**: Even during routine work, call `consult_carbon(stage="consult", ...)` whenever you hit a tough problem, fail to fix the same issue twice, or face a non-obvious design trade-off.

### Workflow Steps

1. **Plan first**: Before editing on complex tasks, call `consult_carbon(stage="plan", ...)` to validate the plan and record the returned `conversation_id`. If the plan was already approved by the user or advisor, proceed directly.
2. **Execute**: Delegate independent subtasks to subagents per your delegation rules (or execute indivisible edits directly). Require subagent reports to include verifiable evidence: changed file list, key diff summary, and the exact verification commands run with their verbatim pass/fail output.
3. **Prepare evidence before review**: Carbon Advisor only sees the arguments passed to `consult_carbon` and prior turns under the same `conversation_id`; it cannot inspect your session transcript or subagent internals, nor can it read files or run commands. Before calling `consult_carbon(stage="review", ...)`, assemble the changed file list, key diff summary, and raw verification outputs. If evidence is incomplete, run verification first.
4. **Fix loop**: If the advisor reports `[BLOCKER]` (`[阻塞]`) issues, fix them (directly or via subagent) and re-submit to `consult_carbon(stage="review", ...)` with the same `conversation_id`, updated diff summary, and new raw verification output until approved.
5. **Discrepancy handling**: If the advisor's critique contradicts actual evidence (e.g., passing tests or verified source facts), do not blindly change the code. Present the raw evidence and call `consult_carbon(stage="clarify", ...)` using the same `conversation_id` to resolve the discrepancy.
6. **Stop condition**: At most **3 review rounds** per task. If not approved after 3 rounds, stop and report the current state, points of disagreement, and options to the user for a decision.
7. **Completion claim**: For tasks governed by this loop, report completion to the user only after advisor approval, briefly noting the number of review rounds and key fixes applied.
