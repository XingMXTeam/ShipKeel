import { createHash } from "node:crypto";
import type { GeneratedFile } from "./types.js";

/** 产物指纹由代码计算。审查报告必须带回同一哈希，否则整份审查作废。 */
export function computeFilesSha256(files: GeneratedFile[]): string {
  const hash = createHash("sha256");
  const sorted = [...files].sort((left, right) => left.path.localeCompare(right.path));
  for (const file of sorted) {
    hash.update(file.path);
    hash.update("\0");
    hash.update(file.content);
    hash.update("\0");
  }
  return hash.digest("hex");
}
