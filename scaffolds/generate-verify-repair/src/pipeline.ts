import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { appendEvent, createSeqCounter, writeSnapshot } from "./events.js";
import { computeFilesSha256 } from "./hash.js";
import { log, logError } from "./log.js";
import { mergeFileDelta } from "./merge.js";
import { isReplayFallback } from "./provider.js";
import {
  failureSignature,
  hasProbeFailure,
  mergeProbe,
  referencePreviewProbe,
  referenceStaticVerify,
} from "./probes.js";
import { runArchitect, runEngineer, runEngineerRepair, runPlanner, runQa } from "./stages.js";
import type {
  AgentEventRecord,
  GeneratedFile,
  LlmProvider,
  PipelineResult,
  ProbeReport,
  QaResult,
  ReviewReport,
  StaticVerifyReport,
} from "./types.js";
import { MAX_FIX_ROUNDS } from "./types.js";

const REPLAY_ABORT = "上游模型触发回放降级，为避免覆盖现有版本已中止保存，请稍后重试";

export interface RunPipelineOptions {
  provider: LlmProvider;
  prompt: string;
  runId: string;
  runsRoot: string;
  history?: Array<{ role: "user" | "agent"; content: string }>;
  currentFiles?: GeneratedFile[];
  probePreview?: (files: GeneratedFile[], round: number) => Promise<ProbeReport>;
  verifyStatic?: (files: GeneratedFile[]) => Promise<StaticVerifyReport>;
  /**
   * 只在硬探针已通过、且 QA 没有 fail 时调用。
   * 报告里的 filesSha256 必须等于代码刚算出的指纹，否则整份审查丢弃。
   */
  reviewUnverified?: (input: {
    unverifiedCriteria: string[];
    probe: ProbeReport;
    files: GeneratedFile[];
    expectedSha256: string;
  }) => Promise<ReviewReport | null>;
}

function failedCriteria(result: QaResult): string[] {
  return result.verdicts.filter((item) => item.verdict === "fail").map((item) => item.criterion);
}

function hasQaFailure(result: QaResult): boolean {
  return failedCriteria(result).length > 0;
}

