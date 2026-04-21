import path from "node:path";
import os from "node:os";

export function resolveCacheDir({ env = process.env, homedir = os.homedir } = {}) {
  if (env.CONTEXT_COMPACTOR_CACHE_DIR) return env.CONTEXT_COMPACTOR_CACHE_DIR;
  return path.join(homedir(), ".claude", "plugins", "cache", "context-compactor");
}

export function stateFilePath(cacheDir, sessionId) {
  return path.join(cacheDir, "state", `${sessionId}.json`);
}

export function statuslineCachePath(cacheDir) {
  return path.join(cacheDir, "statusline-cache.json");
}

export function errorsLogPath(cacheDir) {
  return path.join(cacheDir, "errors.log");
}
