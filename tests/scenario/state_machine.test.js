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

test("Path D expiry: turn at suppressed_until_turn produces tier output again", async () => {
  const dir = mkTemp();
  writeStatusline(dir, 65);
  const txn = writeTranscript(dir, [
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Edit" }] } },
  ]);
  // Turn 1: prompt tier (sets last_prompt_turn = 1)
  await runUps(dir, "H", txn, "start");
  // Turn 2: dismissal (sets suppressed_until_turn = 2 + 10 = 12)
  await runUps(dir, "H", txn, "dismiss");
  // Turns 3-11: suppressed
  for (let i = 0; i < 9; i++) {
    const r = await runUps(dir, "H", txn, "more");
    assert.equal(r.stdout.trim(), "", `turn ${i + 3} should be suppressed`);
  }
  // Turn 12: at the expiry boundary; tier checks resume and emit prompt-tier
  const expiry = await runUps(dir, "H", txn, "still at high context");
  assert.notEqual(expiry.stdout.trim(), "", "turn 12 should NOT be suppressed");
  const out = JSON.parse(expiry.stdout);
  assert.ok(out.systemMessage, "turn 12 should re-emit prompt tier since fraction is still 65%");
  rmSync(dir, { recursive: true });
});
