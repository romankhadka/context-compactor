#!/usr/bin/env node
import { clear } from "../lib/state.js";
import { resolveCacheDir } from "../lib/paths.js";
import { logError } from "../lib/logger.js";

const cacheDir = resolveCacheDir();

process.on("uncaughtException", (e) => { logError(cacheDir, "session_end", "uncaught", e); process.exit(0); });
process.on("unhandledRejection", (e) => { logError(cacheDir, "session_end", "rejection", e); process.exit(0); });

async function main() {
  let stdin = "";
  for await (const chunk of process.stdin) stdin += chunk;
  let payload;
  try { payload = JSON.parse(stdin); } catch { process.exit(0); }
  if (payload?.session_id) clear(cacheDir, payload.session_id);
  process.exit(0);
}

main();
