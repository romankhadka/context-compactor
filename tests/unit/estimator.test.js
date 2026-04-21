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

test("uses user TTL override when provided", async () => {
  const dir = mkTemp();
  writeCache(dir, { schema_version: 1, used_percentage: 50, context_window_size: 200000 }, 45);
  const res = await estimate("/fake/transcript", dir, 60 * 1000);
  assert.equal(res.source, "statusline_fresh");
  rmSync(dir, { recursive: true });
});
