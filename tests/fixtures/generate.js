#!/usr/bin/env node
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, "generated");
mkdirSync(OUT, { recursive: true });

// Seeded PRNG (mulberry32) for reproducibility
function mulberry32(a) {
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function userText(s) { return { type: "user", message: { content: s } }; }
function assistantTool(name) {
  return { type: "assistant", message: { content: [{ type: "tool_use", name, id: `tu_${Math.random().toString(36).slice(2, 10)}` }] } };
}
function assistantText(s) { return { type: "assistant", message: { content: [{ type: "text", text: s }] } }; }
function compactMarker() { return { type: "system", subtype: "compact_boundary" }; }

function write(name, lines) {
  writeFileSync(path.join(OUT, name), lines.map(l => JSON.stringify(l)).join("\n") + "\n");
}

// quiet
write("quiet_session_10pct.jsonl", [
  userText("Hi"), assistantText("Hello"),
  userText("List files"), assistantTool("Read"), assistantText("done"),
]);

// code_edit heavy at ~40% (fallback wouldn't hit this; useful for classifier)
{
  const r = mulberry32(1);
  const lines = [];
  for (let i = 0; i < 15; i++) {
    lines.push(userText("change this"));
    lines.push(assistantTool(r() < 0.7 ? "Edit" : "Write"));
    lines.push(assistantText("x".repeat(3000)));
  }
  write("code_edit_dense.jsonl", lines);
}

// planning with long user turns
write("planning_long_user_turns.jsonl", [
  userText("z".repeat(1500)),
  assistantTool("WebFetch"),
  userText("y".repeat(1200)),
  assistantTool("WebSearch"),
  assistantText("summary"),
]);

// with a compact marker mid-stream
write("session_with_compact_marker.jsonl", [
  userText("before"), assistantTool("Edit"),
  compactMarker(),
  userText("after"), assistantTool("Read"),
]);

// with embedded base64 image
write("session_with_embedded_image.jsonl", [
  userText("look at data:image/png;base64," + "A".repeat(10000) + " done"),
  assistantText("noted"),
]);

// with malformed lines mixed in (emitted as raw string so it stays invalid)
{
  const valid = [
    userText("first"), assistantText("ok"),
    userText("second"), assistantTool("Read"),
  ];
  const out = valid.map(v => JSON.stringify(v));
  out.splice(2, 0, "{this is broken");
  writeFileSync(path.join(OUT, "malformed_lines.jsonl"), out.join("\n") + "\n");
}

console.log("wrote fixtures to", OUT);
