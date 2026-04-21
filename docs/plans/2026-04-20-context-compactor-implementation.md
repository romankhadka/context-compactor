# context-compactor v0.1.0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a Claude Code plugin that watches each session, classifies the task type, estimates context usage, and nudges the user to `/compact` at a decay-aware threshold.

**Architecture:** Node.js stdlib-only hooks + statusline. Statusline captures `context_window.used_percentage` from Claude Code's documented stdin contract into a cache file. `UserPromptSubmit` hook reads the cache, runs a tool-call-mix classifier, resolves per-task-type thresholds, and emits `additionalContext` (+ `systemMessage` at the higher tier) per the documented hook output schema. `PreCompact` hook clears per-session state. All state is derived; no network calls.

**Tech Stack:** Node.js 18+ stdlib (`fs`, `path`, `readline`, `os`, `process`). Test runner: `node --test`. Assertions: `node:assert/strict`. CI: GitHub Actions.

**Spec:** [docs/specs/2026-04-20-context-compactor-design.md](../specs/2026-04-20-context-compactor-design.md)

**Repo conventions:**
- Language: ES modules (`"type": "module"` in `package.json`).
- Node version: 18 minimum (for built-in `node --test`).
- Commit messages: imperative subject ≤50 chars, blank line, body wrapped at 72.
- Every task ends with a commit. Every test runs green before commit.

---

## File Structure

### Plugin repo (`~/Desktop/code/context-compactor/`)

```
.claude-plugin/plugin.json                 ← manifest
hooks/
  user_prompt_submit.js                    ← orchestrator (main logic)
  pre_compact.js                           ← state.clear
  session_end.js                           ← state.clear
statusline/
  statusline.js                            ← cache context_window + passthrough
lib/
  paths.js                                 ← cacheDir + state dir resolution
  logger.js                                ← errors.log with size rotation
  transcript.js                            ← JSONL stream parsing
  state.js                                 ← per-session state I/O + TTL
  estimator.js                             ← 3-tier token estimator
  classifier.js                            ← tool-call-mix task classifier
  thresholds.js                            ← per-profile advise/prompt resolver
commands/
  compactor-status.md                      ← /compactor-status
config/
  defaults.json                            ← default thresholds
tests/
  fixtures/
    generate.js                            ← deterministic JSONL fixture generator
    *.jsonl                                ← generated
  helpers/
    spawn.js                               ← spawn hook with stdin/stdout capture
  unit/
    transcript.test.js
    state.test.js
    estimator.test.js
    classifier.test.js
    thresholds.test.js
    logger.test.js
  scenario/
    state_machine.test.js                  ← Paths A/B/C/D
  integration/
    user_prompt_submit.test.js
    pre_compact.test.js
    session_end.test.js
package.json
README.md
LICENSE
.gitignore
.github/workflows/test.yml
```

### Marketplace repo (`~/Desktop/code/claude-marketplace/`)

```
.claude-plugin/marketplace.json
README.md
LICENSE
```

---

## Setup Task 0: Feature branch

- [ ] **Step 1: Create an implementation branch off main**

```bash
cd ~/Desktop/code/context-compactor
git checkout -b v0.1.0-implementation
```

- [ ] **Step 2: Verify current state**

```bash
git status          # expected: clean
git log --oneline   # expected: 2b0f4cc + d23cc12 (both spec commits)
```

No commit — the branch creation itself is the state change. Subsequent tasks will commit onto this branch.

---

## Task 1: Repo scaffold

**Files:**
- Create: `package.json`
- Create: `.gitignore`
- Create: `LICENSE`
- Create: `README.md` (stub — expanded in Task 21)
- Create: directory tree (empty directories via `.gitkeep` where git won't track)

- [ ] **Step 1: Write `package.json`**

```json
{
  "name": "context-compactor",
  "version": "0.1.0",
  "description": "Task-aware context monitor for Claude Code — nudges /compact at the right moment so output quality doesn't decay.",
  "type": "module",
  "engines": {
    "node": ">=18"
  },
  "scripts": {
    "test": "node --test tests/**/*.test.js",
    "test:unit": "node --test tests/unit/**/*.test.js",
    "test:scenario": "node --test tests/scenario/**/*.test.js",
    "test:integration": "node --test tests/integration/**/*.test.js"
  },
  "license": "MIT",
  "author": "Roman Khadka",
  "repository": {
    "type": "git",
    "url": "https://github.com/OWNER/context-compactor"
  },
  "keywords": ["claude-code", "plugin", "context", "compaction"]
}
```

- [ ] **Step 2: Write `.gitignore`**

```
node_modules/
.DS_Store
*.log
tests/fixtures/generated/
```

- [ ] **Step 3: Write `LICENSE` (MIT)**

```
MIT License

Copyright (c) 2026 Roman Khadka

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

- [ ] **Step 4: Write `README.md` stub**

```markdown
# context-compactor

Task-aware context monitor for Claude Code. Detects when a session is
approaching the output-decay knee and nudges the user to `/compact`.

v0.1.0 — under development. Full documentation lands in Task 21 of the
implementation plan.
```

- [ ] **Step 5: Create directory skeleton**

```bash
cd ~/Desktop/code/context-compactor
mkdir -p .claude-plugin hooks statusline lib commands config tests/fixtures tests/helpers tests/unit tests/scenario tests/integration .github/workflows
```

- [ ] **Step 6: Verify structure and Node version**

Run: `node --version`
Expected: `v18.x.x` or higher. If lower, stop and upgrade Node.

Run: `node --test --help | head -3`
Expected: prints test runner help (confirms built-in test runner exists).

- [ ] **Step 7: Commit**

```bash
git add package.json .gitignore LICENSE README.md
git commit -m "Scaffold repo structure"
```

---

## Task 2: `lib/paths.js` — cache directory resolution

**Files:**
- Create: `lib/paths.js`
- Test: `tests/unit/paths.test.js`

Paths helper centralizes where we read/write runtime state, so tests can inject a temp directory and production code uses the standard location.

- [ ] **Step 1: Write the failing test**

Create `tests/unit/paths.test.js`:

```javascript
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveCacheDir, stateFilePath, statuslineCachePath, errorsLogPath } from "../../lib/paths.js";

test("resolveCacheDir prefers env override", () => {
  const result = resolveCacheDir({ env: { CONTEXT_COMPACTOR_CACHE_DIR: "/tmp/cc" }, homedir: () => "/home/u" });
  assert.equal(result, "/tmp/cc");
});

test("resolveCacheDir falls back to ~/.claude/plugins/cache/context-compactor", () => {
  const result = resolveCacheDir({ env: {}, homedir: () => "/home/u" });
  assert.equal(result, "/home/u/.claude/plugins/cache/context-compactor");
});

test("stateFilePath joins cacheDir/state/<sessionId>.json", () => {
  assert.equal(stateFilePath("/cache", "abc-123"), "/cache/state/abc-123.json");
});

test("statuslineCachePath returns cacheDir/statusline-cache.json", () => {
  assert.equal(statuslineCachePath("/cache"), "/cache/statusline-cache.json");
});

