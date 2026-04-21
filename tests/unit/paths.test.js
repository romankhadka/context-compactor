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
