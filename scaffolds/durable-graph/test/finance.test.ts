import { strict as assert } from "node:assert";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { SqliteSaver } from "@langchain/langgraph-checkpoint-sqlite";
import {
  ANALYST_TOOLS,
  ASSISTANT_TOOLS,
  MAX_REWORK_ROUNDS,
  ToolNotAllowedError,
} from "../src/domain/finance/allowlist.js";
import { computeIndicators, reconcile } from "../src/domain/finance/compute.js";
import { openFinanceRun } from "../src/domain/finance/graph.js";
import {
  loadDisclosed,
  loadFactsSchema,
  loadMetrics,
  loadPassages,
  loadSpec,
  parseSpecFrontmatter,
} from "../src/domain/finance/load.js";
import { routeAfterReconcile } from "../src/domain/finance/route.js";
import { applyCorrectionProposals } from "../src/domain/finance/save-fact.js";
import { REQUIRED_FACT_FIELDS, validateFact } from "../src/domain/finance/schema.js";
import { runAssistantTurn } from "../src/domain/finance/turns.js";
import type { CorrectionProposal, Fact, GraphHit, ModelTurn } from "../src/domain/finance/types.js";
import { createCheckpointer } from "../src/runtime/checkpointer.js";
import { groundTruthPath } from "../src/runtime/events.js";
import { createFixtureGraph, createRealGraph } from "../src/runtime/graph-client.js";
import { createMockModel, createRealModel, createReplayModel } from "../src/runtime/provider.js";

function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), "dg-test-"));
}

function factsFrom(hits: GraphHit[], valueFor?: (hit: GraphHit) => number): Fact[] {
  return hits.flatMap((hit) => {
    if (!hit.structured) return [];
    return [{
      id: hit.key,
      name: hit.structured.name,
      value: valueFor ? valueFor(hit) : hit.structured.value,
      unit: hit.structured.unit,
      period: hit.structured.period,
      source: hit.source,
    }];
  });
}

function copyingModel(options?: {
  omitWhenRound?: (round: number) => string[];
  valueFor?: (hit: GraphHit, round: number) => number;
  assistant?: (turn: ModelTurn) => CorrectionProposal[];
}) {
  const calls = { assistant: 0, analyst: 0 };
  const model = createMockModel((turn) => {
    if (turn.stage === "assistant") {
      calls.assistant += 1;
      return {
        toolCalls: [{ name: "read_facts", input: {} }],
        proposals: options?.assistant?.(turn) ?? [],
      };
    }
    calls.analyst += 1;
    const omit = new Set(options?.omitWhenRound?.(turn.round) ?? []);
    const toolCalls = turn.passages.flatMap((passage) => {
      if (!passage.structured || omit.has(passage.key)) return [];
      const overwrite = options?.valueFor !== undefined && passage.key === "ni_attr";
      if (turn.factIds.includes(passage.key) && !overwrite) return [];
      return [{
        name: "save_fact",
        input: {
          id: passage.key,
          name: passage.structured.name,
          value: options?.valueFor ? options.valueFor(passage, turn.round) : passage.structured.value,
          unit: passage.structured.unit,
          period: passage.structured.period,
          source: passage.source,
        },
      }];
    });
    return { toolCalls, proposals: [] };
  });
  return { model, calls };
}

