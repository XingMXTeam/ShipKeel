import { readFileSync } from "node:fs";
import { financePath } from "../../runtime/paths.js";
import type { DisclosedFile, GraphHit, MetricsFile } from "./types.js";

export function loadMetrics(): MetricsFile {
  return JSON.parse(readFileSync(financePath("data", "metrics.json"), "utf8")) as MetricsFile;
}

export function loadDisclosed(): DisclosedFile {
  return JSON.parse(readFileSync(financePath("data", "disclosed.json"), "utf8")) as DisclosedFile;
}

export function loadPassages(): GraphHit[] {
  return JSON.parse(readFileSync(financePath("data", "passages.json"), "utf8")) as GraphHit[];
}

export function loadSpec(): string {
  return readFileSync(financePath("skills", "analyze", "spec.md"), "utf8");
}

export function loadFactsSchema(): {
  required: string[];
  properties: { unit: { enum: string[] } };
} {
  return JSON.parse(readFileSync(financePath("schemas", "facts.schema.json"), "utf8")) as {
    required: string[];
    properties: { unit: { enum: string[] } };
  };
}

export interface SpecContract {
  lists: Record<string, string[]>;
  scalars: Record<string, string>;
}

/** 只解析本脚手架 spec 用到的浅层 frontmatter，避免再引入 YAML 依赖。 */
export function parseSpecFrontmatter(markdown: string): SpecContract {
  const match = markdown.match(/^---\n([\s\S]*?)\n---/);
  const body = match?.[1];
  if (!body) throw new Error("spec.md 缺少 frontmatter");
  const lists: Record<string, string[]> = {};
  const scalars: Record<string, string> = {};
  let current: string | null = null;
  for (const line of body.split("\n")) {
    const listKey = line.match(/^([A-Za-z0-9_]+):\s*$/);
    if (listKey?.[1]) {
      current = listKey[1];
      lists[current] = [];
      continue;
    }
    const scalar = line.match(/^([A-Za-z0-9_]+):\s+(.+)$/);
    if (scalar?.[1] && scalar[2]) {
      current = null;
      scalars[scalar[1]] = scalar[2].trim();
      continue;
    }
    const item = line.match(/^\s+-\s+(.+)$/);
    if (item?.[1] && current) {
      const bucket = lists[current];
      if (bucket) bucket.push(item[1].trim());
    }
  }
  return { lists, scalars };
}
