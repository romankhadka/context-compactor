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
