import { test } from "node:test";
import assert from "node:assert/strict";
import { classify, CLASSIFIER_WINDOW } from "../../lib/classifier.js";

function assistantTool(name) {
  return { type: "assistant", message: { content: [{ type: "tool_use", name }] } };
}
function userText(text) {
  return { type: "user", message: { content: text } };
}

test("Edit/Write-heavy → code_edit", () => {
  const msgs = [
    assistantTool("Edit"), assistantTool("Edit"), assistantTool("Write"),
    userText("keep going"),
  ];
  assert.equal(classify(msgs), "code_edit");
});

test("Read/Grep-heavy → exploration", () => {
  const msgs = [
    assistantTool("Read"), assistantTool("Grep"), assistantTool("Glob"),
    assistantTool("Read"),
  ];
  assert.equal(classify(msgs), "exploration");
});

test("WebFetch + long user turns → planning", () => {
  const msgs = [
    assistantTool("WebFetch"),
    userText("x".repeat(1500)),
    userText("y".repeat(1200)),
  ];
  assert.equal(classify(msgs), "planning");
});

test("empty input → mixed", () => {
  assert.equal(classify([]), "mixed");
});

test("equal counts across two buckets → mixed", () => {
  const msgs = [assistantTool("Edit"), assistantTool("Read")];
  assert.equal(classify(msgs), "mixed");
});

test("only counts last CLASSIFIER_WINDOW messages", () => {
  const older = Array(CLASSIFIER_WINDOW * 2).fill(null).map(() => assistantTool("WebFetch"));
  const recent = [assistantTool("Edit"), assistantTool("Edit"), assistantTool("Edit")];
  assert.equal(classify([...older, ...recent]), "code_edit");
});

test("Bash counts go to whichever non-Bash bucket is higher", () => {
  const msgs = [
    assistantTool("Edit"),
    assistantTool("Bash"), assistantTool("Bash"),
    assistantTool("Read"),
  ];
  assert.equal(classify(msgs), "code_edit");
});
