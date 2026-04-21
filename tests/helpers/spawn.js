import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");

export function runHook(hookRelPath, stdinJson, env = {}) {
  return new Promise((resolveP, rejectP) => {
    const child = spawn("node", [path.join(REPO_ROOT, hookRelPath)], {
      env: { ...process.env, ...env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "", stderr = "";
    child.stdout.on("data", c => { stdout += c.toString(); });
    child.stderr.on("data", c => { stderr += c.toString(); });
    child.on("close", code => resolveP({ code, stdout, stderr }));
    child.on("error", rejectP);
    child.stdin.write(typeof stdinJson === "string" ? stdinJson : JSON.stringify(stdinJson));
    child.stdin.end();
  });
}
