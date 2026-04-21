#!/usr/bin/env node
import { resolveCacheDir } from "../lib/paths.js";
import { logError } from "../lib/logger.js";
import { load, save, sweepExpired } from "../lib/state.js";
import { estimate } from "../lib/estimator.js";
import { readSinceLastCompact } from "../lib/transcript.js";
import { classify } from "../lib/classifier.js";
import { resolve as resolveThresholds, resolveGlobals, loadUserConfig } from "../lib/thresholds.js";

const cacheDir = resolveCacheDir();

process.on("uncaughtException", (e) => { logError(cacheDir, "user_prompt_submit", "uncaught", e); process.exit(0); });
process.on("unhandledRejection", (e) => { logError(cacheDir, "user_prompt_submit", "rejection", e); process.exit(0); });

function debug(line) {
  if (process.env.CONTEXT_COMPACTOR_DEBUG === "1") process.stderr.write(`[context-compactor] ${line}\n`);
}

function emit(json) {
  process.stdout.write(JSON.stringify(json));
}

function advisoryText(fraction, taskType, thresholds) {
  const pct = Math.round(fraction * 100);
  return `[context-compactor advisory] Session at ~${pct}% of a ${thresholds.prompt_at * 100}% decay threshold for a ${taskType} task. Compacting soon is cheap insurance against output-quality decay.`;
}

function nudgeForAdditionalContext(fraction, taskType) {
  const pct = Math.round(fraction * 100);
  return `[context-compactor] Session at ~${pct}% of the decay-safe window for a ${taskType} task. Inform the user: context is past their ${taskType} decay threshold; recommend they run /compact at the next natural boundary.`;
}

function userSystemMessage(fraction, taskType) {
  const pct = Math.round(fraction * 100);
  return `⚠ Context ~${pct}% of decay-safe window for ${taskType}. Consider /compact when your current sub-task finishes.`;
}

async function main() {
  sweepExpired(cacheDir);

  let stdin = "";
  for await (const chunk of process.stdin) stdin += chunk;
  let payload;
  try { payload = JSON.parse(stdin); } catch { return process.exit(0); }

  const sessionId = payload?.session_id;
  const transcriptPath = payload?.transcript_path;
  const prompt = typeof payload?.prompt === "string" ? payload.prompt : "";
  if (!sessionId) return process.exit(0);

  const state = load(cacheDir, sessionId);
  state.turn_count += 1;

  const userConfig = loadUserConfig(cacheDir);
  const globals = resolveGlobals(userConfig);

  if (state.suppressed_until_turn !== null && state.turn_count < state.suppressed_until_turn) {
    save(cacheDir, sessionId, state);
    debug(`suppressed until turn ${state.suppressed_until_turn}`);
    return process.exit(0);
  }
  if (state.suppressed_until_turn !== null && state.turn_count >= state.suppressed_until_turn) {
    state.suppressed_until_turn = null;
  }

  if (state.last_prompt_turn !== null && !prompt.includes("/compact")) {
    const thresholds = resolveThresholds(state.last_task_type ?? "mixed", userConfig);
    state.suppressed_until_turn = state.turn_count + thresholds.suppression_turns;
    state.last_prompt_turn = null;
    save(cacheDir, sessionId, state);
    debug(`dismissal: suppressing for ${thresholds.suppression_turns} turns`);
    return process.exit(0);
  }
  if (state.last_prompt_turn !== null && prompt.includes("/compact")) {
    state.last_prompt_turn = null;
  }

  let estimation = { fraction: 0, source: "fallback", tokens: 0, contextLimit: 200000 };
  let messages = [];
  try {
    estimation = await estimate(transcriptPath, cacheDir, globals.statusline_cache_ttl_seconds * 1000);
    messages = await readSinceLastCompact(transcriptPath);
  } catch (e) {
    logError(cacheDir, "user_prompt_submit", "estimate_or_parse_failed", e);
    save(cacheDir, sessionId, state);
    return process.exit(0);
  }

  const taskType = classify(messages);
  const thresholds = resolveThresholds(taskType, userConfig);

  state.last_fraction = estimation.fraction;
  state.last_task_type = taskType;

  debug(`turn=${state.turn_count} fraction=${estimation.fraction.toFixed(3)} source=${estimation.source} task=${taskType} advise_at=${thresholds.advise_at} prompt_at=${thresholds.prompt_at}`);

  if (estimation.fraction < thresholds.advise_at) {
    save(cacheDir, sessionId, state);
    return process.exit(0);
  }

  if (estimation.fraction < thresholds.prompt_at) {
    save(cacheDir, sessionId, state);
    emit({
      hookSpecificOutput: {
        hookEventName: "UserPromptSubmit",
        additionalContext: advisoryText(estimation.fraction, taskType, thresholds),
      },
    });
    return process.exit(0);
  }

  // prompt tier
  state.last_prompt_turn = state.turn_count;
  save(cacheDir, sessionId, state);
  emit({
    systemMessage: userSystemMessage(estimation.fraction, taskType),
    hookSpecificOutput: {
      hookEventName: "UserPromptSubmit",
      additionalContext: nudgeForAdditionalContext(estimation.fraction, taskType),
    },
  });
  return process.exit(0);
}

main();
