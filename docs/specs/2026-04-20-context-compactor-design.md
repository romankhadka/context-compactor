# context-compactor — Design Spec

**Date:** 2026-04-20
**Status:** Design approved; pending implementation plan
**Author:** Roman Khadka

## Problem

Large language models exhibit *output decay*: response quality degrades as the context window fills, independent of the hard token limit. Public long-context benchmarks (Lost-in-the-Middle, RULER, NeedleInAHaystack) show meaningful degradation beginning in the 30–50% fill range for reasoning-heavy work, steepening past ~70%.

Claude Code's built-in auto-compact triggers only when the context window approaches exhaustion — well inside the degraded zone. By the time it fires, the session has already been producing lower-quality output for many turns. A user who wants to preserve quality has to watch the statusline themselves and call `/compact` at the right moment, which is cognitive load; a blunt global threshold would ignore that code-editing sessions and long-document sessions have different decay profiles.

## Goal

Ship a Claude Code plugin that watches each session and nudges the user to `/compact` at the moment that best balances **compacted-context fidelity** against **output-decay cost**. The plugin is advisory — it never blocks a turn and never compacts on the user's behalf. It is installable by anyone and works out of the box with zero configuration.

Non-goals:

- Auto-running `/compact` without user consent (option C from brainstorm — rejected).
- Summarizing or checkpointing the session (scope creep — separate tool if needed).
- Telemetry, network calls, or any data leaving the user's machine.

## High-level strategy

Five core decisions, locked in during brainstorm:

1. **Hybrid prompting.** Two tiers: a soft "advisory" injected into Claude's context (invisible to the user) and a stronger "nudge" shown to the user as a `systemMessage`. The user always makes the final call.
2. **Task-type aware thresholds.** The hook heuristically classifies each session (code-editing, exploration, planning, mixed) and applies a different `(advise_at, prompt_at)` pair per task type. Initial defaults are educated guesses; configurable per user.
3. **Statusline-primary token estimator.** The statusline stdin exposes `context_window.used_percentage` and `context_window.context_window_size` directly (verified against current Claude Code docs). The statusline script captures this to a cache file; hooks read it. Only if no statusline data exists yet (cold start) does the plugin fall back to character-count ÷ 4 on the transcript slice since the last compact.
4. **Dual-tier prompting with one-shot suppression.** Below `advise_at` → silent. Between advise and prompt → soft signal to Claude. At/above `prompt_at` → signal + user-visible nudge. If the user's next prompt does not contain `/compact`, suppress both tiers for ten turns.
5. **Plugin + marketplace packaging.** Two repos: the plugin itself (`context-compactor`) and a marketplace manifest (`claude-marketplace`) that lists it. Hook runtime is Node.js (stdlib only — every Claude Code user already has Node, no `npm install` required to run the plugin).

## Architecture

Two repos:

```
github.com/<you>/claude-marketplace               ← marketplace
└── .claude-plugin/
    └── marketplace.json                          ← lists context-compactor

github.com/<you>/context-compactor                ← plugin
├── .claude-plugin/
│   └── plugin.json                               ← manifest
├── hooks/
│   ├── user_prompt_submit.js                     ← fires every turn
│   ├── pre_compact.js                            ← clears session state on /compact
│   └── session_end.js                            ← best-effort cleanup
├── statusline/
│   └── statusline.js                             ← captures richer token signal → cache file
├── lib/
│   ├── estimator.js
│   ├── classifier.js
│   ├── thresholds.js
│   ├── state.js
│   └── transcript.js
├── commands/
│   └── compactor-status.md                       ← /compactor-status
├── config/
│   └── defaults.json
├── tests/
│   ├── unit/
│   ├── scenario/
│   ├── integration/
│   └── fixtures/
├── README.md
├── LICENSE (MIT)
└── .github/workflows/test.yml
```

Runtime cache lives at `~/.claude/plugins/cache/context-compactor/`:

```
state/<session_id>.json                           ← per-session state
statusline-cache.json                             ← written by statusline, read by hooks
errors.log (+ errors.log.1)                       ← size-rotated at 1MB
config.json                                       ← optional user override
```

## Per-turn lifecycle

Every user turn fires `UserPromptSubmit`. The hook:

