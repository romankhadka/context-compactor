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
