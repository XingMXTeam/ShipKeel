#!/usr/bin/env node
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const env = { ...process.env, GVR_LOG_LEVEL: "error" };
delete env.LLM_API_KEY;
delete env.LLM_BASE_URL;

const child = spawn(process.execPath, ["dist/index.js", "--demo"], {
  cwd: root,
  env,
  stdio: ["ignore", "pipe", "pipe"],
});

let stdout = "";
let stderr = "";
child.stdout.on("data", (chunk) => {
  stdout += chunk;
});
child.stderr.on("data", (chunk) => {
  stderr += chunk;
});

const timer = setTimeout(() => {
  child.kill();
}, 20000);

child.on("close", (code) => {
  clearTimeout(timer);
  if (code !== 0) {
    console.error(stderr);
    console.error(`demo exited ${code}`);
    process.exit(1);
  }
  const payload = JSON.parse(stdout);
  const types = payload.eventTypes ?? [];
  const ok = payload.ok === true
    && payload.qaRounds === 0
    && payload.exhausted === false
    && payload.stalled === false
    && types.includes("plan")
    && types.includes("probe")
    && types.includes("verdict");
  if (!ok) {
    console.error(stdout);
    process.exit(1);
  }
  console.log("generate-verify-repair smoke ok");
});
