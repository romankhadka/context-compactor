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
