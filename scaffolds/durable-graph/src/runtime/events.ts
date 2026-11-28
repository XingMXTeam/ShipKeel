import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export interface RunEvent {
  seq: number;
  threadId: string;
  type: string;
  payload: unknown;
}

export function threadDir(runsRoot: string, threadId: string): string {
  return join(runsRoot, threadId);
}

export function appendRunEvent(runsRoot: string, event: Omit<RunEvent, "seq">): void {
  const dir = threadDir(runsRoot, event.threadId);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "events.jsonl");
  const seq = countLines(path) + 1;
  appendFileSync(path, `${JSON.stringify({ ...event, seq })}\n`, "utf8");
}

export function readRunEvents(runsRoot: string, threadId: string): RunEvent[] {
  const path = join(threadDir(runsRoot, threadId), "events.jsonl");
  try {
    const raw = readFileSync(path, "utf8").trim();
    if (!raw) return [];
    return raw.split("\n").map((line) => JSON.parse(line) as RunEvent);
  } catch {
    return [];
  }
}

export function groundTruthPath(runsRoot: string, threadId: string): string {
  return join(threadDir(runsRoot, threadId), "ground-truth.json");
}

export function writeGroundTruth(runsRoot: string, threadId: string, body: unknown): void {
  const path = groundTruthPath(runsRoot, threadId);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(body, null, 2)}\n`, "utf8");
}

function countLines(path: string): number {
  try {
    const raw = readFileSync(path, "utf8");
    if (!raw) return 0;
    return raw.split("\n").filter((line) => line.length > 0).length;
  } catch {
    return 0;
  }
}