1. Sweeps expired state files (> 14 days).
2. Reads stdin JSON: `session_id`, `transcript_path`, `hook_event_name`, `cwd`, **`prompt`** (the user's submitted text — used in step 5 for the dismissal check).
3. Loads `state[session_id]`; increments `turn_count`.
4. If `suppressed_until_turn` is set and `turn_count < suppressed_until_turn` → save and exit silently.
5. If `last_prompt_turn` is set and `prompt` does **not** contain `/compact` → this is a dismissal: set `suppressed_until_turn = turn_count + 10`, clear `last_prompt_turn`, save, exit silently.
6. Run the estimator. Priority order: (a) fresh statusline cache (mtime < 30s) — use `used_percentage / 100` as the fraction; (b) stale statusline cache (any age, any data) — use its last-known fraction with a `stale: true` flag; (c) cold-start fallback — character-count ÷ 4 on the post-last-compact transcript slice (base64 blobs replaced with `"[image]"` placeholder) divided by a best-guess context limit (200000 unless overridden).
7. Run the classifier over the last ~20 transcript turns: dominant tool-call mix → `code_edit` | `exploration` | `planning` | `mixed`.
8. Resolve thresholds via `defaults.json` ⊕ `config.json` deep-merge.
9. Emit output by tier. The hook contract places `additionalContext` inside `hookSpecificOutput`. `systemMessage` is listed in the universal hook output table ("warning message shown to the user") but is not explicitly documented per-event for UserPromptSubmit — its rendering behavior here is ambiguous. The plugin uses a **belt-and-suspenders strategy**: emit `systemMessage` at the top level *and* embed the user-visible nudge inside `additionalContext` with explicit "inform the user:" framing so Claude relays it even if the top-level field doesn't render. The pre-release checklist verifies which path actually surfaces.
   - `fraction < advise_at` → no output.
   - `advise_at ≤ fraction < prompt_at` (advise tier) →
     ```json
     { "hookSpecificOutput": { "hookEventName": "UserPromptSubmit",
                               "additionalContext": "[context-compactor advisory] <why we're flagging this>" } }
     ```
   - `fraction ≥ prompt_at` (prompt tier) →
     ```json
     { "systemMessage": "⚠ Context ~<pct>% of decay-safe window for <task_type>. Consider /compact when your current sub-task finishes.",
       "hookSpecificOutput": { "hookEventName": "UserPromptSubmit",
                               "additionalContext": "[context-compactor] <advisory>. Inform the user: context is past their <task_type> decay threshold; recommend they run /compact at the next natural boundary." } }
     ```
     Also set `last_prompt_turn = turn_count` in state.
10. Save state. Exit 0.

`PreCompact` fires for both manual (`/compact`) and automatic compactions. Either case should clear the session's state file — any stale `last_prompt_turn` or `suppressed_until_turn` is irrelevant after a compaction. The hook does not branch on the `matcher` ("manual" vs "auto"); it simply clears.

`SessionEnd` clears the state file as best-effort cleanup; the TTL sweep covers sessions where `SessionEnd` doesn't fire.

## Components

### `lib/transcript.js`
Streams the JSONL transcript, finds the last `PostCompact` marker (or start-of-file), returns everything after it. Strips `data:image/…;base64,…` payloads and replaces them with a fixed-size `"[image]"` placeholder so char counts remain token-proportional. Skips malformed lines. Never loads the full file.

### `lib/estimator.js`
```
estimate(transcriptPath, cacheDir) →
  { tokens: number, fraction: number, contextLimit: number,
    source: "statusline_fresh" | "statusline_stale" | "fallback" }
```
Three-tier priority:

1. **Fresh statusline cache** (mtime within `statusline_cache_ttl_seconds`, default 30s) → use `context_window.used_percentage / 100` as `fraction`, `context_window.context_window_size` as `contextLimit`. Source: `"statusline_fresh"`. This is the primary path for any active session.
2. **Stale statusline cache** (any age, any recorded data) → use last-known `used_percentage` anyway. It's a lower bound (context only grows between our reads); better than guessing. Source: `"statusline_stale"`.
3. **Cold-start fallback** (no statusline cache has ever been written, e.g. first run before statusline has rendered) → sum character lengths from `transcript.readSinceLastCompact` and divide by 4. Divide by `env.CLAUDE_CONTEXT_LIMIT` if set, else `200000`. Source: `"fallback"`.

Never returns `NaN` or negative values; clamps `fraction` to `[0, 1.5]` so a runaway estimate still sorts into the prompt tier.

### `lib/classifier.js`
```
classify(messages) → "code_edit" | "exploration" | "planning" | "mixed"
```
Counts tool-use blocks across last 20 turns:
- `code_edit` ← Edit + Write + NotebookEdit
- `exploration` ← Read + Grep + Glob
- `planning` ← WebFetch + WebSearch + user messages > 1000 chars
- `Bash` calls are attributed to whichever of the above has the higher share.

Returns the dominant bucket. Ties → `"mixed"`, which takes the most conservative (lowest) threshold profile.

### `lib/thresholds.js`
```
resolve(taskType, userConfig?) → { advise_at, prompt_at, suppression_turns }
```
Defaults (fractions of context window, honestly labeled as initial guesses in `README.md`):

| profile | advise_at | prompt_at |
|---|---|---|
| code_edit | 0.35 | 0.55 |
| exploration | 0.40 | 0.60 |
| planning | 0.45 | 0.65 |
| mixed | 0.35 | 0.55 |

Global `suppression_turns = 10`. User config deep-merges on top.

### `lib/state.js`
```
load(sessionId, cacheDir) → State
save(sessionId, cacheDir, state) → void
clear(sessionId, cacheDir) → void
sweepExpired(cacheDir, maxAgeDays = 14) → void
```
State schema:
```json
{
  "schema_version": 1,
  "session_id": "…",
  "turn_count": 0,
  "last_prompt_turn": null,
  "suppressed_until_turn": null,
  "last_task_type": "exploration",
  "last_fraction": 0.206,
  "updated_at": "2026-04-20T10:11:12Z"
}
```
All writes atomic: `writeFileSync(tmp)` → `renameSync(tmp, real)`. Atomic on POSIX and on NTFS for same-volume renames.

### `hooks/user_prompt_submit.js`
Orchestrator. Thin composition of the libs above. Never crashes the turn: `uncaughtException` and `unhandledRejection` handlers both `exit(0)` after logging.

### `hooks/pre_compact.js`
One call: `state.clear(session_id, cacheDir)`; exit 0.

### `hooks/session_end.js`
Same as pre_compact — best-effort cleanup.

### `statusline/statusline.js`
Runs on every statusline render. Reads stdin JSON (per Claude Code's documented statusline contract: `model`, `session_id`, `transcript_path`, `cwd`, `workspace`, `output_style`, and crucially `context_window` with `used_percentage`, `context_window_size`, `total_input_tokens`, `total_output_tokens`, `current_usage`).

On every render, atomically writes:
```json
{
  "schema_version": 1,
  "used_percentage": 38,
  "context_window_size": 200000,
  "current_usage": {
    "input_tokens": 8500,
    "output_tokens": 1200,
    "cache_creation_input_tokens": 5000,
    "cache_read_input_tokens": 2000
  },
  "mtime": 1745200000000
}
```
to `cacheDir/statusline-cache.json`.

Then prints the user's configured passthrough statusline string (respecting `passthrough_command` in config — we shell out and pipe through), or a minimal default (`"{model} · {used_percentage}% ctx"`) if none configured. The plugin *taps into* the statusline slot; it does not try to dictate the user's statusline UI.

### `commands/compactor-status.md`
Slash command that reads the current session's state file and reports: estimated fraction, source (statusline vs fallback), task type, thresholds, suppression status, last nudge turn. No state mutation.

### `config/defaults.json`
```json
{
  "schema_version": 1,
  "profiles": {
    "code_edit":   { "advise_at": 0.35, "prompt_at": 0.55 },
    "exploration": { "advise_at": 0.40, "prompt_at": 0.60 },
    "planning":    { "advise_at": 0.45, "prompt_at": 0.65 },
    "mixed":       { "advise_at": 0.35, "prompt_at": 0.55 }
  },
  "suppression_turns": 10,
  "statusline_cache_ttl_seconds": 30,
  "state_file_ttl_days": 14
}
```

### `.claude-plugin/plugin.json`
```json
{
  "name": "context-compactor",
  "version": "0.1.0",
  "description": "Task-aware context monitor: nudges you to /compact at the right moment so output quality doesn't decay.",
  "author": { "name": "Roman Khadka" },
  "hooks": {
    "UserPromptSubmit": [{ "command": "node ${CLAUDE_PLUGIN_ROOT}/hooks/user_prompt_submit.js" }],
    "PreCompact":       [{ "command": "node ${CLAUDE_PLUGIN_ROOT}/hooks/pre_compact.js" }],
    "SessionEnd":       [{ "command": "node ${CLAUDE_PLUGIN_ROOT}/hooks/session_end.js" }]
  },
  "statusline": { "command": "node ${CLAUDE_PLUGIN_ROOT}/statusline/statusline.js" },
  "commands":   ["commands/compactor-status.md"]
}
```

## Data flow — four paths

### Path A — Quiet turn (below `advise_at`)
User prompt → hook estimates fraction < advise_at → no output. Invisible to user and to Claude.

### Path B — Advise tier (`advise_at ≤ fraction < prompt_at`)
Hook emits `hookSpecificOutput.additionalContext` only. Claude sees the advisory and uses judgment. User sees nothing directly. No state change beyond `last_fraction` / `last_task_type`.

### Path C — Prompt tier then compact
Turn N: hook emits top-level `systemMessage` **plus** `additionalContext` with "inform the user" framing; sets `last_prompt_turn = N`.
Turn N+1: user runs `/compact` → `PreCompact` hook clears state (matcher value "manual" or "auto" both handled the same way).
Turn N+2: statusline renders post-compact → cache updates to a lower `used_percentage`; estimator reads fresh low value → quiet turn.

### Path D — Prompt tier then dismissal
Turn N: hook emits prompt-tier output; sets `last_prompt_turn = N`.
Turn N+1: user sends any prompt whose text does not contain `/compact` → `suppressed_until_turn = N+11`; clear `last_prompt_turn`; exit silently.
Turns N+2…N+10: all checks suppressed; exit silently.
Turn N+11: suppression expires; tier checks resume.

## Error handling

One rule, applied everywhere: **a buggy or broken context-compactor is never allowed to degrade a user's Claude Code session.** Every hook installs `uncaughtException` / `unhandledRejection` handlers that exit 0 after logging. Every external I/O is wrapped and returns a safe default on failure.

| Failure | Action | User visibility |
|---|---|---|
| Malformed stdin JSON | Exit 0 | None |
| `transcript_path` missing / unreadable | Exit 0 | None |
| JSONL line malformed | Skip that line | None |
| Statusline cache missing / corrupt / stale | Fall back to char÷4 | None |
| State file missing / corrupt | Treat as empty + log | None |
| Config file corrupt | Use defaults; stderr warning once per session | Only with `--debug` |
| cacheDir not writable | Read-only mode: no state saved | None |
| Disk full | Swallow EIO | None |
| Uncaught exception | Exit 0, log stack | None |

`errors.log` is rotated at 1MB (one backup: `errors.log.1`). Log lines are `ISO8601 | pid | hook | short_message | stack_first_line` — never transcript contents, never user messages.

Observability escape hatches:
1. `/compactor-status` slash command.
2. `CONTEXT_COMPACTOR_DEBUG=1` env var → stderr decision trace (visible with `claude --debug`).
3. `errors.log`.

## Concurrency

Three processes touch `cacheDir`: `user_prompt_submit`, `pre_compact`, `statusline`. Rules:

- **All writes atomic** via temp-file + rename.
- **State file:** single writer per session (UserPromptSubmit and PreCompact never fire simultaneously by construction).
- **Statusline cache:** single writer (statusline), single reader (UserPromptSubmit).
- **TTL sweep:** `unlink` failures swallowed.

No explicit locks are required under these constraints.

## Versioning & schema

- `plugin.json` starts at `0.1.0`.
- State file and config file carry `schema_version: 1`. Unknown versions are treated as empty; no migration code in v1.

## Security & privacy

- No network calls, ever.
- No transcript contents leave the plugin boundary.
- `errors.log` carries only stack lines and hook names.
- State files carry only derived numbers (fractions, turn counts, task type).
- Total audit surface: ~3 hooks × ~100 LOC + libs × ~300 LOC ≈ 600 LOC. Readability is itself a security property.

## Testing strategy

Runner: Node's built-in `node --test` (no deps). Assertions: `node:assert/strict`. CI: GitHub Actions, Node 18 / 20 / 22 × macOS / Ubuntu / Windows.

### Unit tests (~20–30)
One file per lib module. Examples:

- **estimator:** prefers fresh statusline cache; falls back when stale/missing/corrupt; strips base64; never returns NaN.
- **classifier:** Edit-heavy → `code_edit`; Read-heavy → `exploration`; WebFetch + long user turns → `planning`; empty → `mixed`; ties → `mixed`; only counts last ~20 turns.
- **thresholds:** defaults match config; user overrides deep-merge; unknown task type → `mixed`; malformed user config → defaults + one warning.
- **transcript:** reads only post-last-compact messages; handles no markers; skips malformed lines; base64 stripped.
- **state:** load missing → empty; round-trip works; `clear` removes file; `sweepExpired` honors age; corrupt file → empty + log.

### Scenario tests (~6–10)
Each test replays a sequence of `{hook, stdin}` invocations against fixture transcripts and asserts state + stdout across turns. Covers Path A/B/C/D plus edge cases:

- Dismissal edge — user message literally contains `/compact` → treated as compaction intent, not dismissal.
- Reset inside suppression window — `/compact` during suppression clears state immediately.

### Integration tests (~5–8)
Spawn each hook as a real subprocess with stdin JSON, assert stdout JSON + state file + exit code. Covers every output tier and every error-budget path (malformed stdin, missing transcript, module exception).

### Fixture generation
`tests/fixtures/generate.js` produces deterministic JSONL transcripts covering: quiet session, code-edit at 40%, code-edit at 60%, planning with long user turns, session with PostCompact marker mid-stream, session with embedded base64 image, session with malformed JSONL lines.

### What is NOT tested
- Real Claude Code integration (we assert against the documented hook contract, not a live CC).
- Windows-specific file locking (we avoid locks by design; rename semantics are covered by Windows CI).
- The empirical claim that task-type decay curves differ (tested is classifier → threshold resolution, not the clinical accuracy of the thresholds themselves — that's a product-tuning question).

### Pre-release manual checklist
1. Install plugin locally via `/plugin marketplace add ./claude-marketplace`.
2. Confirm the statusline contract: in a running session, verify `statusline-cache.json` is written and contains a non-zero `used_percentage`. If missing, the estimator will silently fall back and tests against the primary path won't actually exercise it.
3. Verify the `systemMessage` rendering path: trigger a prompt-tier nudge (e.g. by lowering `prompt_at` temporarily to `0.01`). Confirm whether the yellow user-visible warning appears in the Claude Code UI. If it does NOT, document that `systemMessage` is not honored at UserPromptSubmit and rely on the embedded "inform the user" framing inside `additionalContext` as the sole user-visible channel.
4. Run a real session through all four paths; verify `/compactor-status` prints sane values.
5. `CONTEXT_COMPACTOR_DEBUG=1` trace matches expectations.
6. `errors.log` stays empty across a clean run.

## Open questions (for future iteration, not v1)

- Do task-type decay curves differ enough in practice to justify per-profile thresholds, or should defaults converge? Needs real usage data — deferred until we have users.
- Is a skill file (`SKILL.md`) valuable as a "how to compact well" coach, or does the inline advisory suffice? Dropped from v1; revisit based on feedback.
- Adaptive thresholds (learn from user compact-acceptance rates) — explicitly out of scope until we have at least a few months of real usage.

## What ships in v0.1.0

- Plugin repo with manifest, three hooks, statusline, five lib modules, one slash command, `defaults.json`, tests, CI, `README.md`, `LICENSE`.
- Marketplace repo with `.claude-plugin/marketplace.json` at its root. Per-plugin entry carries at minimum the required `name` and `source` fields, plus `description`, `version`, `author`, `repository`, `license`, `keywords`, `category`.
- Installation docs in `README.md` covering `/plugin marketplace add` and `/plugin install`.
- No telemetry, no network, no external dependencies.