export async function runPipeline(options: RunPipelineOptions): Promise<PipelineResult> {
  const {
    provider,
    prompt,
    runId,
    runsRoot,
    history,
    currentFiles,
    probePreview = async (files) => referencePreviewProbe(files),
    verifyStatic = async (files) => referenceStaticVerify(files),
    reviewUnverified,
  } = options;
  const runDir = join(runsRoot, runId);
  mkdirSync(runDir, { recursive: true });
  const nextSeq = createSeqCounter();
  let sawReplayFallback = false;

  const persist = (event: Omit<AgentEventRecord, "seq" | "runId">): void => {
    appendEvent(runDir, { ...event, seq: nextSeq(), runId });
  };

  const tracked: LlmProvider = {
    mode: provider.mode,
    async complete(input) {
      const completion = await provider.complete(input);
      if (isReplayFallback(provider.mode, completion)) sawReplayFallback = true;
      return completion;
    },
  };

  try {
    const plan = await runPlanner(tracked, { stage: "planner", prompt, ...(history ? { history } : {}), ...(currentFiles ? { currentFiles } : {}) });
    persist({ agent: "planner", type: "plan", payload: { title: plan.title, acceptance: plan.acceptance } });

    const design = await runArchitect(tracked, {
      stage: "architect",
      prompt,
      plan,
      ...(history ? { history } : {}),
      ...(currentFiles ? { currentFiles } : {}),
    });
    persist({ agent: "architect", type: "design", payload: design });

    const engineer = await runEngineer(tracked, {
      stage: "engineer",
      prompt,
      plan,
      design,
      ...(history ? { history } : {}),
      ...(currentFiles ? { currentFiles } : {}),
    });
    if (currentFiles && sawReplayFallback) {
      throw new Error(REPLAY_ABORT);
    }
    if (!currentFiles && engineer.files.length === 0) {
      throw new Error("Engineer returned no files for the initial version");
    }

    let files = currentFiles ? mergeFileDelta(currentFiles, engineer.files) : engineer.files;
    persist({
      agent: "engineer",
      type: "file",
      payload: { summary: engineer.summary, paths: files.map((file) => file.path) },
    });
    let summary = engineer.summary;
    let qaRounds = 0;
    let exhausted = false;
    let stalled = false;
    let previousSignature: string | null = null;
    let qaResult: QaResult | undefined;

    while (true) {
      const [preview, sandbox] = await Promise.all([
        probePreview(files, qaRounds),
        verifyStatic(files),
      ]);
      const probe = mergeProbe(preview, sandbox);
      persist({ agent: "qa", type: "probe", payload: { round: qaRounds, report: probe, sandbox } });

      const filesSha256 = computeFilesSha256(files);
      qaResult = await runQa(tracked, {
        stage: "qa",
        prompt,
        acceptance: plan.acceptance,
        probe,
        filesSha256,
      });
      if (currentFiles && sawReplayFallback) {
        throw new Error(REPLAY_ABORT);
      }

      const unverified = qaResult.verdicts
        .filter((item) => item.verdict === "unverified")
        .map((item) => item.criterion);
      if (
        reviewUnverified &&
        unverified.length > 0 &&
        !hasProbeFailure(probe) &&
        !hasQaFailure(qaResult)
      ) {
        const review = await reviewUnverified({
          unverifiedCriteria: unverified,
          probe,
          files,
          expectedSha256: filesSha256,
        });
        if (review && review.filesSha256 === filesSha256) {
          qaResult = mergeReviewed(qaResult, review, unverified);
          persist({ agent: "qa", type: "review", payload: { round: qaRounds, accepted: true } });
        } else if (review) {
          persist({
            agent: "qa",
            type: "review",
            payload: { round: qaRounds, accepted: false, reason: "filesSha256 mismatch" },
          });
        }
      }

      persist({
        agent: "qa",
        type: "verdict",
        payload: {
          round: qaRounds,
          qaScore: qaResult.qaScore,
          filesSha256: qaResult.filesSha256,
          verdicts: qaResult.verdicts,
        },
      });

      const needsRepair = hasProbeFailure(probe) || hasQaFailure(qaResult);
      if (!needsRepair) break;

      const signature = failureSignature(probe, failedCriteria(qaResult));
      // Atoms 的 pipeline.ts 还要求 !hasProbeFailure 才早停。
      // 这里按案例说明与 C7：连续两轮失败签名相同就停，硬探针重复失败也算无进展。
      const noProgress =
        qaRounds > 0 && previousSignature !== null && signature === previousSignature;
      previousSignature = signature;
      if (noProgress) {
        stalled = true;
        exhausted = true;
        persist({
          agent: "qa",
          type: "fix",
          payload: { round: qaRounds, stalled: true, exhausted: true, message: "连续两轮失败签名相同，已停止自动重试" },
        });
        break;
      }
      if (qaRounds >= MAX_FIX_ROUNDS) {
        exhausted = true;
        persist({
          agent: "qa",
          type: "fix",
          payload: { round: qaRounds, exhausted: true, message: "已达修复上限" },
        });
        break;
      }

      const fixInstruction =
        qaResult.fixInstruction ??
        (hasProbeFailure(probe)
          ? `修复预览错误：${[...probe.compileErrors, ...probe.runtimeErrors].join("；") || "页面为空"}`
          : failedCriteria(qaResult).join("；"));
      qaRounds += 1;
      const repair = await runEngineerRepair(tracked, {
        stage: "engineer-repair",
        prompt,
        plan,
        design,
        currentFiles: files,
        fixInstruction,
      });
      if (currentFiles && sawReplayFallback) {
        throw new Error(REPLAY_ABORT);
      }
      files = mergeFileDelta(files, repair.files);
      summary = repair.summary;
      persist({
        agent: "qa",
        type: "fix",
        payload: { round: qaRounds, paths: repair.files.map((file) => file.path) },
      });
    }

    if (!qaResult) throw new Error("pipeline ended without a QA verdict");
    const filesSha256 = computeFilesSha256(files);
    const snapshot = {
      plan,
      design,
      files,
      summary,
      qaScore: qaResult.qaScore,
      qaRounds,
      exhausted,
      stalled,
      filesSha256,
    };
    writeSnapshot(runDir, snapshot);
    log(`pipeline ${runId} qaRounds=${qaRounds} stalled=${stalled} exhausted=${exhausted}`);
    return { ...snapshot, runDir };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    persist({ agent: "engineer", type: "error", payload: { detail } });
    logError(detail);
    throw error;
  }
}

function mergeReviewed(current: QaResult, review: ReviewReport, unverified: string[]): QaResult {
  const allowed = new Set(unverified);
  const replacements = new Map(
    review.verdicts
      .filter((item) => allowed.has(item.criterion))
      .map((item) => [item.criterion, item]),
  );
  const verdicts = current.verdicts.map((item) => replacements.get(item.criterion) ?? item);
  const verifiable = verdicts.filter((item) => item.verdict !== "unverified");
  const passed = verifiable.filter((item) => item.verdict === "pass").length;
  const qaScore = verifiable.length === 0 ? 0 : Math.round((passed / verifiable.length) * 100);
  return { ...current, verdicts, qaScore };
}
