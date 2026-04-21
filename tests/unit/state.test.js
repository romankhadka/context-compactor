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
