import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { GraphClient, GraphHit } from "../domain/finance/types.js";
import { threadDir } from "./events.js";

export function createFixtureGraph(hits: GraphHit[], mode: "mock" | "replay"): GraphClient {
  const byKey = new Map(hits.map((hit) => [hit.key, hit]));
  return {
    mode,
    async query(keys) {
      const found: GraphHit[] = [];
      for (const key of keys) {
        const hit = byKey.get(key);
        if (hit) found.push(hit);
        else if (mode === "replay") throw new Error(`回放磁带缺少图谱键 ${key}`);
      }
      return found;
    },
  };
}

export interface RealGraphOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}

/**
 * 真实模式向 `{LIGHTRAG_BASE_URL}/query` 发 JSON `{ keys }`。
 * 库存 LightRAG 的请求体是自然语言 query，本客户端是要你按部署改的适配口，
 * 不假装已经兼容某一种服务端响应。
 */
export function createRealGraph(options: RealGraphOptions = {}): GraphClient {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    mode: "real",
    async query(keys) {
      const baseUrl = env.LIGHTRAG_BASE_URL;
      if (!baseUrl) throw new Error("real 图谱模式需要环境变量 LIGHTRAG_BASE_URL");
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (env.LIGHTRAG_API_KEY) headers.authorization = `Bearer ${env.LIGHTRAG_API_KEY}`;
      const response = await fetchImpl(`${baseUrl.replace(/\/$/, "")}/query`, {
        method: "POST",
        headers,
        body: JSON.stringify({ keys }),
      });
      if (!response.ok) throw new Error(`real graph failed: ${response.status}`);
      const parsed = (await response.json()) as { passages?: GraphHit[] };
      return parsed.passages ?? [];
    },
  };
}

/** 原文落盘，调用方只把键放进事件。 */
export function persistHits(runsRoot: string, threadId: string, hits: GraphHit[]): void {
  const dir = join(threadDir(runsRoot, threadId), "passages");
  mkdirSync(dir, { recursive: true });
  for (const hit of hits) {
    writeFileSync(join(dir, `${hit.key}.json`), `${JSON.stringify(hit, null, 2)}\n`, "utf8");
  }
}
