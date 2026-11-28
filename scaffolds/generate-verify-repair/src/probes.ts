import type { GeneratedFile, ProbeReport, StaticVerifyReport } from "./types.js";

/**
 * 参考探针，不是 Atoms 的浏览器 iframe / esbuild-wasm。
 * 拷贝本脚手架后，把这两个函数换成你自己的编译器与运行时探针。
 * 离线测试用文件内容里的标记制造确定性失败：COMPILE_ERROR、RUNTIME_ERROR、STATIC_ERROR。
 */
export function referencePreviewProbe(files: GeneratedFile[]): ProbeReport {
  const content = files.map((file) => file.content).join("\n");
  const compileErrors: string[] = [];
  const pattern = /\/\* COMPILE_ERROR:([^*]*)\*\//g;
  for (const match of content.matchAll(pattern)) {
    compileErrors.push(match[1]?.trim() || "compile error");
  }
  return {
    compileErrors,
    runtimeErrors: content.includes("/* RUNTIME_ERROR */") ? ["runtime error"] : [],
    blankScreen: files.length === 0 || files.every((file) => file.content.trim() === ""),
  };
}

export function referenceStaticVerify(files: GeneratedFile[]): StaticVerifyReport {
  const errors: string[] = [];
  for (const file of files) {
    if (file.content.includes("/* STATIC_ERROR */")) {
      errors.push(`${file.path}: static error`);
    }
  }
  return { ok: errors.length === 0, errors };
}

export function hasProbeFailure(probe: ProbeReport): boolean {
  return probe.compileErrors.length > 0 || probe.runtimeErrors.length > 0 || probe.blankScreen;
}

export function mergeProbe(preview: ProbeReport, sandbox: StaticVerifyReport): ProbeReport {
  if (sandbox.ok) return preview;
  return {
    ...preview,
    compileErrors: [...new Set([...preview.compileErrors, ...sandbox.errors])],
  };
}

export function failureSignature(probe: ProbeReport, failedCriteria: string[]): string {
  return JSON.stringify({
    compile: probe.compileErrors,
    runtime: probe.runtimeErrors,
    blank: probe.blankScreen,
    failedCriteria: [...failedCriteria].sort(),
  });
}
