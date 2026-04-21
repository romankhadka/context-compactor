import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULTS_PATH = path.resolve(__dirname, "..", "config", "defaults.json");

let DEFAULTS_CACHE = null;
function defaults() {
  if (!DEFAULTS_CACHE) DEFAULTS_CACHE = JSON.parse(readFileSync(DEFAULTS_PATH, "utf8"));
  return DEFAULTS_CACHE;
}

export function loadUserConfig(cacheDir) {
  const file = path.join(cacheDir, "config.json");
  if (!existsSync(file)) return {};
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return {}; }
}

export function resolve(taskType, userConfig = {}) {
  const d = defaults();
  const profile = d.profiles[taskType] ?? d.profiles.mixed;
  const userProfile = userConfig?.profiles?.[taskType] ?? {};
  return {
    advise_at: userProfile.advise_at ?? profile.advise_at,
    prompt_at: userProfile.prompt_at ?? profile.prompt_at,
    suppression_turns: userConfig.suppression_turns ?? d.suppression_turns,
  };
}
