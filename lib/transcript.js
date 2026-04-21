import { createReadStream, existsSync } from "node:fs";
import readline from "node:readline";

export const BASE64_PLACEHOLDER = "[image]";
const BASE64_URI_RE = /data:[a-zA-Z0-9.+-]+\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g;

function stripBase64(value) {
  if (typeof value === "string") return value.replace(BASE64_URI_RE, BASE64_PLACEHOLDER);
  if (Array.isArray(value)) return value.map(stripBase64);
  if (value && typeof value === "object") {
    const out = {};
    for (const k of Object.keys(value)) out[k] = stripBase64(value[k]);
    return out;
  }
  return value;
}

function isCompactMarker(obj) {
  if (!obj || typeof obj !== "object") return false;
  if (obj.type === "system" && (obj.subtype === "compact_boundary" || obj.subtype === "post_compact")) return true;
  if (obj.type === "compact_boundary" || obj.type === "post_compact") return true;
  return false;
}

export async function readSinceLastCompact(transcriptPath) {
  if (!transcriptPath || !existsSync(transcriptPath)) return [];
  const all = [];
  let lastCompactIndex = -1;
  const rl = readline.createInterface({ input: createReadStream(transcriptPath), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    let parsed;
    try { parsed = JSON.parse(line); } catch { continue; }
    if (isCompactMarker(parsed)) {
      lastCompactIndex = all.length;
      continue;
    }
    all.push(parsed);
  }
  const slice = lastCompactIndex >= 0 ? all.slice(lastCompactIndex) : all;
  return slice.map(stripBase64);
}
