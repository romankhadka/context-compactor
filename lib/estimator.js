import { existsSync, readFileSync, statSync } from "node:fs";
import { statuslineCachePath } from "./paths.js";
import { readSinceLastCompact } from "./transcript.js";

export const DEFAULT_CONTEXT_LIMIT = 200000;
export const STATUSLINE_CACHE_TTL_MS = 30 * 1000;

function readStatuslineCache(cacheDir) {
  const file = statuslineCachePath(cacheDir);
  if (!existsSync(file)) return null;
  try {
    const body = JSON.parse(readFileSync(file, "utf8"));
    if (typeof body.used_percentage !== "number") return null;
    const ageMs = Date.now() - statSync(file).mtimeMs;
    return { body, ageMs };
  } catch {
    return null;
  }
}

function clamp(fraction) {
  if (!Number.isFinite(fraction) || fraction < 0) return 0;
  if (fraction > 1.5) return 1.5;
  return fraction;
}

function fromStatusline(body, source) {
  const fraction = clamp(body.used_percentage / 100);
  const contextLimit = body.context_window_size ?? DEFAULT_CONTEXT_LIMIT;
  return { tokens: Math.round(fraction * contextLimit), fraction, contextLimit, source };
}

async function fromTranscript(transcriptPath) {
  const contextLimit = Number(process.env.CLAUDE_CONTEXT_LIMIT) || DEFAULT_CONTEXT_LIMIT;
  const messages = await readSinceLastCompact(transcriptPath);
  const chars = messages.reduce((sum, m) => sum + JSON.stringify(m).length, 0);
  const tokens = Math.floor(chars / 4);
  return { tokens, fraction: clamp(tokens / contextLimit), contextLimit, source: "fallback" };
}

export async function estimate(transcriptPath, cacheDir) {
  const cache = readStatuslineCache(cacheDir);
  if (cache) {
    const source = cache.ageMs <= STATUSLINE_CACHE_TTL_MS ? "statusline_fresh" : "statusline_stale";
    return fromStatusline(cache.body, source);
  }
  return fromTranscript(transcriptPath);
}
