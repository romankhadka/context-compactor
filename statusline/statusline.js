#!/usr/bin/env node
import { writeFileSync, renameSync, mkdirSync, existsSync } from "node:fs";
import { resolveCacheDir, statuslineCachePath } from "../lib/paths.js";
import { logError } from "../lib/logger.js";

const cacheDir = resolveCacheDir();

process.on("uncaughtException", (e) => { logError(cacheDir, "statusline", "uncaught", e); process.exit(0); });
process.on("unhandledRejection", (e) => { logError(cacheDir, "statusline", "rejection", e); process.exit(0); });

function writeCacheAtomic(body) {
  try {
    if (!existsSync(cacheDir)) mkdirSync(cacheDir, { recursive: true });
    const target = statuslineCachePath(cacheDir);
    const tmp = `${target}.tmp`;
    writeFileSync(tmp, JSON.stringify({ schema_version: 1, ...body, mtime: Date.now() }));
    renameSync(tmp, target);
  } catch (e) {
    logError(cacheDir, "statusline", "cache_write_failed", e);
  }
}

function defaultLine(body, model) {
  const pct = body?.used_percentage ?? 0;
  const modelName = model?.display_name ?? model?.id ?? "claude";
  return `${modelName} · ${pct}% ctx`;
}

async function main() {
  let stdin = "";
  for await (const chunk of process.stdin) stdin += chunk;
  let payload;
  try { payload = JSON.parse(stdin); } catch { process.exit(0); }

  const ctx = payload?.context_window;
  if (ctx && typeof ctx.used_percentage === "number") {
    writeCacheAtomic({
      used_percentage: ctx.used_percentage,
      context_window_size: ctx.context_window_size,
      current_usage: ctx.current_usage,
    });
    process.stdout.write(defaultLine(ctx, payload.model));
  }
  process.exit(0);
}

main();