describe("口径数据与唯一写入路径", () => {
  it("示例事实按数据文件算出披露值", () => {
    const metrics = loadMetrics();
    const disclosed = loadDisclosed();
    const computed = computeIndicators(factsFrom(loadPassages()), metrics);
    const verdict = reconcile(computed, metrics, disclosed);
    assert.equal(verdict.pass, true);
    assert.equal(verdict.roa, disclosed.roa);
    assert.equal(verdict.roae, disclosed.roae);
  });

  it("缺键不算数", () => {
    const metrics = loadMetrics();
    const facts = factsFrom(loadPassages()).filter((fact) => fact.id !== "int_perp");
    const computed = computeIndicators(facts, metrics);
    assert.deepEqual(computed.missing, ["int_perp"]);
    assert.deepEqual(computed.values, {});
    const verdict = reconcile(computed, metrics, loadDisclosed());
    assert.equal(verdict.pass, false);
    assert.match(verdict.detail, /缺键/);
    assert.equal(verdict.roa, "");
  });

  it("单位不同不换算", () => {
    const metrics = loadMetrics();
    const facts = factsFrom(loadPassages()).map((fact) => (
      fact.id === "ni_attr" ? { ...fact, unit: "亿元" } : fact
    ));
    const computed = computeIndicators(facts, metrics);
    assert.equal(computed.ok, false);
    assert.equal(computed.unitErrors.length, 1);
    assert.deepEqual(computed.values, {});
  });

  it("spec、代码白名单、schema 与口径键一致", () => {
    const spec = parseSpecFrontmatter(loadSpec());
    const metrics = loadMetrics();
    assert.deepEqual(spec.lists.analystTools, [...ANALYST_TOOLS]);
    assert.deepEqual(spec.lists.assistantTools, [...ASSISTANT_TOOLS]);
    assert.deepEqual(spec.lists.requiredFacts, metrics.requiredFacts);
    assert.equal(spec.scalars.maxReworkRounds, String(MAX_REWORK_ROUNDS));
    assert.deepEqual(loadFactsSchema().required, [...REQUIRED_FACT_FIELDS]);
  });

  it("非法提议被 schema 拒绝，合法提议走同一条 save_fact", () => {
    const metrics = loadMetrics();
    const applied = applyCorrectionProposals([
      {
        id: "ni_attr",
        name: "归属于本行股东的净利润",
        value: 1600,
        unit: "百万元",
        period: "2024年度",
        source: "利润表 p.42",
        reason: "改回归母净利润",
      },
      {
        id: "ghost",
        name: "不存在的行",
        value: 1,
        unit: "百万元",
        period: "2024年度",
        source: "",
        reason: "缺出处",
      },
    ], metrics);
    assert.deepEqual(applied.facts.map((fact) => fact.id), ["ni_attr"]);
    assert.equal(applied.rejections.length, 1);
    assert.match(applied.rejections[0] ?? "", /ghost/);
    assert.equal(validateFact({ id: "ni_attr", name: "n", value: "1600", unit: "百万元", period: "p", source: "s" }, metrics).ok, false);
  });

  it("外部工程手调用写工具时直接拒绝", async () => {
    const model = createMockModel(() => ({
      toolCalls: [{ name: "save_fact", input: { id: "ni_attr" } }],
      proposals: [{
        id: "ni_attr",
        name: "归属于本行股东的净利润",
        value: 1,
        unit: "百万元",
        period: "2024年度",
        source: "x",
        reason: "不该直接写",
      }],
    }));
    await assert.rejects(() => runAssistantTurn({
      model,
      runsRoot: tempRoot(),
      threadId: "readonly",
      round: 1,
      missing: [],
      detail: "",
      facts: [],
      passages: [],
    }), ToolNotAllowedError);
  });
});

