export const CLASSIFIER_WINDOW = 20;
export const LONG_USER_TURN_CHARS = 1000;

const CODE_EDIT_TOOLS = new Set(["Edit", "Write", "NotebookEdit"]);
const EXPLORATION_TOOLS = new Set(["Read", "Grep", "Glob"]);
const PLANNING_TOOLS = new Set(["WebFetch", "WebSearch"]);

function toolUses(message) {
  const content = message?.message?.content;
  if (!Array.isArray(content)) return [];
  return content.filter(b => b?.type === "tool_use");
}

function userTextLength(message) {
  if (message?.type !== "user") return 0;
  const content = message?.message?.content;
  if (typeof content === "string") return content.length;
  if (Array.isArray(content)) {
    return content
      .filter(b => b?.type === "text" || typeof b === "string")
      .reduce((n, b) => n + (typeof b === "string" ? b.length : (b.text ?? "").length), 0);
  }
  return 0;
}

export function classify(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return "mixed";
  const recent = messages.slice(-CLASSIFIER_WINDOW);
  let code_edit = 0, exploration = 0, planning = 0, bash = 0;
  for (const m of recent) {
    if (userTextLength(m) > LONG_USER_TURN_CHARS) planning += 1;
    for (const u of toolUses(m)) {
      if (CODE_EDIT_TOOLS.has(u.name)) code_edit += 1;
      else if (EXPLORATION_TOOLS.has(u.name)) exploration += 1;
      else if (PLANNING_TOOLS.has(u.name)) planning += 1;
      else if (u.name === "Bash") bash += 1;
    }
  }
  if (code_edit === 0 && exploration === 0 && planning === 0 && bash === 0) return "mixed";
  const nonBashMax = Math.max(code_edit, exploration, planning);
  if (bash > 0) {
    if (code_edit === nonBashMax) code_edit += bash;
    else if (exploration === nonBashMax) exploration += bash;
    else if (planning === nonBashMax) planning += bash;
  }
  const scores = [
    ["code_edit", code_edit],
    ["exploration", exploration],
    ["planning", planning],
  ];
  const max = Math.max(...scores.map(([, v]) => v));
  const winners = scores.filter(([, v]) => v === max);
  return winners.length === 1 ? winners[0][0] : "mixed";
}
