import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync, statSync, readdirSync } from "node:fs";
import path from "node:path";
import { stateFilePath } from "./paths.js";

export const STATE_SCHEMA_VERSION = 1;

export function emptyState(sessionId) {
  return {
    schema_version: STATE_SCHEMA_VERSION,
    session_id: sessionId,
    turn_count: 0,
    last_prompt_turn: null,
    suppressed_until_turn: null,
    last_task_type: null,
    last_fraction: 0,
    updated_at: new Date().toISOString(),
  };
}

export function load(cacheDir, sessionId) {
  const file = stateFilePath(cacheDir, sessionId);
  if (!existsSync(file)) return emptyState(sessionId);
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    if (parsed.schema_version !== STATE_SCHEMA_VERSION) return emptyState(sessionId);
    return { ...emptyState(sessionId), ...parsed };
  } catch {
    return emptyState(sessionId);
  }
}

export function save(cacheDir, sessionId, state) {
  const file = stateFilePath(cacheDir, sessionId);
  const dir = path.dirname(file);
  try {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ ...state, updated_at: new Date().toISOString() }));
    renameSync(tmp, file);
  } catch {
    /* read-only mode or disk full — swallow */
  }
}

export function clear(cacheDir, sessionId) {
  try { unlinkSync(stateFilePath(cacheDir, sessionId)); } catch { /* already gone */ }
}

export function sweepExpired(cacheDir, maxAgeDays = 14) {
  const dir = path.join(cacheDir, "state");
  if (!existsSync(dir)) return;
  const cutoff = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
  let entries;
  try { entries = readdirSync(dir); } catch { return; }
  for (const name of entries) {
    if (!name.endsWith(".json")) continue;
    const fp = path.join(dir, name);
    try {
      if (statSync(fp).mtimeMs < cutoff) unlinkSync(fp);
    } catch { /* already gone or inaccessible */ }
  }
}