describe("返工、升级与断点", () => {
  it("缺键会回到图谱，补齐后停在写入真值之前", async () => {
    const runsRoot = tempRoot();
    const { model } = copyingModel({ omitWhenRound: (round) => (round === 0 ? ["int_perp"] : []) });
    const run = openFinanceRun({
      clients: { model, graph: createFixtureGraph(loadPassages(), "mock"), runsRoot },
      threadId: "missing",
    });
    const paused = await run.start();
    assert.equal(paused.interrupt?.kind, "write_ground_truth");
    assert.equal(paused.state.missing.length, 0);
    assert.ok(paused.state.reworkRounds >= 1);
    assert.equal(paused.state.roa, loadDisclosed().roa);
    assert.equal(existsSync(groundTruthPath(runsRoot, "missing")), false);
    const rejected = await run.resume({ approved: false });
    assert.equal(rejected.state.status, "commit_rejected");
    assert.equal(existsSync(groundTruthPath(runsRoot, "missing")), false);
  });

  it("相同失败签名提前升级，未批准时不调用工程手", async () => {
    const runsRoot = tempRoot();
    const hits = loadPassages().map((hit) => (
      hit.key === "ni_attr" && hit.structured
        ? { ...hit, structured: { ...hit.structured, value: 2000 }, text: "净利润总数 2000" }
        : hit
    ));
    const { model, calls } = copyingModel();
    const run = openFinanceRun({
      clients: { model, graph: createFixtureGraph(hits, "mock"), runsRoot },
      threadId: "stall",
    });
    const paused = await run.start();
    assert.equal(paused.interrupt?.kind, "escalate_assistant");
    assert.equal(paused.state.stalled, true);
    assert.ok(paused.state.reworkRounds < MAX_REWORK_ROUNDS);
    assert.equal(calls.assistant, 0);
    const rejected = await run.resume({ approved: false });
    assert.equal(rejected.state.status, "escalate_rejected");
    assert.equal(calls.assistant, 0);
  });

  it("批准升级后，坏提议被拒绝，好提议经 save_fact 写回", async () => {
    const runsRoot = tempRoot();
    const hits = loadPassages().map((hit) => (
      hit.key === "ni_attr" && hit.structured
        ? { ...hit, structured: { ...hit.structured, value: 2000 } }
        : hit
    ));
    const { model } = copyingModel({
      assistant: () => [
        {
          id: "ni_attr",
          name: "归属于本行股东的净利润",
          value: 1600,
          unit: "百万元",
          period: "2024年度",
          source: "利润表 p.42",
          reason: "改回归母净利润",
        },
        {
          id: "ghost",
          name: "不存在的行",
          value: 1,
          unit: "百万元",
          period: "2024年度",
          source: "",
          reason: "缺出处",
        },
      ],
    });
    const run = openFinanceRun({
      clients: { model, graph: createFixtureGraph(hits, "mock"), runsRoot },
      threadId: "apply",
    });
    const escalate = await run.start();
    assert.equal(escalate.interrupt?.kind, "escalate_assistant");
    const applyPause = await run.resume({ approved: true });
    assert.equal(applyPause.interrupt?.kind, "write_ground_truth");
    assert.ok(Array.isArray(applyPause.interrupt?.proposals));
    const committedPause = await run.resume({ approved: true });
    assert.equal(committedPause.state.facts.find((fact) => fact.id === "ni_attr")?.value, 1600);
    assert.equal(committedPause.state.facts.some((fact) => fact.id === "ghost"), false);
    assert.ok(committedPause.state.rejections.length > 0);
    assert.equal(committedPause.state.roa, loadDisclosed().roa);
    assert.equal(existsSync(groundTruthPath(runsRoot, "apply")), false);
    assert.equal(committedPause.interrupt?.kind, "write_ground_truth");
  });

  it("变化的失败签名会打满返工上限后才升级", async () => {
    const { model, calls } = copyingModel({
      valueFor: (hit, round) => (hit.key === "ni_attr" ? 2000 + round * 100 : hit.structured?.value ?? 0),
    });
    const run = openFinanceRun({
      clients: {
        model,
        graph: createFixtureGraph(loadPassages(), "mock"),
        runsRoot: tempRoot(),
      },
      threadId: "cap",
    });
    const paused = await run.start();
    assert.equal(paused.interrupt?.kind, "escalate_assistant");
    assert.equal(paused.state.stalled, false);
    assert.equal(paused.state.reworkRounds, MAX_REWORK_ROUNDS);
    assert.equal(calls.analyst, MAX_REWORK_ROUNDS);
    assert.equal(calls.assistant, 0);
  });

  it("SQLite 检查点可以在新实例上按 thread_id 续跑", async () => {
    const runsRoot = tempRoot();
    const dbPath = join(tempRoot(), "checkpoints.sqlite");
    const clients = {
      model: copyingModel().model,
      graph: createFixtureGraph(loadPassages(), "mock"),
      runsRoot,
    };
    const first = createCheckpointer("sqlite", dbPath);
    const started = openFinanceRun({ checkpointer: first, clients, threadId: "sqlite-thread" });
    const paused = await started.start();
    assert.equal(paused.interrupt?.kind, "write_ground_truth");
    assert.equal(existsSync(groundTruthPath(runsRoot, "sqlite-thread")), false);
    (first as SqliteSaver).db.close();

    const second = createCheckpointer("sqlite", dbPath);
    const resumed = openFinanceRun({ checkpointer: second, clients, threadId: "sqlite-thread" });
    const done = await resumed.resume({ approved: true });
    assert.equal(done.state.status, "committed");
    assert.equal(done.state.roa, loadDisclosed().roa);
    assert.equal(done.state.roae, loadDisclosed().roae);
    assert.equal(existsSync(groundTruthPath(runsRoot, "sqlite-thread")), true);
    (second as SqliteSaver).db.close();
  });
});

