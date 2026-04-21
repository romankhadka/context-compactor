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
