import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import path from "node:path";
import { errorsLogPath } from "./paths.js";

export const ROTATE_THRESHOLD_BYTES = 1024 * 1024;

export function logError(cacheDir, hookName, shortMessage, error) {
  try {
    if (!existsSync(cacheDir)) mkdirSync(cacheDir, { recursive: true });
    const logPath = errorsLogPath(cacheDir);
    try {
      if (existsSync(logPath) && statSync(logPath).size >= ROTATE_THRESHOLD_BYTES) {
        renameSync(logPath, `${logPath}.1`);
      }
    } catch { /* swallow rotation failure */ }
    const stackHead = (error?.stack ?? "").split("\n")[0] ?? "";
    const line = `${new Date().toISOString()} | ${process.pid} | ${hookName} | ${shortMessage} | ${stackHead}\n`;
    appendFileSync(logPath, line);
  } catch {
    /* never throw from logger */
  }
}