describe("三模式客户端", () => {
  it("mock 对未知键返回空，replay 对未知键失败", async () => {
    const mock = createFixtureGraph([], "mock");
    assert.deepEqual(await mock.query(["ni_attr"]), []);
    const replay = createFixtureGraph(loadPassages(), "replay");
    assert.equal((await replay.query(["ni_attr"])).length, 1);
    await assert.rejects(() => replay.query(["missing-key"]), /缺少/);
    const model = createReplayModel([{ toolCalls: [], proposals: [] }]);
    assert.equal((await model.complete({
      stage: "analyst",
      round: 0,
      missing: [],
      detail: "",
      passageKeys: [],
      factIds: [],
      passages: [],
    })).meta.mode, "replay");
    await assert.rejects(() => model.complete({
      stage: "analyst",
      round: 0,
      missing: [],
      detail: "",
      passageKeys: [],
      factIds: [],
      passages: [],
    }), /用尽/);
  });

  it("real 客户端只打注入的本地 fetch", async () => {
    let modelUrl = "";
    const model = createRealModel({
      env: { LLM_BASE_URL: "http://127.0.0.1:9/v1", LLM_API_KEY: "test-key" },
      fetchImpl: async (url) => {
        modelUrl = String(url);
        return new Response(JSON.stringify({
          choices: [{ message: { content: "{\"toolCalls\":[],\"proposals\":[]}" } }],
        }), { status: 200 });
      },
    });
    assert.equal((await model.complete({
      stage: "assistant",
      round: 0,
      missing: [],
      detail: "",
      passageKeys: [],
      factIds: [],
      passages: [],
    })).meta.mode, "real");
    assert.equal(modelUrl, "http://127.0.0.1:9/v1/chat/completions");

    let graphUrl = "";
    const graph = createRealGraph({
      env: { LIGHTRAG_BASE_URL: "http://127.0.0.1:9", LIGHTRAG_API_KEY: "graph-key" },
      fetchImpl: async (url, init) => {
        graphUrl = String(url);
        assert.equal(new Headers(init?.headers).get("authorization"), "Bearer graph-key");
        return new Response(JSON.stringify({ passages: [] }), { status: 200 });
      },
    });
    assert.deepEqual(await graph.query(["ni_attr"]), []);
    assert.equal(graphUrl, "http://127.0.0.1:9/query");
    await assert.rejects(() => createRealGraph({ env: {} }).query(["ni_attr"]), /LIGHTRAG_BASE_URL/);
    await assert.rejects(() => createRealModel({ env: {} }).complete({
      stage: "analyst",
      round: 0,
      missing: [],
      detail: "",
      passageKeys: [],
      factIds: [],
      passages: [],
    }), /LLM_BASE_URL/);
  });
});

describe("routeAfterReconcile", () => {
  it("通过、返工、升级、工程手用过之后失败，四条边分得开", () => {
    assert.equal(routeAfterReconcile({
      reconcilePass: true, stalled: false, reworkRounds: 1, assistantUsed: false,
    }), "approve_commit");
    assert.equal(routeAfterReconcile({
      reconcilePass: false, stalled: false, reworkRounds: 1, assistantUsed: false,
    }), "analyst");
    assert.equal(routeAfterReconcile({
      reconcilePass: false, stalled: true, reworkRounds: 2, assistantUsed: false,
    }), "approve_escalate");
    assert.equal(routeAfterReconcile({
      reconcilePass: false, stalled: true, reworkRounds: 2, assistantUsed: true,
    }), "end_failed");
  });
});
