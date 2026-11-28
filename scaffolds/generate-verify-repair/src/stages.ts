import { extractJson } from "./json.js";
import { changedFiles } from "./merge.js";
import type {
  ArchitectPayload,
  EngineerPayload,
  GeneratedFile,
  LlmProvider,
  PlannerPayload,
  ProbeReport,
  QaResult,
  QaVerdict,
  StageInput,
} from "./types.js";

function asObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} 必须是 JSON 对象`);
  }
  return value as Record<string, unknown>;
}

function asNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${field} 必须是非空字符串`);
  }
  return value;
}

function asStringArray(value: unknown, field: string, allowEmpty: boolean): string[] {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) {
    throw new Error(`${field} 必须是${allowEmpty ? "" : "非空"}字符串数组`);
  }
  return value.map((item, index) => asNonEmptyString(item, `${field}[${index}]`));
}

export function parsePlanner(value: unknown): PlannerPayload {
  const body = asObject(value, "planner");
  return {
    title: asNonEmptyString(body.title, "title"),
    prd: asNonEmptyString(body.prd, "prd"),
    acceptance: asStringArray(body.acceptance, "acceptance", false),
  };
}

export function parseArchitect(value: unknown): ArchitectPayload {
  const body = asObject(value, "architect");
  return {
    files: asStringArray(body.files, "files", false),
    components: asStringArray(body.components, "components", false),
    data: body.data === undefined ? [] : asStringArray(body.data, "data", true),
    notes: body.notes === undefined || body.notes === ""
      ? ""
      : asNonEmptyString(body.notes, "notes"),
  };
}

function parseFiles(value: unknown): GeneratedFile[] {
  if (!Array.isArray(value)) throw new Error("files 必须是数组");
  return value.map((item, index) => {
    const file = asObject(item, `files[${index}]`);
    return {
      path: asNonEmptyString(file.path, `files[${index}].path`),
      content: typeof file.content === "string" ? file.content : (() => {
        throw new Error(`files[${index}].content 必须是字符串`);
      })(),
    };
  });
}

export function parseEngineer(value: unknown): EngineerPayload {
  const body = asObject(value, "engineer");
  return {
    files: parseFiles(body.files),
    summary: asNonEmptyString(body.summary, "summary"),
  };
}

export function aggregateQaScore(verdicts: QaVerdict[]): number {
  if (verdicts.length === 0) return 0;
  const verifiable = verdicts.filter((item) => item.verdict !== "unverified");
  if (verifiable.length === 0) return 0;
  const passed = verifiable.filter((item) => item.verdict === "pass").length;
  return Math.round((passed / verifiable.length) * 100);
}

export function parseQa(value: unknown, acceptance: string[], filesSha256: string): QaResult {
  const body = asObject(value, "qa");
  if (!Array.isArray(body.verdicts) || body.verdicts.length === 0) {
    throw new Error("verdicts 必须是非空数组");
  }
  const verdicts: QaVerdict[] = body.verdicts.map((item, index) => {
    const verdict = asObject(item, `verdicts[${index}]`);
    const label = verdict.verdict;
    if (label !== "pass" && label !== "fail" && label !== "unverified") {
      throw new Error(`verdicts[${index}].verdict 非法`);
    }
    return {
      criterion: asNonEmptyString(verdict.criterion, `verdicts[${index}].criterion`),
      verdict: label,
      reason: asNonEmptyString(verdict.reason, `verdicts[${index}].reason`),
    };
  });
  const actual = new Set(verdicts.map((item) => item.criterion));
  if (
    actual.size !== verdicts.length ||
    actual.size !== acceptance.length ||
    acceptance.some((criterion) => !actual.has(criterion))
  ) {
    throw new Error("QA verdicts must cover each acceptance criterion exactly once");
  }
  const fix = typeof body.fixInstruction === "string" ? body.fixInstruction.trim() : "";
  return {
    verdicts,
    qaScore: aggregateQaScore(verdicts),
    ...(fix ? { fixInstruction: fix } : {}),
    filesSha256,
  };
}

async function completeJson(provider: LlmProvider, input: StageInput): Promise<unknown> {
  const completion = await provider.complete(input);
  return extractJson(completion.text);
}

export async function runPlanner(provider: LlmProvider, input: StageInput): Promise<PlannerPayload> {
  return parsePlanner(await completeJson(provider, { ...input, stage: "planner" }));
}

export async function runArchitect(provider: LlmProvider, input: StageInput): Promise<ArchitectPayload> {
  return parseArchitect(await completeJson(provider, { ...input, stage: "architect" }));
}

export async function runEngineer(
  provider: LlmProvider,
  input: StageInput,
): Promise<EngineerPayload> {
  let parsed: EngineerPayload;
  try {
    parsed = parseEngineer(await completeJson(provider, { ...input, stage: "engineer" }));
  } catch {
    parsed = parseEngineer(await completeJson(provider, { ...input, stage: "engineer" }));
  }
  if (!input.currentFiles) return parsed;
  return { ...parsed, files: changedFiles(input.currentFiles, parsed.files) };
}

export async function runEngineerRepair(
  provider: LlmProvider,
  input: StageInput & { currentFiles: GeneratedFile[]; fixInstruction: string },
): Promise<EngineerPayload> {
  const parsed = parseEngineer(await completeJson(provider, { ...input, stage: "engineer-repair" }));
  const delta = changedFiles(input.currentFiles, parsed.files);
  if (delta.length === 0) throw new Error("Engineer repair did not change any files");
  return { ...parsed, files: delta };
}

export async function runQa(
  provider: LlmProvider,
  input: StageInput & { acceptance: string[]; probe: ProbeReport; filesSha256: string },
): Promise<QaResult> {
  return parseQa(
    await completeJson(provider, { ...input, stage: "qa" }),
    input.acceptance,
    input.filesSha256,
  );
}
