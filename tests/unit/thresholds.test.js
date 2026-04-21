import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve, resolveGlobals, loadUserConfig } from "../../lib/thresholds.js";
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

test("resolveGlobals returns defaults and honors user override", () => {
  assert.equal(resolveGlobals({}).statusline_cache_ttl_seconds, 30);
  assert.equal(resolveGlobals({ statusline_cache_ttl_seconds: 60 }).statusline_cache_ttl_seconds, 60);
});
