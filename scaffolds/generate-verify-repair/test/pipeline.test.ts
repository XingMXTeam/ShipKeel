import { strict as assert } from "node:assert";
import { existsSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { readEvents } from "../src/events.js";
import { runPipeline } from "../src/pipeline.js";
import { createMockProvider, createReplayProvider, withReplayFallback } from "../src/provider.js";
import type { LlmProvider, StageInput } from "../src/types.js";
import { MAX_FIX_ROUNDS } from "../src/types.js";

function runs(): string {
  return mkdtempSync(join(tmpdir(), "gvr-test-"));
}

function qaPass(input: StageInput): unknown {
  const acceptance = input.acceptance ?? ["可见标题"];
  return {
    verdicts: acceptance.map((criterion) => ({
      criterion,
      verdict: "pass",
      reason: "探针未报告硬错误",
    })),
  };
}

function baseStages(fileContent: string) {
  return {
    planner: {
      title: "演示",
      prd: "生成一个文本文件",
      acceptance: ["可见标题"],
    },
    architect: { files: ["src/app.txt"], components: ["App"], data: [], notes: "" },
    engineer: { files: [{ path: "src/app.txt", content: fileContent }], summary: "初稿" },
  };
}

function providerFrom(handler: (input: StageInput) => unknown): LlmProvider {
  return createMockProvider(handler);
}

describe("generate-verify-repair pipeline", () => {
  it("一次通过：探针干净时不进入修复", async () => {
    const result = await runPipeline({
      provider: providerFrom((input) => {
        if (input.stage === "qa") return qaPass(input);
        return baseStages("hello\n")[input.stage as "planner"];
      }),
      prompt: "hello",
      runId: "pass",
      runsRoot: runs(),
    });
    assert.equal(result.qaRounds, 0);
    assert.equal(result.exhausted, false);
    assert.equal(result.stalled, false);
    assert.equal(result.qaScore, 100);
    const types = readEvents(result.runDir).map((event) => event.type);
    assert.deepEqual(types, ["plan", "design", "file", "probe", "verdict"]);
    const seqs = readEvents(result.runDir).map((event) => event.seq);
    assert.deepEqual(seqs, seqs.map((_, index) => index + 1));
  });

  it("修复后通过：硬探针失败会触发一轮修复，模型判 pass 也不能跳过", async () => {
    let repairs = 0;
    const result = await runPipeline({
      provider: providerFrom((input) => {
        if (input.stage === "planner" || input.stage === "architect") {
          return baseStages("")[input.stage];
        }
        if (input.stage === "engineer") {
          return {
            files: [{ path: "src/app.txt", content: "/* COMPILE_ERROR:alpha */" }],
            summary: "坏初稿",
          };
        }
        if (input.stage === "engineer-repair") {
          repairs += 1;
          return { files: [{ path: "src/app.txt", content: "hello\n" }], summary: "已修复" };
        }
        return {
          verdicts: [{ criterion: "可见标题", verdict: "pass", reason: "模型认为没问题" }],
          qaScore: 100,
        };
      }),
      prompt: "fix me",
      runId: "repaired",
      runsRoot: runs(),
    });
    assert.equal(repairs, 1);
    assert.equal(result.qaRounds, 1);
    assert.equal(result.exhausted, false);
    assert.equal(result.files[0]?.content, "hello\n");
    assert.equal(result.qaScore, 100);
  });

  it("轮次耗尽：失败签名每次都变，修满 MAX_FIX_ROUNDS 后停止", async () => {
    let repairs = 0;
    const result = await runPipeline({
      provider: providerFrom((input) => {
        if (input.stage === "planner" || input.stage === "architect") return baseStages("")[input.stage];
        if (input.stage === "engineer") {
          return {
            files: [{ path: "src/app.txt", content: "/* COMPILE_ERROR:round-0 */" }],
            summary: "坏",
          };
        }
        if (input.stage === "engineer-repair") {
          repairs += 1;
          return {
            files: [{ path: "src/app.txt", content: `/* COMPILE_ERROR:round-${repairs} */` }],
            summary: `修复 ${repairs}`,
          };
        }
        return qaPass(input);
      }),
      prompt: "never green",
      runId: "capped",
      runsRoot: runs(),
    });
    assert.equal(repairs, MAX_FIX_ROUNDS);
    assert.equal(result.qaRounds, MAX_FIX_ROUNDS);
    assert.equal(result.exhausted, true);
    assert.equal(result.stalled, false);
  });

  it("无进展提前停：连续两轮失败签名相同，不再耗尽修复上限", async () => {
    let repairs = 0;
    const result = await runPipeline({
      provider: providerFrom((input) => {
        if (input.stage === "planner" || input.stage === "architect") return baseStages("hello\n")[input.stage];
        if (input.stage === "engineer") {
          return { files: [{ path: "src/app.txt", content: "hello\n" }], summary: "初稿" };
        }
        if (input.stage === "engineer-repair") {
          repairs += 1;
          return {
            files: [{ path: "src/app.txt", content: `hello\n/* note:${repairs} */` }],
            summary: "无实质变化",
          };
        }
        return {
          verdicts: [{ criterion: "可见标题", verdict: "fail", reason: "标题仍然缺失" }],
        };
      }),
      prompt: "same failure",
      runId: "stalled",
      runsRoot: runs(),
    });
    assert.equal(repairs, 1);
    assert.ok(repairs < MAX_FIX_ROUNDS);
    assert.equal(result.stalled, true);
    assert.equal(result.exhausted, true);
    assert.equal(result.qaScore, 0);
  });

  it("静态探针的错误会并进编译错误，QA 不能把它改判为通过", async () => {
    let repairs = 0;
    const result = await runPipeline({
      provider: providerFrom((input) => {
        if (input.stage === "planner" || input.stage === "architect") return baseStages("")[input.stage];
        if (input.stage === "engineer") {
          return { files: [{ path: "src/app.txt", content: "/* STATIC_ERROR */" }], summary: "坏" };
        }
        if (input.stage === "engineer-repair") {
          repairs += 1;
          return { files: [{ path: "src/app.txt", content: "ok\n" }], summary: "好" };
        }
        return qaPass(input);
      }),
      prompt: "static",
      runId: "static",
      runsRoot: runs(),
    });
    assert.equal(repairs, 1);
    assert.equal(result.files[0]?.content, "ok\n");
  });

  it("审查哈希不匹配时丢弃审查，不能把 unverified 改成 pass", async () => {
    const result = await runPipeline({
      provider: providerFrom((input) => {
        if (input.stage === "qa") {
          return {
            verdicts: [{ criterion: "可见标题", verdict: "unverified", reason: "探针看不出来" }],
          };
        }
        return baseStages("hello\n")[input.stage as "planner"];
      }),
      prompt: "review",
      runId: "hash",
      runsRoot: runs(),
      reviewUnverified: async () => ({
        filesSha256: "deadbeef",
        verdicts: [{ criterion: "可见标题", verdict: "pass", reason: "审查说通过" }],
      }),
    });
    assert.equal(result.qaScore, 0);
    assert.equal(result.qaRounds, 0);
    const verdict = readEvents(result.runDir).find((event) => event.type === "verdict");
    const payload = verdict?.payload as { verdicts: Array<{ verdict: string }> };
    assert.equal(payload.verdicts[0]?.verdict, "unverified");
    const review = readEvents(result.runDir).find((event) => event.type === "review");
    assert.equal((review?.payload as { accepted: boolean }).accepted, false);
  });

  it("增量修改若跌进回放降级，则中止保存", async () => {
    const tape = createReplayProvider([
      { stage: "planner", body: baseStages("")["planner"] },
      { stage: "architect", body: baseStages("")["architect"] },
      {
        stage: "engineer",
        body: { files: [{ path: "src/app.txt", content: "replaced\n" }], summary: "回放覆盖" },
      },
    ]);
    const primary = createMockProvider(() => {
      throw new Error("upstream unavailable");
    });
    const runsRoot = runs();
    await assert.rejects(
      () => runPipeline({
        provider: withReplayFallback(primary, tape),
        prompt: "edit",
        runId: "replay-abort",
        runsRoot,
        currentFiles: [{ path: "src/app.txt", content: "keep\n" }],
      }),
      /中止保存/,
    );
    assert.equal(existsSync(join(runsRoot, "replay-abort", "snapshot.json")), false);
  });

  it("V11: 增量修改在修复循环(engineer-repair)跌进回放降级时，也必须中止保存", async () => {
    const tape = createReplayProvider([
      {
        stage: "engineer-repair",
        body: { files: [{ path: "src/app.txt", content: "replay-overwrite\n" }], summary: "回放修复" },
      },
    ]);
    const primary = createMockProvider((input) => {
      if (input.stage === "planner" || input.stage === "architect") return baseStages("")[input.stage];
      if (input.stage === "engineer") {
        return { files: [{ path: "src/app.txt", content: "/* STATIC_ERROR */" }], summary: "坏" };
      }
      if (input.stage === "qa") return qaPass(input);
      throw new Error("repair upstream unavailable");
    });
    const runsRoot = runs();
    await assert.rejects(
      () => runPipeline({
        provider: withReplayFallback(primary, tape),
        prompt: "edit",
        runId: "replay-abort-repair",
        runsRoot,
        currentFiles: [{ path: "src/app.txt", content: "keep\n" }],
      }),
      /中止保存/,
    );
    assert.equal(existsSync(join(runsRoot, "replay-abort-repair", "snapshot.json")), false);
  });
});