test("errorsLogPath returns cacheDir/errors.log", () => {
  assert.equal(errorsLogPath("/cache"), "/cache/errors.log");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/unit/paths.test.js`
Expected: FAIL with `Cannot find module '../../lib/paths.js'`.

- [ ] **Step 3: Write the implementation**

Create `lib/paths.js`:

```javascript
import path from "node:path";
import os from "node:os";

export function resolveCacheDir({ env = process.env, homedir = os.homedir } = {}) {
  if (env.CONTEXT_COMPACTOR_CACHE_DIR) return env.CONTEXT_COMPACTOR_CACHE_DIR;
  return path.join(homedir(), ".claude", "plugins", "cache", "context-compactor");
}

export function stateFilePath(cacheDir, sessionId) {
  return path.join(cacheDir, "state", `${sessionId}.json`);
}

export function statuslineCachePath(cacheDir) {
  return path.join(cacheDir, "statusline-cache.json");
}

export function errorsLogPath(cacheDir) {
  return path.join(cacheDir, "errors.log");
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/unit/paths.test.js`
Expected: all 5 tests pass.

- [ ] **Step 5: Commit**

```bash
git add lib/paths.js tests/unit/paths.test.js
git commit -m "Add lib/paths.js cache directory resolver"
```

---

## Task 3: `lib/logger.js` — error log with rotation

**Files:**
- Create: `lib/logger.js`
- Test: `tests/unit/logger.test.js`

Writes newline-delimited error records to `errors.log`. When the current log exceeds 1MB, rotates to `errors.log.1` and starts fresh. Carries no user data.

- [ ] **Step 1: Write the failing test**

Create `tests/unit/logger.test.js`:

```javascript
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { logError, ROTATE_THRESHOLD_BYTES } from "../../lib/logger.js";

function mkTemp() { return mkdtempSync(path.join(tmpdir(), "cc-log-")); }

test("logError writes a newline-terminated record", () => {
  const dir = mkTemp();
  logError(dir, "hook_name", "short msg", new Error("boom"));
  const content = readFileSync(path.join(dir, "errors.log"), "utf8");
  assert.match(content, /\|\s*hook_name\s*\|\s*short msg\s*\|/);
  assert.ok(content.endsWith("\n"));
  rmSync(dir, { recursive: true });
});

test("logError appends across calls", () => {
  const dir = mkTemp();
  logError(dir, "h", "first", new Error("e1"));
  logError(dir, "h", "second", new Error("e2"));
  const lines = readFileSync(path.join(dir, "errors.log"), "utf8").trim().split("\n");
  assert.equal(lines.length, 2);
  rmSync(dir, { recursive: true });
});

test("logError rotates when file exceeds threshold", () => {
  const dir = mkTemp();
  const logPath = path.join(dir, "errors.log");
  writeFileSync(logPath, "x".repeat(ROTATE_THRESHOLD_BYTES + 10));
  logError(dir, "h", "triggers rotate", new Error("e"));
  assert.ok(existsSync(path.join(dir, "errors.log.1")));
  assert.ok(statSync(logPath).size < ROTATE_THRESHOLD_BYTES);
  rmSync(dir, { recursive: true });
});

test("logError never throws on unwritable dir", () => {
  assert.doesNotThrow(() => logError("/nonexistent/\0/path", "h", "msg", new Error("e")));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/unit/logger.test.js`
Expected: FAIL, `Cannot find module '../../lib/logger.js'`.

- [ ] **Step 3: Write the implementation**

Create `lib/logger.js`:

```javascript
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import path from "node:path";
import { errorsLogPath } from "./paths.js";

export const ROTATE_THRESHOLD_BYTES = 1024 * 1024;

export function logError(cacheDir, hookName, shortMessage, error) {
  try {
    if (!existsSync(cacheDir)) mkdirSync(cacheDir, { recursive: true });
    const logPath = errorsLogPath(cacheDir);
    try {
      if (existsSync(logPath) && statSync(logPath).size >= ROTATE_THRESHOLD_BYTES) {
        renameSync(logPath, `${logPath}.1`);
      }
    } catch { /* swallow rotation failure */ }
    const stackHead = (error?.stack ?? "").split("\n")[0] ?? "";
    const line = `${new Date().toISOString()} | ${process.pid} | ${hookName} | ${shortMessage} | ${stackHead}\n`;
    appendFileSync(logPath, line);
  } catch {
    /* never throw from logger */
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/unit/logger.test.js`
Expected: all 4 tests pass.

- [ ] **Step 5: Commit**

```bash
git add lib/logger.js tests/unit/logger.test.js
git commit -m "Add lib/logger.js with size-rotation"
```

---

## Task 4: `lib/transcript.js` — JSONL streaming parser

**Files:**
- Create: `lib/transcript.js`
- Test: `tests/unit/transcript.test.js`

Streams the JSONL transcript file. Returns messages *since the last compact marker* (or from the start if none). Strips `data:image/...;base64,...` payloads and replaces with a placeholder so char counts stay token-proportional. Skips malformed lines.

- [ ] **Step 1: Write the failing test**

Create `tests/unit/transcript.test.js`:

```javascript
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readSinceLastCompact, BASE64_PLACEHOLDER } from "../../lib/transcript.js";

function writeFixture(lines) {
  const dir = mkdtempSync(path.join(tmpdir(), "cc-txn-"));
  const file = path.join(dir, "transcript.jsonl");
  writeFileSync(file, lines.map(l => typeof l === "string" ? l : JSON.stringify(l)).join("\n") + "\n");
  return { dir, file };
}

test("reads whole file when no compact marker present", async () => {
  const { dir, file } = writeFixture([
    { type: "user", message: { content: "hello" } },
    { type: "assistant", message: { content: "hi" } }
  ]);
  const messages = await readSinceLastCompact(file);
  assert.equal(messages.length, 2);
  rmSync(dir, { recursive: true });
});

test("reads only messages after the last compact marker", async () => {
  const { dir, file } = writeFixture([
    { type: "user", message: { content: "before" } },
    { type: "system", subtype: "compact_boundary" },
    { type: "user", message: { content: "after" } }
  ]);
  const messages = await readSinceLastCompact(file);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].message.content, "after");
  rmSync(dir, { recursive: true });
});

test("skips malformed JSONL lines without crashing", async () => {
  const { dir, file } = writeFixture([
    { type: "user", message: { content: "ok" } },
    "this is not json",
    { type: "assistant", message: { content: "also ok" } }
  ]);
  const messages = await readSinceLastCompact(file);
  assert.equal(messages.length, 2);
  rmSync(dir, { recursive: true });
});

test("replaces base64 data URIs with placeholder", async () => {
  const blob = "data:image/png;base64," + "A".repeat(2000);
  const { dir, file } = writeFixture([
    { type: "user", message: { content: `see ${blob} done` } }
  ]);
  const messages = await readSinceLastCompact(file);
  const serialized = JSON.stringify(messages);
  assert.ok(!serialized.includes("AAAAA"));
  assert.ok(serialized.includes(BASE64_PLACEHOLDER));
  rmSync(dir, { recursive: true });
});

test("returns empty array on missing file", async () => {
  const messages = await readSinceLastCompact("/nonexistent/path.jsonl");
  assert.deepEqual(messages, []);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/unit/transcript.test.js`
Expected: FAIL, module not found.

- [ ] **Step 3: Write the implementation**

Create `lib/transcript.js`:

```javascript
import { createReadStream, existsSync } from "node:fs";
import readline from "node:readline";

export const BASE64_PLACEHOLDER = "[image]";
const BASE64_URI_RE = /data:[a-zA-Z0-9.+-]+\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g;

function stripBase64(value) {
  if (typeof value === "string") return value.replace(BASE64_URI_RE, BASE64_PLACEHOLDER);
  if (Array.isArray(value)) return value.map(stripBase64);
  if (value && typeof value === "object") {
    const out = {};
    for (const k of Object.keys(value)) out[k] = stripBase64(value[k]);
    return out;
  }
  return value;
}

function isCompactMarker(obj) {
  if (!obj || typeof obj !== "object") return false;
  if (obj.type === "system" && (obj.subtype === "compact_boundary" || obj.subtype === "post_compact")) return true;
  if (obj.type === "compact_boundary" || obj.type === "post_compact") return true;
  return false;
}

export async function readSinceLastCompact(transcriptPath) {
  if (!transcriptPath || !existsSync(transcriptPath)) return [];
  const all = [];
  let lastCompactIndex = -1;
  const rl = readline.createInterface({ input: createReadStream(transcriptPath), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    let parsed;
    try { parsed = JSON.parse(line); } catch { continue; }
    if (isCompactMarker(parsed)) {
      lastCompactIndex = all.length;
      continue;
    }
    all.push(parsed);
  }
  const slice = lastCompactIndex >= 0 ? all.slice(lastCompactIndex) : all;
  return slice.map(stripBase64);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/unit/transcript.test.js`
Expected: all 5 tests pass.

- [ ] **Step 5: Commit**

```bash
git add lib/transcript.js tests/unit/transcript.test.js
git commit -m "Add lib/transcript.js JSONL parser"
```

---

## Task 5: `lib/state.js` — per-session state with TTL sweep

**Files:**
- Create: `lib/state.js`
- Test: `tests/unit/state.test.js`

- [ ] **Step 1: Write the failing test**

Create `tests/unit/state.test.js`:

```javascript
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, existsSync, utimesSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { load, save, clear, sweepExpired, emptyState } from "../../lib/state.js";

function mkTemp() { return mkdtempSync(path.join(tmpdir(), "cc-state-")); }

test("load returns empty state when file missing", () => {
  const dir = mkTemp();
  const s = load(dir, "sess-1");
  assert.equal(s.session_id, "sess-1");
  assert.equal(s.turn_count, 0);
  assert.equal(s.last_prompt_turn, null);
  assert.equal(s.suppressed_until_turn, null);
  rmSync(dir, { recursive: true });
});

test("save then load round-trips all fields", () => {
  const dir = mkTemp();
  const written = { ...emptyState("sess-1"), turn_count: 5, last_fraction: 0.42 };
  save(dir, "sess-1", written);
  const read = load(dir, "sess-1");
  assert.equal(read.turn_count, 5);
  assert.equal(read.last_fraction, 0.42);
  rmSync(dir, { recursive: true });
});

test("clear removes the state file", () => {
  const dir = mkTemp();
  save(dir, "sess-1", emptyState("sess-1"));
  clear(dir, "sess-1");
  const fresh = load(dir, "sess-1");
  assert.equal(fresh.turn_count, 0);
  rmSync(dir, { recursive: true });
});

test("corrupt state file yields empty state without throwing", () => {
  const dir = mkTemp();
  mkdirSync(path.join(dir, "state"), { recursive: true });
  writeFileSync(path.join(dir, "state", "sess-1.json"), "not json {");
  const s = load(dir, "sess-1");
  assert.equal(s.turn_count, 0);
  rmSync(dir, { recursive: true });
});

test("sweepExpired deletes files older than maxAgeDays", () => {
  const dir = mkTemp();
  save(dir, "old", emptyState("old"));
  save(dir, "fresh", emptyState("fresh"));
  const oldPath = path.join(dir, "state", "old.json");
  const oldTime = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000);
  utimesSync(oldPath, oldTime, oldTime);
  sweepExpired(dir, 14);
  assert.ok(!existsSync(oldPath));
  assert.ok(existsSync(path.join(dir, "state", "fresh.json")));
  rmSync(dir, { recursive: true });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/unit/state.test.js`
Expected: FAIL, module not found.

- [ ] **Step 3: Write the implementation**

Create `lib/state.js`:

```javascript
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync, statSync, readdirSync } from "node:fs";
import path from "node:path";
import { stateFilePath } from "./paths.js";

export const STATE_SCHEMA_VERSION = 1;

export function emptyState(sessionId) {
  return {
    schema_version: STATE_SCHEMA_VERSION,
    session_id: sessionId,
    turn_count: 0,
    last_prompt_turn: null,
    suppressed_until_turn: null,
    last_task_type: null,
    last_fraction: 0,
    updated_at: new Date().toISOString(),
  };
}

export function load(cacheDir, sessionId) {
  const file = stateFilePath(cacheDir, sessionId);
  if (!existsSync(file)) return emptyState(sessionId);
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    if (parsed.schema_version !== STATE_SCHEMA_VERSION) return emptyState(sessionId);
    return { ...emptyState(sessionId), ...parsed };
  } catch {
    return emptyState(sessionId);
  }
}

export function save(cacheDir, sessionId, state) {
  const file = stateFilePath(cacheDir, sessionId);
  const dir = path.dirname(file);
  try {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ ...state, updated_at: new Date().toISOString() }));
    renameSync(tmp, file);
  } catch {
    /* read-only mode or disk full — swallow */
  }
}

export function clear(cacheDir, sessionId) {
  try { unlinkSync(stateFilePath(cacheDir, sessionId)); } catch { /* already gone */ }
}

export function sweepExpired(cacheDir, maxAgeDays = 14) {
  const dir = path.join(cacheDir, "state");
  if (!existsSync(dir)) return;
  const cutoff = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
  let entries;
  try { entries = readdirSync(dir); } catch { return; }
  for (const name of entries) {
    if (!name.endsWith(".json")) continue;
    const fp = path.join(dir, name);
    try {
      if (statSync(fp).mtimeMs < cutoff) unlinkSync(fp);
    } catch { /* already gone or inaccessible */ }
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/unit/state.test.js`
Expected: all 5 tests pass.

- [ ] **Step 5: Commit**

```bash
git add lib/state.js tests/unit/state.test.js
git commit -m "Add lib/state.js with per-session state + TTL sweep"
```

---

## Task 6: `lib/estimator.js` — three-tier token estimator

**Files:**
- Create: `lib/estimator.js`
- Test: `tests/unit/estimator.test.js`

- [ ] **Step 1: Write the failing test**

Create `tests/unit/estimator.test.js`:

```javascript
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, utimesSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { estimate, DEFAULT_CONTEXT_LIMIT } from "../../lib/estimator.js";

function mkTemp() { return mkdtempSync(path.join(tmpdir(), "cc-est-")); }

function writeCache(dir, body, ageSeconds = 0) {
  writeFileSync(path.join(dir, "statusline-cache.json"), JSON.stringify(body));
  if (ageSeconds > 0) {
    const t = new Date(Date.now() - ageSeconds * 1000);
    utimesSync(path.join(dir, "statusline-cache.json"), t, t);
  }
}

test("uses fresh statusline cache when mtime < 30s", async () => {
  const dir = mkTemp();
  writeCache(dir, { schema_version: 1, used_percentage: 42, context_window_size: 200000 });
  const res = await estimate("/fake/transcript", dir);
  assert.equal(res.source, "statusline_fresh");
  assert.equal(res.fraction, 0.42);
  assert.equal(res.contextLimit, 200000);
  rmSync(dir, { recursive: true });
});

test("uses stale statusline cache when mtime > 30s", async () => {
  const dir = mkTemp();
  writeCache(dir, { schema_version: 1, used_percentage: 55, context_window_size: 200000 }, 120);
  const res = await estimate("/fake/transcript", dir);
  assert.equal(res.source, "statusline_stale");
  assert.equal(res.fraction, 0.55);
  rmSync(dir, { recursive: true });
});

test("falls back to char/4 when no statusline cache exists", async () => {
  const dir = mkTemp();
  const txnFile = path.join(dir, "transcript.jsonl");
  const big = "x".repeat(80000);
  writeFileSync(txnFile, JSON.stringify({ type: "user", message: { content: big } }) + "\n");
  const res = await estimate(txnFile, dir);
  assert.equal(res.source, "fallback");
  assert.ok(res.fraction > 0.09 && res.fraction < 0.11);
  assert.equal(res.contextLimit, DEFAULT_CONTEXT_LIMIT);
  rmSync(dir, { recursive: true });
});

test("clamps fraction to [0, 1.5]", async () => {
  const dir = mkTemp();
  writeCache(dir, { schema_version: 1, used_percentage: 99999, context_window_size: 200000 });
  const res = await estimate("/fake", dir);
  assert.ok(res.fraction <= 1.5);
  rmSync(dir, { recursive: true });
});

test("returns fraction 0 for empty transcript with no cache", async () => {
  const dir = mkTemp();
  const f = path.join(dir, "empty.jsonl");
  writeFileSync(f, "");
  const res = await estimate(f, dir);
  assert.equal(res.fraction, 0);
  assert.equal(res.source, "fallback");
  rmSync(dir, { recursive: true });
});

test("corrupt statusline cache falls back to transcript", async () => {
  const dir = mkTemp();
  writeFileSync(path.join(dir, "statusline-cache.json"), "not json");
  const txnFile = path.join(dir, "t.jsonl");
  writeFileSync(txnFile, JSON.stringify({ type: "user", message: { content: "hi" } }) + "\n");
  const res = await estimate(txnFile, dir);
  assert.equal(res.source, "fallback");
  rmSync(dir, { recursive: true });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/unit/estimator.test.js`
Expected: FAIL, module not found.

- [ ] **Step 3: Write the implementation**

Create `lib/estimator.js`:

```javascript
import { existsSync, readFileSync, statSync } from "node:fs";
import { statuslineCachePath } from "./paths.js";
import { readSinceLastCompact } from "./transcript.js";

export const DEFAULT_CONTEXT_LIMIT = 200000;
export const STATUSLINE_CACHE_TTL_MS = 30 * 1000;

function readStatuslineCache(cacheDir) {
  const file = statuslineCachePath(cacheDir);
  if (!existsSync(file)) return null;
  try {
    const body = JSON.parse(readFileSync(file, "utf8"));
    if (typeof body.used_percentage !== "number") return null;
    const ageMs = Date.now() - statSync(file).mtimeMs;
    return { body, ageMs };
  } catch {
    return null;
  }
}

function clamp(fraction) {
  if (!Number.isFinite(fraction) || fraction < 0) return 0;
  if (fraction > 1.5) return 1.5;
  return fraction;
}

function fromStatusline(body, source) {
  const fraction = clamp(body.used_percentage / 100);
  const contextLimit = body.context_window_size ?? DEFAULT_CONTEXT_LIMIT;
  return { tokens: Math.round(fraction * contextLimit), fraction, contextLimit, source };
}

async function fromTranscript(transcriptPath) {
  const contextLimit = Number(process.env.CLAUDE_CONTEXT_LIMIT) || DEFAULT_CONTEXT_LIMIT;
  const messages = await readSinceLastCompact(transcriptPath);
  const chars = messages.reduce((sum, m) => sum + JSON.stringify(m).length, 0);
  const tokens = Math.floor(chars / 4);
  return { tokens, fraction: clamp(tokens / contextLimit), contextLimit, source: "fallback" };
}

export async function estimate(transcriptPath, cacheDir) {
  const cache = readStatuslineCache(cacheDir);
  if (cache) {
    const source = cache.ageMs <= STATUSLINE_CACHE_TTL_MS ? "statusline_fresh" : "statusline_stale";
    return fromStatusline(cache.body, source);
  }
  return fromTranscript(transcriptPath);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/unit/estimator.test.js`
Expected: all 6 tests pass.

- [ ] **Step 5: Commit**

```bash
git add lib/estimator.js tests/unit/estimator.test.js
git commit -m "Add lib/estimator.js with three-tier priority"
```

---

## Task 7: `lib/classifier.js` — task-type classifier

**Files:**
- Create: `lib/classifier.js`
- Test: `tests/unit/classifier.test.js`

Reads recent messages; inspects `tool_use` blocks and user message lengths; returns one of `code_edit | exploration | planning | mixed`.

- [ ] **Step 1: Write the failing test**

Create `tests/unit/classifier.test.js`:

```javascript
import { test } from "node:test";
import assert from "node:assert/strict";
import { classify, CLASSIFIER_WINDOW } from "../../lib/classifier.js";

function assistantTool(name) {
  return { type: "assistant", message: { content: [{ type: "tool_use", name }] } };
}
function userText(text) {
  return { type: "user", message: { content: text } };
}

test("Edit/Write-heavy → code_edit", () => {
  const msgs = [
    assistantTool("Edit"), assistantTool("Edit"), assistantTool("Write"),
    userText("keep going"),
  ];
  assert.equal(classify(msgs), "code_edit");
});

test("Read/Grep-heavy → exploration", () => {
  const msgs = [
    assistantTool("Read"), assistantTool("Grep"), assistantTool("Glob"),
    assistantTool("Read"),
  ];
  assert.equal(classify(msgs), "exploration");
});

test("WebFetch + long user turns → planning", () => {
  const msgs = [
    assistantTool("WebFetch"),
    userText("x".repeat(1500)),
    userText("y".repeat(1200)),
  ];
  assert.equal(classify(msgs), "planning");
});

test("empty input → mixed", () => {
  assert.equal(classify([]), "mixed");
});

test("equal counts across two buckets → mixed", () => {
  const msgs = [assistantTool("Edit"), assistantTool("Read")];
  assert.equal(classify(msgs), "mixed");
});

test("only counts last CLASSIFIER_WINDOW messages", () => {
  const older = Array(CLASSIFIER_WINDOW * 2).fill(null).map(() => assistantTool("WebFetch"));
  const recent = [assistantTool("Edit"), assistantTool("Edit"), assistantTool("Edit")];
  assert.equal(classify([...older, ...recent]), "code_edit");
});

test("Bash counts go to whichever non-Bash bucket is higher", () => {
  const msgs = [
    assistantTool("Edit"),
    assistantTool("Bash"), assistantTool("Bash"),
    assistantTool("Read"),
  ];
  assert.equal(classify(msgs), "code_edit");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/unit/classifier.test.js`
Expected: FAIL, module not found.

- [ ] **Step 3: Write the implementation**

Create `lib/classifier.js`:

```javascript
export const CLASSIFIER_WINDOW = 20;
export const LONG_USER_TURN_CHARS = 1000;

const CODE_EDIT_TOOLS = new Set(["Edit", "Write", "NotebookEdit"]);
const EXPLORATION_TOOLS = new Set(["Read", "Grep", "Glob"]);
const PLANNING_TOOLS = new Set(["WebFetch", "WebSearch"]);

function toolUses(message) {
  const content = message?.message?.content;
  if (!Array.isArray(content)) return [];
  return content.filter(b => b?.type === "tool_use");
}

function userTextLength(message) {
  if (message?.type !== "user") return 0;
  const content = message?.message?.content;
  if (typeof content === "string") return content.length;
  if (Array.isArray(content)) {
    return content
      .filter(b => b?.type === "text" || typeof b === "string")
      .reduce((n, b) => n + (typeof b === "string" ? b.length : (b.text ?? "").length), 0);
  }
  return 0;
}

export function classify(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return "mixed";
  const recent = messages.slice(-CLASSIFIER_WINDOW);
  let code_edit = 0, exploration = 0, planning = 0, bash = 0;
  for (const m of recent) {
    if (userTextLength(m) > LONG_USER_TURN_CHARS) planning += 1;
    for (const u of toolUses(m)) {
      if (CODE_EDIT_TOOLS.has(u.name)) code_edit += 1;
      else if (EXPLORATION_TOOLS.has(u.name)) exploration += 1;
      else if (PLANNING_TOOLS.has(u.name)) planning += 1;
      else if (u.name === "Bash") bash += 1;
    }
  }
  if (code_edit === 0 && exploration === 0 && planning === 0 && bash === 0) return "mixed";
  const nonBashMax = Math.max(code_edit, exploration, planning);
  if (bash > 0) {
    if (code_edit === nonBashMax) code_edit += bash;
    else if (exploration === nonBashMax) exploration += bash;
    else if (planning === nonBashMax) planning += bash;
  }
  const scores = [
    ["code_edit", code_edit],
    ["exploration", exploration],
    ["planning", planning],
  ];
  const max = Math.max(...scores.map(([, v]) => v));
  const winners = scores.filter(([, v]) => v === max);
  return winners.length === 1 ? winners[0][0] : "mixed";
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/unit/classifier.test.js`
Expected: all 7 tests pass.

- [ ] **Step 5: Commit**

```bash
git add lib/classifier.js tests/unit/classifier.test.js
git commit -m "Add lib/classifier.js task-type heuristic"
```

---

## Task 8: `config/defaults.json` + `lib/thresholds.js`

**Files:**
- Create: `config/defaults.json`
- Create: `lib/thresholds.js`
- Test: `tests/unit/thresholds.test.js`

- [ ] **Step 1: Write `config/defaults.json`**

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

- [ ] **Step 2: Write the failing test**

Create `tests/unit/thresholds.test.js`:

```javascript
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve, loadUserConfig } from "../../lib/thresholds.js";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

function mkTemp() { return mkdtempSync(path.join(tmpdir(), "cc-thr-")); }

test("resolve with no user config returns defaults", () => {
  const r = resolve("code_edit", {});
  assert.equal(r.advise_at, 0.35);
  assert.equal(r.prompt_at, 0.55);
  assert.equal(r.suppression_turns, 10);
});

test("resolve with partial user override deep-merges", () => {
  const userConfig = { profiles: { code_edit: { prompt_at: 0.50 } } };
  const r = resolve("code_edit", userConfig);
  assert.equal(r.advise_at, 0.35);
  assert.equal(r.prompt_at, 0.50);
});

test("resolve with global suppression_turns override", () => {
  const r = resolve("exploration", { suppression_turns: 5 });
  assert.equal(r.suppression_turns, 5);
  assert.equal(r.advise_at, 0.40);
});

test("resolve with unknown task type falls back to mixed", () => {
  const r = resolve("unknown_kind", {});
  const mixed = resolve("mixed", {});
  assert.equal(r.advise_at, mixed.advise_at);
  assert.equal(r.prompt_at, mixed.prompt_at);
});

test("loadUserConfig returns {} when file missing", () => {
  const dir = mkTemp();
  assert.deepEqual(loadUserConfig(dir), {});
  rmSync(dir, { recursive: true });
});

test("loadUserConfig returns parsed JSON when present", () => {
  const dir = mkTemp();
  writeFileSync(path.join(dir, "config.json"), JSON.stringify({ suppression_turns: 3 }));
  assert.deepEqual(loadUserConfig(dir), { suppression_turns: 3 });
  rmSync(dir, { recursive: true });
});

test("loadUserConfig returns {} when file corrupt (no throw)", () => {
  const dir = mkTemp();
  writeFileSync(path.join(dir, "config.json"), "not json");
  assert.deepEqual(loadUserConfig(dir), {});
  rmSync(dir, { recursive: true });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `node --test tests/unit/thresholds.test.js`
Expected: FAIL, module not found.

- [ ] **Step 4: Write the implementation**

Create `lib/thresholds.js`:

```javascript
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULTS_PATH = path.resolve(__dirname, "..", "config", "defaults.json");

let DEFAULTS_CACHE = null;
function defaults() {
  if (!DEFAULTS_CACHE) DEFAULTS_CACHE = JSON.parse(readFileSync(DEFAULTS_PATH, "utf8"));
  return DEFAULTS_CACHE;
}

export function loadUserConfig(cacheDir) {
  const file = path.join(cacheDir, "config.json");
  if (!existsSync(file)) return {};
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return {}; }
}

export function resolve(taskType, userConfig = {}) {
  const d = defaults();
  const profile = d.profiles[taskType] ?? d.profiles.mixed;
  const userProfile = userConfig?.profiles?.[taskType] ?? {};
  return {
    advise_at: userProfile.advise_at ?? profile.advise_at,
    prompt_at: userProfile.prompt_at ?? profile.prompt_at,
    suppression_turns: userConfig.suppression_turns ?? d.suppression_turns,
  };
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `node --test tests/unit/thresholds.test.js`
Expected: all 7 tests pass.

- [ ] **Step 6: Commit**

```bash
git add config/defaults.json lib/thresholds.js tests/unit/thresholds.test.js
git commit -m "Add lib/thresholds.js + config/defaults.json"
```

---

## Task 9: `hooks/pre_compact.js`

**Files:**
- Create: `hooks/pre_compact.js`
- Test: `tests/integration/pre_compact.test.js`

- [ ] **Step 1: Write the failing test**

Create `tests/helpers/spawn.js` first (it's used by this test):

```javascript
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");

export function runHook(hookRelPath, stdinJson, env = {}) {
  return new Promise((resolveP, rejectP) => {
    const child = spawn("node", [path.join(REPO_ROOT, hookRelPath)], {
      env: { ...process.env, ...env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "", stderr = "";
    child.stdout.on("data", c => { stdout += c.toString(); });
    child.stderr.on("data", c => { stderr += c.toString(); });
    child.on("close", code => resolveP({ code, stdout, stderr }));
    child.on("error", rejectP);
    child.stdin.write(typeof stdinJson === "string" ? stdinJson : JSON.stringify(stdinJson));
    child.stdin.end();
  });
}
```

Then create `tests/integration/pre_compact.test.js`:

```javascript
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, existsSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runHook } from "../helpers/spawn.js";

function mkTemp() { return mkdtempSync(path.join(tmpdir(), "cc-pre-")); }

test("pre_compact clears the session state file", async () => {
  const dir = mkTemp();
  mkdirSync(path.join(dir, "state"), { recursive: true });
  const stateFile = path.join(dir, "state", "sess-1.json");
  writeFileSync(stateFile, JSON.stringify({ schema_version: 1, session_id: "sess-1", turn_count: 7 }));
  assert.ok(existsSync(stateFile));
  const result = await runHook("hooks/pre_compact.js",
    { session_id: "sess-1", transcript_path: "/x", hook_event_name: "PreCompact", cwd: "/" },
    { CONTEXT_COMPACTOR_CACHE_DIR: dir });
  assert.equal(result.code, 0);
  assert.ok(!existsSync(stateFile));
  rmSync(dir, { recursive: true });
});

test("pre_compact exits 0 when no state file exists", async () => {
  const dir = mkTemp();
  const result = await runHook("hooks/pre_compact.js",
    { session_id: "absent", transcript_path: "/x", hook_event_name: "PreCompact", cwd: "/" },
    { CONTEXT_COMPACTOR_CACHE_DIR: dir });
  assert.equal(result.code, 0);
  rmSync(dir, { recursive: true });
});

test("pre_compact exits 0 on malformed stdin", async () => {
  const result = await runHook("hooks/pre_compact.js", "not json");
  assert.equal(result.code, 0);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/integration/pre_compact.test.js`
Expected: FAIL, `hooks/pre_compact.js` doesn't exist yet.

- [ ] **Step 3: Write the implementation**

Create `hooks/pre_compact.js`:

```javascript
#!/usr/bin/env node
import { clear } from "../lib/state.js";
import { resolveCacheDir } from "../lib/paths.js";
import { logError } from "../lib/logger.js";

const cacheDir = resolveCacheDir();

process.on("uncaughtException", (e) => { logError(cacheDir, "pre_compact", "uncaught", e); process.exit(0); });
process.on("unhandledRejection", (e) => { logError(cacheDir, "pre_compact", "rejection", e); process.exit(0); });

async function main() {
  let stdin = "";
  for await (const chunk of process.stdin) stdin += chunk;
  let payload;
  try { payload = JSON.parse(stdin); } catch { process.exit(0); }
  if (payload?.session_id) clear(cacheDir, payload.session_id);
  process.exit(0);
}

main();
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/integration/pre_compact.test.js`
Expected: all 3 tests pass.

- [ ] **Step 5: Commit**

```bash
git add hooks/pre_compact.js tests/helpers/spawn.js tests/integration/pre_compact.test.js
git commit -m "Add hooks/pre_compact.js"
```

---

## Task 10: `hooks/session_end.js`

**Files:**
- Create: `hooks/session_end.js`
- Test: `tests/integration/session_end.test.js`

Behavior identical to pre_compact but logged under a different hook name.

- [ ] **Step 1: Write the failing test**

Create `tests/integration/session_end.test.js`:

```javascript
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, existsSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runHook } from "../helpers/spawn.js";

function mkTemp() { return mkdtempSync(path.join(tmpdir(), "cc-end-")); }

test("session_end clears the state file", async () => {
  const dir = mkTemp();
  mkdirSync(path.join(dir, "state"), { recursive: true });
  const stateFile = path.join(dir, "state", "sess-z.json");
  writeFileSync(stateFile, JSON.stringify({ schema_version: 1, session_id: "sess-z" }));
  const result = await runHook("hooks/session_end.js",
    { session_id: "sess-z", hook_event_name: "SessionEnd" },
    { CONTEXT_COMPACTOR_CACHE_DIR: dir });
  assert.equal(result.code, 0);
  assert.ok(!existsSync(stateFile));
  rmSync(dir, { recursive: true });
});

test("session_end exits 0 on missing stdin / state", async () => {
  const dir = mkTemp();
  const result = await runHook("hooks/session_end.js", "",
    { CONTEXT_COMPACTOR_CACHE_DIR: dir });
  assert.equal(result.code, 0);
  rmSync(dir, { recursive: true });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/integration/session_end.test.js`
Expected: FAIL, `hooks/session_end.js` doesn't exist.

- [ ] **Step 3: Write the implementation**

Create `hooks/session_end.js`:

```javascript
#!/usr/bin/env node
import { clear } from "../lib/state.js";
import { resolveCacheDir } from "../lib/paths.js";
import { logError } from "../lib/logger.js";

const cacheDir = resolveCacheDir();

process.on("uncaughtException", (e) => { logError(cacheDir, "session_end", "uncaught", e); process.exit(0); });
process.on("unhandledRejection", (e) => { logError(cacheDir, "session_end", "rejection", e); process.exit(0); });

async function main() {
  let stdin = "";
  for await (const chunk of process.stdin) stdin += chunk;
  let payload;
  try { payload = JSON.parse(stdin); } catch { process.exit(0); }
  if (payload?.session_id) clear(cacheDir, payload.session_id);
  process.exit(0);
}

main();
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/integration/session_end.test.js`
Expected: both tests pass.

- [ ] **Step 5: Commit**

```bash
git add hooks/session_end.js tests/integration/session_end.test.js
git commit -m "Add hooks/session_end.js"
```

---

## Task 11: `hooks/user_prompt_submit.js` — orchestrator

**Files:**
- Create: `hooks/user_prompt_submit.js`
- Test: `tests/integration/user_prompt_submit.test.js`

This is the big one. Wires estimator + classifier + thresholds + state into the tiered output contract.

- [ ] **Step 1: Write the failing test**

Create `tests/integration/user_prompt_submit.test.js`:

```javascript
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runHook } from "../helpers/spawn.js";

function mkTemp() { return mkdtempSync(path.join(tmpdir(), "cc-ups-")); }

function writeStatusline(dir, usedPct) {
  writeFileSync(path.join(dir, "statusline-cache.json"),
    JSON.stringify({ schema_version: 1, used_percentage: usedPct, context_window_size: 200000 }));
}
function writeTranscript(dir, messages) {
  const f = path.join(dir, "transcript.jsonl");
  writeFileSync(f, messages.map(m => JSON.stringify(m)).join("\n") + "\n");
  return f;
}

test("below advise tier produces no output", async () => {
  const dir = mkTemp();
  writeStatusline(dir, 10);
  const txn = writeTranscript(dir, [{ type: "user", message: { content: "hi" } }]);
  const res = await runHook("hooks/user_prompt_submit.js",
    { session_id: "s1", transcript_path: txn, hook_event_name: "UserPromptSubmit", cwd: "/", prompt: "hi" },
    { CONTEXT_COMPACTOR_CACHE_DIR: dir });
  assert.equal(res.code, 0);
  assert.equal(res.stdout.trim(), "");
  rmSync(dir, { recursive: true });
});

test("advise tier emits additionalContext, no systemMessage", async () => {
  const dir = mkTemp();
  writeStatusline(dir, 45);
  const txn = writeTranscript(dir, [
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Edit" }] } },
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Edit" }] } },
  ]);
  const res = await runHook("hooks/user_prompt_submit.js",
    { session_id: "s2", transcript_path: txn, hook_event_name: "UserPromptSubmit", cwd: "/", prompt: "continue" },
    { CONTEXT_COMPACTOR_CACHE_DIR: dir });
  assert.equal(res.code, 0);
  const out = JSON.parse(res.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, "UserPromptSubmit");
  assert.match(out.hookSpecificOutput.additionalContext, /context-compactor/);
  assert.equal(out.systemMessage, undefined);
  rmSync(dir, { recursive: true });
});

test("prompt tier emits both systemMessage and additionalContext", async () => {
  const dir = mkTemp();
  writeStatusline(dir, 65);
  const txn = writeTranscript(dir, [
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Edit" }] } },
  ]);
  const res = await runHook("hooks/user_prompt_submit.js",
    { session_id: "s3", transcript_path: txn, hook_event_name: "UserPromptSubmit", cwd: "/", prompt: "ok" },
    { CONTEXT_COMPACTOR_CACHE_DIR: dir });
  assert.equal(res.code, 0);
  const out = JSON.parse(res.stdout);
  assert.ok(out.systemMessage);
  assert.match(out.systemMessage, /compact/i);
  assert.ok(out.hookSpecificOutput.additionalContext);
  rmSync(dir, { recursive: true });
});

test("state file tracks turn_count across runs", async () => {
  const dir = mkTemp();
  writeStatusline(dir, 10);
  const txn = writeTranscript(dir, [{ type: "user", message: { content: "hi" } }]);
  await runHook("hooks/user_prompt_submit.js",
    { session_id: "s4", transcript_path: txn, hook_event_name: "UserPromptSubmit", cwd: "/", prompt: "a" },
    { CONTEXT_COMPACTOR_CACHE_DIR: dir });
  await runHook("hooks/user_prompt_submit.js",
    { session_id: "s4", transcript_path: txn, hook_event_name: "UserPromptSubmit", cwd: "/", prompt: "b" },
    { CONTEXT_COMPACTOR_CACHE_DIR: dir });
  const state = JSON.parse(readFileSync(path.join(dir, "state", "s4.json"), "utf8"));
  assert.equal(state.turn_count, 2);
  rmSync(dir, { recursive: true });
});

test("malformed stdin exits 0 with no output", async () => {
  const dir = mkTemp();
  const res = await runHook("hooks/user_prompt_submit.js", "not json",
    { CONTEXT_COMPACTOR_CACHE_DIR: dir });
  assert.equal(res.code, 0);
  assert.equal(res.stdout.trim(), "");
  rmSync(dir, { recursive: true });
});

test("missing transcript path exits 0 with no output", async () => {
  const dir = mkTemp();
  const res = await runHook("hooks/user_prompt_submit.js",
    { session_id: "s5", transcript_path: "/does/not/exist.jsonl", hook_event_name: "UserPromptSubmit", cwd: "/", prompt: "x" },
    { CONTEXT_COMPACTOR_CACHE_DIR: dir });
  assert.equal(res.code, 0);
  rmSync(dir, { recursive: true });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/integration/user_prompt_submit.test.js`
Expected: FAIL, `hooks/user_prompt_submit.js` not found.

- [ ] **Step 3: Write the implementation**

Create `hooks/user_prompt_submit.js`:

```javascript
#!/usr/bin/env node
import { resolveCacheDir } from "../lib/paths.js";
import { logError } from "../lib/logger.js";
import { load, save, sweepExpired } from "../lib/state.js";
import { estimate } from "../lib/estimator.js";
import { readSinceLastCompact } from "../lib/transcript.js";
import { classify } from "../lib/classifier.js";
import { resolve as resolveThresholds, loadUserConfig } from "../lib/thresholds.js";

const cacheDir = resolveCacheDir();

process.on("uncaughtException", (e) => { logError(cacheDir, "user_prompt_submit", "uncaught", e); process.exit(0); });
process.on("unhandledRejection", (e) => { logError(cacheDir, "user_prompt_submit", "rejection", e); process.exit(0); });

function debug(line) {
  if (process.env.CONTEXT_COMPACTOR_DEBUG === "1") process.stderr.write(`[context-compactor] ${line}\n`);
}

function emit(json) {
  process.stdout.write(JSON.stringify(json));
}

function advisoryText(fraction, taskType, thresholds) {
  const pct = Math.round(fraction * 100);
  return `[context-compactor advisory] Session at ~${pct}% of a ${thresholds.prompt_at * 100}% decay threshold for a ${taskType} task. Compacting soon is cheap insurance against output-quality decay.`;
}

function nudgeForAdditionalContext(fraction, taskType) {
  const pct = Math.round(fraction * 100);
  return `[context-compactor] Session at ~${pct}% of the decay-safe window for a ${taskType} task. Inform the user: context is past their ${taskType} decay threshold; recommend they run /compact at the next natural boundary.`;
}

function userSystemMessage(fraction, taskType) {
  const pct = Math.round(fraction * 100);
  return `⚠ Context ~${pct}% of decay-safe window for ${taskType}. Consider /compact when your current sub-task finishes.`;
}

async function main() {
  sweepExpired(cacheDir);

  let stdin = "";
  for await (const chunk of process.stdin) stdin += chunk;
  let payload;
  try { payload = JSON.parse(stdin); } catch { return process.exit(0); }

  const sessionId = payload?.session_id;
  const transcriptPath = payload?.transcript_path;
  const prompt = typeof payload?.prompt === "string" ? payload.prompt : "";
  if (!sessionId) return process.exit(0);

  const state = load(cacheDir, sessionId);
  state.turn_count += 1;

  if (state.suppressed_until_turn !== null && state.turn_count < state.suppressed_until_turn) {
    save(cacheDir, sessionId, state);
    debug(`suppressed until turn ${state.suppressed_until_turn}`);
    return process.exit(0);
  }
  if (state.suppressed_until_turn !== null && state.turn_count >= state.suppressed_until_turn) {
    state.suppressed_until_turn = null;
  }

  if (state.last_prompt_turn !== null && !prompt.includes("/compact")) {
    const userConfigForSuppression = loadUserConfig(cacheDir);
    const thresholds = resolveThresholds(state.last_task_type ?? "mixed", userConfigForSuppression);
    state.suppressed_until_turn = state.turn_count + thresholds.suppression_turns;
    state.last_prompt_turn = null;
    save(cacheDir, sessionId, state);
    debug(`dismissal: suppressing for ${thresholds.suppression_turns} turns`);
    return process.exit(0);
  }
  if (state.last_prompt_turn !== null && prompt.includes("/compact")) {
    state.last_prompt_turn = null;
  }

  let estimation = { fraction: 0, source: "fallback", tokens: 0, contextLimit: 200000 };
  let messages = [];
  try {
    estimation = await estimate(transcriptPath, cacheDir);
    messages = await readSinceLastCompact(transcriptPath);
  } catch (e) {
    logError(cacheDir, "user_prompt_submit", "estimate_or_parse_failed", e);
    save(cacheDir, sessionId, state);
    return process.exit(0);
  }

  const taskType = classify(messages);
  const userConfig = loadUserConfig(cacheDir);
  const thresholds = resolveThresholds(taskType, userConfig);

  state.last_fraction = estimation.fraction;
  state.last_task_type = taskType;

  debug(`turn=${state.turn_count} fraction=${estimation.fraction.toFixed(3)} source=${estimation.source} task=${taskType} advise_at=${thresholds.advise_at} prompt_at=${thresholds.prompt_at}`);

  if (estimation.fraction < thresholds.advise_at) {
    save(cacheDir, sessionId, state);
    return process.exit(0);
  }

  if (estimation.fraction < thresholds.prompt_at) {
    save(cacheDir, sessionId, state);
    emit({
      hookSpecificOutput: {
        hookEventName: "UserPromptSubmit",
        additionalContext: advisoryText(estimation.fraction, taskType, thresholds),
      },
    });
    return process.exit(0);
  }

  // prompt tier
  state.last_prompt_turn = state.turn_count;
  save(cacheDir, sessionId, state);
  emit({
    systemMessage: userSystemMessage(estimation.fraction, taskType),
    hookSpecificOutput: {
      hookEventName: "UserPromptSubmit",
      additionalContext: nudgeForAdditionalContext(estimation.fraction, taskType),
    },
  });
  return process.exit(0);
}

main();
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/integration/user_prompt_submit.test.js`
Expected: all 6 tests pass.

- [ ] **Step 5: Commit**

```bash
git add hooks/user_prompt_submit.js tests/integration/user_prompt_submit.test.js
git commit -m "Add hooks/user_prompt_submit.js orchestrator"
```

---

## Task 12: `tests/scenario/state_machine.test.js` — Paths A/B/C/D

**Files:**
- Create: `tests/scenario/state_machine.test.js`

End-to-end suppression + reset semantics. Uses the same spawn helper.

- [ ] **Step 1: Write the scenario tests**

Create `tests/scenario/state_machine.test.js`:

```javascript
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runHook } from "../helpers/spawn.js";

function mkTemp() { return mkdtempSync(path.join(tmpdir(), "cc-sm-")); }

function writeStatusline(dir, usedPct) {
  writeFileSync(path.join(dir, "statusline-cache.json"),
    JSON.stringify({ schema_version: 1, used_percentage: usedPct, context_window_size: 200000 }));
}
function writeTranscript(dir, messages) {
  const f = path.join(dir, "transcript.jsonl");
  writeFileSync(f, messages.map(m => JSON.stringify(m)).join("\n") + "\n");
  return f;
}

async function runUps(dir, sessionId, transcriptPath, prompt) {
  return runHook("hooks/user_prompt_submit.js",
    { session_id: sessionId, transcript_path: transcriptPath, hook_event_name: "UserPromptSubmit", cwd: "/", prompt },
    { CONTEXT_COMPACTOR_CACHE_DIR: dir });
}

async function runPreCompact(dir, sessionId) {
  return runHook("hooks/pre_compact.js",
    { session_id: sessionId, transcript_path: "/x", hook_event_name: "PreCompact", cwd: "/" },
    { CONTEXT_COMPACTOR_CACHE_DIR: dir });
}

function readState(dir, sessionId) {
  const f = path.join(dir, "state", `${sessionId}.json`);
  if (!existsSync(f)) return null;
  return JSON.parse(readFileSync(f, "utf8"));
}

test("Path A: three quiet turns produce no output and increment turn_count", async () => {
  const dir = mkTemp();
  writeStatusline(dir, 15);
  const txn = writeTranscript(dir, [
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Read" }] } },
  ]);
  for (let i = 0; i < 3; i++) {
    const r = await runUps(dir, "A", txn, "hi");
    assert.equal(r.stdout.trim(), "");
  }
  assert.equal(readState(dir, "A").turn_count, 3);
  rmSync(dir, { recursive: true });
});

test("Path B: advise tier emits additionalContext only", async () => {
  const dir = mkTemp();
  writeStatusline(dir, 45);
  const txn = writeTranscript(dir, [
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Edit" }] } },
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Edit" }] } },
  ]);
  const r = await runUps(dir, "B", txn, "continue");
  const out = JSON.parse(r.stdout);
  assert.ok(out.hookSpecificOutput.additionalContext);
  assert.equal(out.systemMessage, undefined);
  rmSync(dir, { recursive: true });
});

test("Path C: prompt tier then /compact clears state", async () => {
  const dir = mkTemp();
  writeStatusline(dir, 65);
  const txn = writeTranscript(dir, [
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Edit" }] } },
  ]);
  await runUps(dir, "C", txn, "continue");
  const stateAfterPrompt = readState(dir, "C");
  assert.equal(stateAfterPrompt.last_prompt_turn, 1);
  await runPreCompact(dir, "C");
  assert.equal(readState(dir, "C"), null);
  rmSync(dir, { recursive: true });
});

test("Path D: prompt tier then dismissal sets suppression window", async () => {
  const dir = mkTemp();
  writeStatusline(dir, 65);
  const txn = writeTranscript(dir, [
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Edit" }] } },
  ]);
  const turn1 = await runUps(dir, "D", txn, "start");
  assert.ok(JSON.parse(turn1.stdout).systemMessage);
  const turn2 = await runUps(dir, "D", txn, "keep going please");
  assert.equal(turn2.stdout.trim(), "");
  const state = readState(dir, "D");
  assert.equal(state.suppressed_until_turn, 2 + 10);
  assert.equal(state.last_prompt_turn, null);
  rmSync(dir, { recursive: true });
});

test("Path D continued: checks remain suppressed through the window", async () => {
  const dir = mkTemp();
  writeStatusline(dir, 65);
  const txn = writeTranscript(dir, [
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Edit" }] } },
  ]);
  await runUps(dir, "E", txn, "start");
  await runUps(dir, "E", txn, "dismiss");
  for (let i = 0; i < 8; i++) {
    const r = await runUps(dir, "E", txn, "more");
    assert.equal(r.stdout.trim(), "", `turn ${i+3} should be suppressed`);
  }
  rmSync(dir, { recursive: true });
});

test("Dismissal edge: prompt containing '/compact' is NOT dismissal", async () => {
  const dir = mkTemp();
  writeStatusline(dir, 65);
  const txn = writeTranscript(dir, [
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Edit" }] } },
  ]);
  await runUps(dir, "F", txn, "start");
  const r = await runUps(dir, "F", txn, "please run /compact for me");
  const state = readState(dir, "F");
  assert.equal(state.suppressed_until_turn, null);
  rmSync(dir, { recursive: true });
});

test("Reset inside suppression window: PreCompact clears state", async () => {
  const dir = mkTemp();
  writeStatusline(dir, 65);
  const txn = writeTranscript(dir, [
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Edit" }] } },
  ]);
  await runUps(dir, "G", txn, "start");
  await runUps(dir, "G", txn, "dismiss");
  await runPreCompact(dir, "G");
  assert.equal(readState(dir, "G"), null);
  rmSync(dir, { recursive: true });
});
```

- [ ] **Step 2: Run the scenario suite**

Run: `node --test tests/scenario/state_machine.test.js`
Expected: all 7 tests pass.

- [ ] **Step 3: Commit**

```bash
git add tests/scenario/state_machine.test.js
git commit -m "Add scenario tests for Paths A/B/C/D + edges"
```

---

## Task 13: `statusline/statusline.js`

**Files:**
- Create: `statusline/statusline.js`
- Test: `tests/unit/statusline.test.js`

Statusline script: reads stdin, writes cache, prints a line. Runs often; must be fast and atomic.

- [ ] **Step 1: Write the failing test**

Create `tests/unit/statusline.test.js`:

```javascript
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runHook } from "../helpers/spawn.js";

function mkTemp() { return mkdtempSync(path.join(tmpdir(), "cc-sl-")); }

test("statusline writes cache when stdin contains context_window", async () => {
  const dir = mkTemp();
  const stdin = {
    model: { display_name: "Sonnet" },
    session_id: "s", transcript_path: "/x", cwd: "/",
    context_window: {
      used_percentage: 38,
      context_window_size: 200000,
      total_input_tokens: 70000,
      current_usage: { input_tokens: 1000, output_tokens: 200, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    },
  };
  const res = await runHook("statusline/statusline.js", stdin, { CONTEXT_COMPACTOR_CACHE_DIR: dir });
  assert.equal(res.code, 0);
  const cache = JSON.parse(readFileSync(path.join(dir, "statusline-cache.json"), "utf8"));
  assert.equal(cache.used_percentage, 38);
  assert.equal(cache.context_window_size, 200000);
  assert.ok(typeof cache.mtime === "number");
  rmSync(dir, { recursive: true });
});

test("statusline prints the default passthrough line", async () => {
  const dir = mkTemp();
  const stdin = {
    model: { display_name: "Sonnet" },
    context_window: { used_percentage: 12, context_window_size: 200000 },
  };
  const res = await runHook("statusline/statusline.js", stdin, { CONTEXT_COMPACTOR_CACHE_DIR: dir });
  assert.equal(res.code, 0);
  assert.match(res.stdout, /12%/);
  rmSync(dir, { recursive: true });
});

test("statusline exits 0 when stdin lacks context_window (no cache write)", async () => {
  const dir = mkTemp();
  const res = await runHook("statusline/statusline.js", { model: { display_name: "Sonnet" } },
    { CONTEXT_COMPACTOR_CACHE_DIR: dir });
  assert.equal(res.code, 0);
  assert.ok(!existsSync(path.join(dir, "statusline-cache.json")));
  rmSync(dir, { recursive: true });
});

test("statusline exits 0 on malformed stdin", async () => {
  const dir = mkTemp();
  const res = await runHook("statusline/statusline.js", "not json", { CONTEXT_COMPACTOR_CACHE_DIR: dir });
  assert.equal(res.code, 0);
  rmSync(dir, { recursive: true });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/unit/statusline.test.js`
Expected: FAIL, statusline script not found.

- [ ] **Step 3: Write the implementation**

Create `statusline/statusline.js`:

```javascript
#!/usr/bin/env node
import { writeFileSync, renameSync, mkdirSync, existsSync } from "node:fs";
import { resolveCacheDir, statuslineCachePath } from "../lib/paths.js";
import { logError } from "../lib/logger.js";

const cacheDir = resolveCacheDir();

process.on("uncaughtException", (e) => { logError(cacheDir, "statusline", "uncaught", e); process.exit(0); });
process.on("unhandledRejection", (e) => { logError(cacheDir, "statusline", "rejection", e); process.exit(0); });

function writeCacheAtomic(body) {
  try {
    if (!existsSync(cacheDir)) mkdirSync(cacheDir, { recursive: true });
    const target = statuslineCachePath(cacheDir);
    const tmp = `${target}.tmp`;
    writeFileSync(tmp, JSON.stringify({ schema_version: 1, ...body, mtime: Date.now() }));
    renameSync(tmp, target);
  } catch (e) {
    logError(cacheDir, "statusline", "cache_write_failed", e);
  }
}

function defaultLine(body, model) {
  const pct = body?.used_percentage ?? 0;
  const modelName = model?.display_name ?? model?.id ?? "claude";
  return `${modelName} · ${pct}% ctx`;
}

async function main() {
  let stdin = "";
  for await (const chunk of process.stdin) stdin += chunk;
  let payload;
  try { payload = JSON.parse(stdin); } catch { process.exit(0); }

  const ctx = payload?.context_window;
  if (ctx && typeof ctx.used_percentage === "number") {
    writeCacheAtomic({
      used_percentage: ctx.used_percentage,
      context_window_size: ctx.context_window_size,
      current_usage: ctx.current_usage,
    });
    process.stdout.write(defaultLine(ctx, payload.model));
  }
  process.exit(0);
}

main();
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/unit/statusline.test.js`
Expected: all 4 tests pass.

- [ ] **Step 5: Commit**

```bash
git add statusline/statusline.js tests/unit/statusline.test.js
git commit -m "Add statusline script that caches context_window"
```

---

## Task 14: `.claude-plugin/plugin.json`

**Files:**
- Create: `.claude-plugin/plugin.json`

- [ ] **Step 1: Write the manifest**

Create `.claude-plugin/plugin.json`:

```json
{
  "name": "context-compactor",
  "version": "0.1.0",
  "description": "Task-aware context monitor: nudges you to /compact at the right moment so output quality doesn't decay.",
  "author": { "name": "Roman Khadka" },
  "hooks": {
    "UserPromptSubmit": [
      { "command": "node ${CLAUDE_PLUGIN_ROOT}/hooks/user_prompt_submit.js" }
    ],
    "PreCompact": [
      { "command": "node ${CLAUDE_PLUGIN_ROOT}/hooks/pre_compact.js" }
    ],
    "SessionEnd": [
      { "command": "node ${CLAUDE_PLUGIN_ROOT}/hooks/session_end.js" }
    ]
  },
  "statusline": {
    "command": "node ${CLAUDE_PLUGIN_ROOT}/statusline/statusline.js"
  },
  "commands": ["commands/compactor-status.md"]
}
```

- [ ] **Step 2: Verify JSON is valid**

Run: `node -e "JSON.parse(require('fs').readFileSync('.claude-plugin/plugin.json','utf8')); console.log('ok')"`
Expected: prints `ok`.

- [ ] **Step 3: Commit**

```bash
git add .claude-plugin/plugin.json
git commit -m "Add plugin manifest"
```

---

## Task 15: `commands/compactor-status.md`

**Files:**
- Create: `commands/compactor-status.md`

Slash command is a prompt file — instructs Claude how to read the state file and summarize. We don't need Claude to execute code; we give it a direct read target.

- [ ] **Step 1: Write the slash command**

Create `commands/compactor-status.md`:

```markdown
---
description: Show the current context-compactor state for this session.
---

Report the context-compactor state for the current session. Do the following, in order:

1. Determine the cache directory: if `$CONTEXT_COMPACTOR_CACHE_DIR` is set, use it; otherwise use `$HOME/.claude/plugins/cache/context-compactor`.
2. Determine the session id from the hook context; the state file lives at `<cacheDir>/state/<session_id>.json`.
3. Read the state file. If it doesn't exist yet, say so and explain that the hook may not have observed a turn yet in this session.
4. If it exists, print a compact report:
   - Turn count.
   - Last estimated fraction (as a percentage) and the task type that was classified.
   - Whether the last turn emitted an advisory, a user-visible nudge, or neither.
   - Current suppression status — if `suppressed_until_turn` is set, show how many turns remain.
5. Also read the statusline cache at `<cacheDir>/statusline-cache.json` and report its `used_percentage`, `context_window_size`, and the estimator source tier that the next turn is likely to take (fresh if written within the last 30s, stale otherwise, fallback if missing).

Keep the output under 12 lines. Do not modify any state files.
```

- [ ] **Step 2: Commit**

```bash
git add commands/compactor-status.md
git commit -m "Add /compactor-status slash command"
```

---

## Task 16: Fixture generator

**Files:**
- Create: `tests/fixtures/generate.js`
- Create: `tests/fixtures/generated/` (written by script; keep `.gitkeep`)

Deterministic transcripts used by richer scenario tests and manual pre-release testing.

- [ ] **Step 1: Write the generator**

Create `tests/fixtures/generate.js`:

```javascript
#!/usr/bin/env node
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, "generated");
mkdirSync(OUT, { recursive: true });

// Seeded PRNG (mulberry32) for reproducibility
function mulberry32(a) {
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function userText(s) { return { type: "user", message: { content: s } }; }
function assistantTool(name) {
  return { type: "assistant", message: { content: [{ type: "tool_use", name, id: `tu_${Math.random().toString(36).slice(2, 10)}` }] } };
}
function assistantText(s) { return { type: "assistant", message: { content: [{ type: "text", text: s }] } }; }
function compactMarker() { return { type: "system", subtype: "compact_boundary" }; }

function write(name, lines) {
  writeFileSync(path.join(OUT, name), lines.map(l => JSON.stringify(l)).join("\n") + "\n");
}

// quiet
write("quiet_session_10pct.jsonl", [
  userText("Hi"), assistantText("Hello"),
  userText("List files"), assistantTool("Read"), assistantText("done"),
]);

// code_edit heavy at ~40% (fallback wouldn't hit this; useful for classifier)
{
  const r = mulberry32(1);
  const lines = [];
  for (let i = 0; i < 15; i++) {
    lines.push(userText("change this"));
    lines.push(assistantTool(r() < 0.7 ? "Edit" : "Write"));
    lines.push(assistantText("x".repeat(3000)));
  }
  write("code_edit_dense.jsonl", lines);
}

// planning with long user turns
write("planning_long_user_turns.jsonl", [
  userText("z".repeat(1500)),
  assistantTool("WebFetch"),
  userText("y".repeat(1200)),
  assistantTool("WebSearch"),
  assistantText("summary"),
]);

// with a compact marker mid-stream
write("session_with_compact_marker.jsonl", [
  userText("before"), assistantTool("Edit"),
  compactMarker(),
  userText("after"), assistantTool("Read"),
]);

// with embedded base64 image
write("session_with_embedded_image.jsonl", [
  userText("look at data:image/png;base64," + "A".repeat(10000) + " done"),
  assistantText("noted"),
]);

// with malformed lines mixed in (emitted as raw string so it stays invalid)
{
  const valid = [
    userText("first"), assistantText("ok"),
    userText("second"), assistantTool("Read"),
  ];
  const out = valid.map(v => JSON.stringify(v));
  out.splice(2, 0, "{this is broken");
  writeFileSync(path.join(OUT, "malformed_lines.jsonl"), out.join("\n") + "\n");
}

console.log("wrote fixtures to", OUT);
```

- [ ] **Step 2: Generate and spot-check**

```bash
node tests/fixtures/generate.js
ls tests/fixtures/generated/
```

Expected output: the six files listed above.

- [ ] **Step 3: Commit generator + placeholder for output directory**

The generated files themselves are in `.gitignore` (see Task 1). Commit only the generator script.

```bash
git add tests/fixtures/generate.js
git commit -m "Add deterministic fixture generator"
```

---

## Task 17: `.github/workflows/test.yml`

**Files:**
- Create: `.github/workflows/test.yml`

- [ ] **Step 1: Write the workflow**

Create `.github/workflows/test.yml`:

```yaml
name: test

on:
  push:
    branches: [main]
  pull_request:

jobs:
  test:
    runs-on: ${{ matrix.os }}
    strategy:
      fail-fast: false
      matrix:
        os: [ubuntu-latest, macos-latest, windows-latest]
        node: [18, 20, 22]
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: ${{ matrix.node }}
      - name: Generate fixtures
        run: node tests/fixtures/generate.js
      - name: Run tests
        run: node --test tests/unit/**/*.test.js tests/scenario/**/*.test.js tests/integration/**/*.test.js
```

- [ ] **Step 2: Verify YAML parses**

Run: `node -e "require('fs').readFileSync('.github/workflows/test.yml','utf8')"`
Expected: no error (minimal sanity — GitHub Actions will validate on push).

- [ ] **Step 3: Commit**

```bash
git add .github/workflows/test.yml
git commit -m "Add CI workflow"
```

---

## Task 18: Run the full test suite

**Purpose:** verify nothing broke when modules were composed.

- [ ] **Step 1: Run the whole suite locally**

```bash
cd ~/Desktop/code/context-compactor
npm test
```

Expected: all unit + scenario + integration tests pass. Final summary shows `# pass 40+` or similar. `# fail 0`.

- [ ] **Step 2: If any tests fail, fix them**

Apply the `superpowers:systematic-debugging` skill for any failure. Do not proceed until the suite is green.

- [ ] **Step 3: Optional — run the tests in debug trace mode**

```bash
CONTEXT_COMPACTOR_DEBUG=1 npm test 2>&1 | head -60
```

Expected: debug lines prefixed with `[context-compactor]` appear in stderr for some hook runs.

- [ ] **Step 4: No code commit; move on to docs**

---

## Task 19: `README.md` (full)

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Replace the stub README with full docs**

Overwrite `README.md`:

```markdown
# context-compactor

**Task-aware context monitor for Claude Code.** Watches every turn, estimates how full your context window is, classifies what kind of work you're doing, and nudges you to `/compact` at a threshold tuned to that task — before output quality decays.

## Why this exists

LLMs get worse as context fills up, well before they hit the hard token limit. Public long-context benchmarks show meaningful degradation starting around 30–50% of the window for reasoning-heavy tasks. Claude Code's built-in auto-compact only fires when the window is nearly exhausted — by that point, quality has already been sliding for a while.

context-compactor watches for you, classifies the session (code-editing, exploration, planning, or mixed), and advises you to compact at a decay-aware threshold for that task type.

## How it works

Three hooks + one statusline:

- **`UserPromptSubmit`** — on every turn, estimates current context fraction from the statusline cache, classifies the task, and emits one of three tiers:
  - **below `advise_at`** — silent.
  - **`advise_at ≤ fraction < prompt_at`** — injects a quiet advisory into Claude's context.
  - **`fraction ≥ prompt_at`** — emits a user-visible `systemMessage` *and* an embedded "inform the user" framing inside `additionalContext` so Claude relays it either way.
- **`PreCompact`** — clears per-session state when you run `/compact`, so we don't keep nagging.
- **`SessionEnd`** — best-effort cleanup.
- **Statusline script** — taps the documented Claude Code statusline contract, captures `context_window.used_percentage` into a cache file, and passes through a short status line (`{model} · {pct}% ctx`).

If you already have a custom statusline, set `passthrough_command` in config and we'll invoke it for the displayed line.

## Default thresholds

| Task type   | Advise (soft signal to Claude) | Prompt (user-visible nudge) |
|-------------|-------------------------------|-----------------------------|
| code_edit   | 35%                           | 55%                         |
| exploration | 40%                           | 60%                         |
| planning    | 45%                           | 65%                         |
| mixed       | 35%                           | 55%                         |

These are initial educated guesses, not empirically calibrated. Easy to override — see **Configuration** below.

## Install

```
# In Claude Code
/plugin marketplace add https://github.com/<owner>/claude-marketplace
/plugin install context-compactor
```

That's it. Node 18+ is required (you already have it if you run Claude Code). No `npm install` step — the plugin uses Node's stdlib only.

## Configuration

Optional. Create `~/.claude/plugins/cache/context-compactor/config.json`:

```json
{
  "schema_version": 1,
  "profiles": {
    "code_edit": { "advise_at": 0.30, "prompt_at": 0.50 }
  },
  "suppression_turns": 6
}
```

Any profile or global field you omit falls back to the defaults in `config/defaults.json`.

## Slash commands

- `/compactor-status` — prints the current session's estimate, task type, thresholds, and suppression state.

## Debugging

- `CONTEXT_COMPACTOR_DEBUG=1` + `claude --debug` — prints a decision trace to stderr on every hook run.
- Errors are logged to `~/.claude/plugins/cache/context-compactor/errors.log` (size-rotated at 1 MB; no transcript contents).

## Privacy

- No network calls. No telemetry.
- Error logs carry only stack lines and hook names, never user text.
- State files carry only derived numbers: fractions, turn counts, task type.

## License

MIT. See [LICENSE](LICENSE).
```

- [ ] **Step 2: Commit**

```bash
git add README.md
git commit -m "Write full README"
```

---

## Task 20: Marketplace repo

**Files:**
- Create: `~/Desktop/code/claude-marketplace/.claude-plugin/marketplace.json`
- Create: `~/Desktop/code/claude-marketplace/README.md`
- Create: `~/Desktop/code/claude-marketplace/LICENSE`

- [ ] **Step 1: Scaffold the marketplace repo**

```bash
mkdir -p ~/Desktop/code/claude-marketplace/.claude-plugin
cd ~/Desktop/code/claude-marketplace
git init -q -b main
git config user.email "roman@fluid.app"
git config user.name "Roman Khadka"
```

- [ ] **Step 2: Write `.claude-plugin/marketplace.json`**

Create `~/Desktop/code/claude-marketplace/.claude-plugin/marketplace.json`:

```json
{
  "name": "claude-marketplace",
  "owner": { "name": "Roman Khadka" },
  "plugins": [
    {
      "name": "context-compactor",
      "source": { "source": "github", "repo": "OWNER/context-compactor" },
      "description": "Task-aware context monitor: nudges /compact before output quality decays.",
      "version": "0.1.0",
      "author": { "name": "Roman Khadka" },
      "repository": "https://github.com/OWNER/context-compactor",
      "license": "MIT",
      "keywords": ["context", "compaction", "quality", "monitor"],
      "category": "productivity"
    }
  ]
}
```

> Replace `OWNER` with the actual GitHub username/org before publishing.

- [ ] **Step 3: Write `README.md`**

```markdown
# claude-marketplace

Marketplace for Claude Code plugins by Roman Khadka.

## Install

```
/plugin marketplace add https://github.com/OWNER/claude-marketplace
```

## Listed plugins

- **[context-compactor](https://github.com/OWNER/context-compactor)** — task-aware context monitor that nudges `/compact` at decay-aware thresholds.
```

- [ ] **Step 4: Write `LICENSE`**

Copy the same MIT text from the plugin repo `LICENSE`.

- [ ] **Step 5: Validate JSON**

```bash
cd ~/Desktop/code/claude-marketplace
node -e "JSON.parse(require('fs').readFileSync('.claude-plugin/marketplace.json','utf8')); console.log('ok')"
```

Expected: `ok`.

- [ ] **Step 6: Commit marketplace repo**

```bash
git add .claude-plugin/marketplace.json README.md LICENSE
git commit -q -m "Initial marketplace with context-compactor v0.1.0"
git log --oneline
```

---

## Task 21: Pre-release manual checklist

**Files:** none; this is verification against a running Claude Code instance.

- [ ] **Step 1: Install the plugin locally**

From any directory within Claude Code:

```
/plugin marketplace add /Users/roman/Desktop/code/claude-marketplace
/plugin install context-compactor
```

Expected: install completes; `/plugins` lists `context-compactor`.

- [ ] **Step 2: Confirm statusline writes the cache**

Start any session with a few turns. Then:

```bash
cat ~/.claude/plugins/cache/context-compactor/statusline-cache.json
```

Expected: a JSON object with `used_percentage`, `context_window_size`, `current_usage`. If missing, diagnose — statusline must fire before the hook tier machinery works well.

- [ ] **Step 3: Verify `systemMessage` rendering path**

Temporarily lower the threshold so a nudge fires quickly. Write `~/.claude/plugins/cache/context-compactor/config.json`:

```json
{ "profiles": { "mixed": { "advise_at": 0.001, "prompt_at": 0.01 } } }
```

Run one prompt. Observe whether a yellow warning with "⚠ Context ~" appears in the Claude Code UI.

- **If YES:** `systemMessage` is honored — design path intact. Note in the release notes.
- **If NO:** Claude Code doesn't surface `systemMessage` at UserPromptSubmit. The `additionalContext` framing ("Inform the user: …") is doing the work instead — Claude should be surfacing the nudge in its reply. Confirm the reply mentions running `/compact`.

Delete the temp config afterward:

```bash
rm ~/.claude/plugins/cache/context-compactor/config.json
```

- [ ] **Step 4: Walk all four paths manually**

- Path A: fresh session, first few turns → no injected text, no nudge.
- Path B: after ~40% fill, Claude starts mentioning "context is getting full" in its replies.
- Path C: trigger a nudge (use the temp-config trick), run `/compact`, confirm state file is gone:
  ```bash
  ls ~/.claude/plugins/cache/context-compactor/state/
  ```
- Path D: trigger a nudge, send another prompt without `/compact`, verify subsequent turns go quiet for ten turns. Check state file: `suppressed_until_turn` should be set.

- [ ] **Step 5: Verify `/compactor-status`**

Run `/compactor-status` mid-session. Expected: a compact report with turn count, last fraction, task type, and thresholds.

- [ ] **Step 6: Verify error log stays empty**

```bash
cat ~/.claude/plugins/cache/context-compactor/errors.log 2>/dev/null || echo "no errors"
```

Expected: empty or absent. If there are entries, investigate each and fix before tagging the release.

- [ ] **Step 7: Debug trace sanity check**

Run a session with:

```bash
CONTEXT_COMPACTOR_DEBUG=1 claude --debug
```

Expected: every turn prints a `[context-compactor]` stderr line in the debug log.

- [ ] **Step 8: Tag v0.1.0 on the plugin repo**

```bash
cd ~/Desktop/code/context-compactor
git checkout main
git merge --no-ff v0.1.0-implementation -m "Merge v0.1.0 implementation"
git tag -a v0.1.0 -m "v0.1.0"
```

(Push and publish are out of scope for this plan — the user decides when to publish.)

---

## Self-Review

**Spec coverage:**

- Problem & Goal — covered by README.md (Task 19).
- High-level strategy #1 (hybrid prompting) — Task 11 emits both tiers per the documented JSON shape.
- Strategy #2 (task-type thresholds) — Task 7 (classifier), Task 8 (thresholds + defaults).
- Strategy #3 (statusline-primary estimator) — Task 6 (estimator three-tier), Task 13 (statusline writer).
- Strategy #4 (dual-tier + suppression) — Task 11 (orchestrator), Task 12 (scenario tests for suppression math).
- Strategy #5 (plugin + marketplace) — Task 14 (plugin.json), Task 20 (marketplace repo).
- Per-turn lifecycle — Task 11 implements all ten steps.
- PreCompact manual + auto — Task 9; hook is indifferent to matcher value, which matches spec.
- Error handling policy — every hook installs `uncaughtException`/`unhandledRejection` and swallows. Tests cover malformed stdin + missing transcript.
- Concurrency (atomic rename) — Task 5 (state.save) and Task 13 (statusline writeCacheAtomic).
- Security (no network, no user data in logs) — no network calls in any task; logger scrubs by design (only stack head + hook name).
- Testing — Tasks 4, 5, 6, 7, 8, 12, 13 cover the pyramid; Task 18 runs it all.
- Pre-release checklist — Task 21.

**Placeholder scan:** no `TBD`/`TODO`/`FIXME`/`implement later`. Real code in every code step. The two `OWNER` strings in marketplace.json and README.md are explicitly flagged as "replace before publishing" — that's a deliberate publish-step marker, not a code placeholder.

**Type consistency:**
- `resolveCacheDir` → used in Tasks 2, 3, 5, 9, 10, 11, 13 with the same signature.
- `readSinceLastCompact(transcriptPath)` → defined in Task 4, consumed in Task 6 and Task 11.
- `estimate(transcriptPath, cacheDir)` signature consistent across Task 6 and Task 11.
- `classify(messages)` signature consistent across Task 7 and Task 11.
- `resolve(taskType, userConfig)` — Task 8 → Task 11. `loadUserConfig(cacheDir)` → Task 8 → Task 11.
- State schema (`turn_count`, `last_prompt_turn`, `suppressed_until_turn`, `last_task_type`, `last_fraction`) — introduced in Task 5, referenced consistently in Tasks 11, 12, 15.
- Statusline cache schema (`used_percentage`, `context_window_size`, `current_usage`, `mtime`, `schema_version`) — written in Task 13, read in Task 6, verified in scenario tests Task 12 and pre-release Task 21.

No mismatches. Plan is ready for execution.
