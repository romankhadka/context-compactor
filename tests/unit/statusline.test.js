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
