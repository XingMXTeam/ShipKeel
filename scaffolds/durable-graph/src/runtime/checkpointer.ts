import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { MemorySaver } from "@langchain/langgraph";
import { SqliteSaver } from "@langchain/langgraph-checkpoint-sqlite";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

export type CheckpointerKind = "memory" | "sqlite";

export function createCheckpointer(kind: CheckpointerKind, sqlitePath?: string): BaseCheckpointSaver {
  if (kind === "memory") return new MemorySaver();
  if (!sqlitePath) throw new Error("sqlite checkpointer 需要文件路径");
  mkdirSync(dirname(sqlitePath), { recursive: true });
  return SqliteSaver.fromConnString(sqlitePath);
}
