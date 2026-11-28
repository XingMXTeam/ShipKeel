import type { GeneratedFile } from "./types.js";

/** 修复轮只交回变更文件，按路径合并进当前快照，不删除未提及的文件。 */
export function mergeFileDelta(current: GeneratedFile[], delta: GeneratedFile[]): GeneratedFile[] {
  const merged = new Map(current.map((file) => [file.path, file.content]));
  for (const file of delta) merged.set(file.path, file.content);
  return [...merged.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([path, content]) => ({ path, content }));
}

export function changedFiles(current: GeneratedFile[], next: GeneratedFile[]): GeneratedFile[] {
  const existing = new Map(current.map((file) => [file.path, file.content]));
  return next.filter((file) => existing.get(file.path) !== file.content);
}
