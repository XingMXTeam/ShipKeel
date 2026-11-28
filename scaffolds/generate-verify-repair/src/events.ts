import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentEventRecord } from "./types.js";

export function createSeqCounter(maxExistingSeq = 0): () => number {
  let current = maxExistingSeq;
  return () => {
    current += 1;
    return current;
  };
}

export function eventLogPath(runDir: string): string {
  return join(runDir, "events.jsonl");
}

export function appendEvent(runDir: string, event: AgentEventRecord): void {
  mkdirSync(runDir, { recursive: true });
  appendFileSync(eventLogPath(runDir), `${JSON.stringify(event)}\n`, "utf8");
}

export function readEvents(runDir: string): AgentEventRecord[] {
  const raw = readFileSync(eventLogPath(runDir), "utf8").trim();
  if (!raw) return [];
  return raw.split("\n").map((line) => JSON.parse(line) as AgentEventRecord);
}

export function writeSnapshot(runDir: string, snapshot: unknown): void {
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, "snapshot.json"), `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
}
