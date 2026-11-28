import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** 从 src 或 dist 向上找到带 domain/finance 数据文件的包根目录。 */
export function packageRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let hop = 0; hop < 6; hop += 1) {
    if (existsSync(join(dir, "package.json")) && existsSync(join(dir, "domain", "finance", "data", "metrics.json"))) {
      return dir;
    }
    dir = dirname(dir);
  }
  throw new Error("找不到 @shipkeel/durable-graph 包根目录");
}

export function financePath(...parts: string[]): string {
  return join(packageRoot(), "domain", "finance", ...parts);
}
