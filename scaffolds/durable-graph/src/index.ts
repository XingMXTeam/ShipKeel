#!/usr/bin/env node
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openFinanceRun } from "./domain/finance/graph.js";
import { createSampleGraph, createSampleModel } from "./domain/finance/sample.js";
import { loadDisclosed } from "./domain/finance/load.js";
import { createCheckpointer } from "./runtime/checkpointer.js";
import { logError } from "./log.js";

export { ANALYST_TOOLS, ASSISTANT_TOOLS, MAX_REWORK_ROUNDS, ToolNotAllowedError } from "./domain/finance/allowlist.js";
export { computeIndicators, reconcile } from "./domain/finance/compute.js";
export { openFinanceRun, readFinanceView, compileFinanceGraph } from "./domain/finance/graph.js";
export { loadDisclosed, loadMetrics, loadPassages, loadSpec, parseSpecFrontmatter } from "./domain/finance/load.js";
export { routeAfterReconcile } from "./domain/finance/route.js";
export { createSampleGraph, createSampleModel } from "./domain/finance/sample.js";
export { applyCorrectionProposals } from "./domain/finance/save-fact.js";
export { REQUIRED_FACT_FIELDS, validateFact } from "./domain/finance/schema.js";
export { runAnalystTurn, runAssistantTurn } from "./domain/finance/turns.js";
export { createCheckpointer } from "./runtime/checkpointer.js";
export { groundTruthPath, readRunEvents } from "./runtime/events.js";
export { createFixtureGraph, createRealGraph } from "./runtime/graph-client.js";
export { createMockModel, createRealModel, createReplayModel } from "./runtime/provider.js";

function printUsage(): void {
  console.log(`
  @shipkeel/durable-graph

  用法:
    durable-graph --demo
        用 MemorySaver 跑示例口径，并在进程内批准写入真值（离线）
    durable-graph --demo --checkpointer sqlite --db <file>
        同上，但检查点落在本地 SQLite，可用同一个 thread id 续跑
`);
}

async function demo(kind: "memory" | "sqlite", sqlitePath?: string): Promise<void> {
  const runsRoot = mkdtempSync(join(tmpdir(), "dg-demo-"));
  const threadId = "demo-thread";
  const disclosed = loadDisclosed();
  const run = openFinanceRun({
    checkpointer: createCheckpointer(kind, sqlitePath),
    clients: {
      model: createSampleModel(),
      graph: createSampleGraph(),
      runsRoot,
    },
    threadId,
  });
  const paused = await run.start();
  if (paused.interrupt?.kind !== "write_ground_truth") {
    throw new Error(`演示未在写入真值前暂停，status=${paused.state.status}`);
  }
  const finished = await run.resume({ approved: true });
  const ok = finished.state.status === "committed"
    && finished.state.roa === disclosed.roa
    && finished.state.roae === disclosed.roae
    && finished.interrupt === undefined;
  console.log(JSON.stringify({
    ok,
    status: finished.state.status,
    roa: finished.state.roa,
    roae: finished.state.roae,
    resumed: true,
    checkpointer: kind,
  }));
  if (!ok) process.exitCode = 1;
}

const invokedDirectly = process.argv[1]?.endsWith("index.ts") || process.argv[1]?.endsWith("index.js");

if (invokedDirectly) {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h") || args.length === 0) {
    printUsage();
  } else if (args.includes("--demo")) {
    const kind = args.includes("--checkpointer") && args[args.indexOf("--checkpointer") + 1] === "sqlite"
      ? "sqlite"
      : "memory";
    const dbFlag = args.indexOf("--db");
    const sqlitePath = dbFlag >= 0 ? args[dbFlag + 1] : join(tmpdir(), "durable-graph-demo.sqlite");
    demo(kind, sqlitePath).catch((error: unknown) => {
      logError(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
  } else {
    printUsage();
    process.exitCode = 1;
  }
}
