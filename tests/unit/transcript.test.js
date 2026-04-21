import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readSinceLastCompact, BASE64_PLACEHOLDER } from "../../lib/transcript.js";

function writeFixture(lines) {
  const dir = mkdtempSync(path.join(tmpdir(), "cc-txn-"));
  const file = path.join(dir, "transcript.jsonl");
  writeFileSync(file, lines.map(l => typeof l === "string" ? l : JSON.stringify(l)).join("\n") + "\n");
  return { dir, file };
}

test("reads whole file when no compact marker present", async () => {
  const { dir, file } = writeFixture([
    { type: "user", message: { content: "hello" } },
    { type: "assistant", message: { content: "hi" } }
  ]);
  const messages = await readSinceLastCompact(file);
  assert.equal(messages.length, 2);
  rmSync(dir, { recursive: true });
});

test("reads only messages after the last compact marker", async () => {
  const { dir, file } = writeFixture([
    { type: "user", message: { content: "before" } },
    { type: "system", subtype: "compact_boundary" },
    { type: "user", message: { content: "after" } }
  ]);
  const messages = await readSinceLastCompact(file);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].message.content, "after");
  rmSync(dir, { recursive: true });
});

test("skips malformed JSONL lines without crashing", async () => {
  const { dir, file } = writeFixture([
    { type: "user", message: { content: "ok" } },
    "this is not json",
    { type: "assistant", message: { content: "also ok" } }
  ]);
  const messages = await readSinceLastCompact(file);
  assert.equal(messages.length, 2);
  rmSync(dir, { recursive: true });
});

test("replaces base64 data URIs with placeholder", async () => {
  const blob = "data:image/png;base64," + "A".repeat(2000);
  const { dir, file } = writeFixture([
    { type: "user", message: { content: `see ${blob} done` } }
  ]);
  const messages = await readSinceLastCompact(file);
  const serialized = JSON.stringify(messages);
  assert.ok(!serialized.includes("AAAAA"));
  assert.ok(serialized.includes(BASE64_PLACEHOLDER));
  rmSync(dir, { recursive: true });
});

test("returns empty array on missing file", async () => {
  const messages = await readSinceLastCompact("/nonexistent/path.jsonl");
  assert.deepEqual(messages, []);
});
