---
description: Show the current context-compactor state for this session.
---

Report the context-compactor state for the current session. Do the following, in order:

1. Determine the cache directory: if `$CONTEXT_COMPACTOR_CACHE_DIR` is set, use it; otherwise use `$HOME/.claude/plugins/cache/context-compactor`.
2. Determine the session id from the hook context; the state file lives at `<cacheDir>/state/<session_id>.json`.
3. Read the state file. If it doesn't exist yet, say so and explain that the hook may not have observed a turn yet in this session.
4. If it exists, print a compact report:
   - Turn count.
   - Last estimated fraction (as a percentage) and the task type that was classified.
   - Whether the last turn emitted an advisory, a user-visible nudge, or neither.
   - Current suppression status — if `suppressed_until_turn` is set, show how many turns remain.
5. Also read the statusline cache at `<cacheDir>/statusline-cache.json` and report its `used_percentage`, `context_window_size`, and the estimator source tier that the next turn is likely to take (fresh if written within the last 30s, stale otherwise, fallback if missing).

Keep the output under 12 lines. Do not modify any state files.
