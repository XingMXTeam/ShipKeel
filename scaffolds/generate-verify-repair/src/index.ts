#!/usr/bin/env node
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readEvents } from "./events.js";
import { runPipeline } from "./pipeline.js";
import { createMockProvider } from "./provider.js";
import type { StageInput } from "./types.js";

export { readEvents, writeSnapshot } from "./events.js";
export { computeFilesSha256 } from "./hash.js";
export { mergeFileDelta } from "./merge.js";
export { runPipeline } from "./pipeline.js";
export type { RunPipelineOptions } from "./pipeline.js";
export {
  failureSignature,
  hasProbeFailure,
  mergeProbe,
  referencePreviewProbe,
  referenceStaticVerify,
} from "./probes.js";
export {
  createMockProvider,
  createRealProvider,
  createReplayProvider,
  withReplayFallback,
} from "./provider.js";
export { aggregateQaScore, parseArchitect, parseEngineer, parsePlanner, parseQa } from "./stages.js";
export { MAX_FIX_ROUNDS } from "./types.js";
export type {
  ArchitectPayload,
  GeneratedFile,
  LlmProvider,
  PipelineResult,
  PlannerPayload,
  ProbeReport,
  ProviderMode,
} from "./types.js";

function demoBody(input: StageInput): unknown {
  switch (input.stage) {
    case "planner":
      return {
        title: "离线演示",
        prd: "生成一份可被探针检查的文本产物。",
        acceptance: ["文件非空"],
      };
    case "architect":
      return { files: ["src/app.txt"], components: ["App"], data: [], notes: "reference layout" };
    case "engineer":
    case "engineer-repair":
      return { files: [{ path: "src/app.txt", content: "hello\n" }], summary: "生成了一份文本产物" };
    case "qa":
      return { verdicts: [{ criterion: "文件非空", verdict: "pass", reason: "探针未报告失败" }] };
    default: {
      const neverStage: never = input.stage;
      return neverStage;
    }
  }
}

async function demo(): Promise<void> {
  const runsRoot = mkdtempSync(join(tmpdir(), "gvr-demo-"));
  const result = await runPipeline({
    provider: createMockProvider(demoBody),
    prompt: "做一个离线演示",
    runId: "demo",
    runsRoot,
  });
  const events = readEvents(result.runDir);
  console.log(JSON.stringify({
    ok: result.qaScore === 100 && !result.exhausted && !result.stalled,
    qaRounds: result.qaRounds,
    exhausted: result.exhausted,
    stalled: result.stalled,
    qaScore: result.qaScore,
    eventTypes: events.map((event) => event.type),
  }));
}

function printUsage(): void {
  console.log(`
  @shipkeel/generate-verify-repair

  用法:
    gvr --demo     用 mock provider 跑通一次生成-验证（离线，无界面）
    gvr --help
`);
}

const invokedDirectly = process.argv[1]?.endsWith("index.ts") || process.argv[1]?.endsWith("index.js");

if (invokedDirectly) {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h") || args.length === 0) {
    printUsage();
  } else if (args.includes("--demo")) {
    demo().catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
  } else {
    printUsage();
    process.exitCode = 1;
  }
}
