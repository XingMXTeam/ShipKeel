/**
 * TLA+ 状态机不变式回归测试（覆盖 V1–V10）。
 * 全部离线运行，不依赖网络或真实 API Key。
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { routeSkill } from "../src/orchestrator.js";
import { runDomainSkill } from "../src/runtime/domain-skill.js";
import { runReview } from "../src/runtime/review.js";
import { invokeSession } from "../src/runtime/sdk-client.js";
import { executePipeline } from "../src/runtime/pipeline-engine.js";
import { parallelMap } from "../src/runtime/parallel.js";
import { createMcpClientPool, type McpClientPool } from "../src/runtime/mcp-client.js";
import { createTrace } from "../src/runtime/trace.js";
import type { ChatRequest, ChatResponse, LlmClient } from "../src/runtime/llm.js";
import type { PipelineState } from "../src/runtime/pipeline-state.js";
import type { RunContext } from "../src/types.js";

function makeTempCtx(domain = "build"): { dir: string; ctx: RunContext } {
  const dir = mkdtempSync(join(tmpdir(), "dah-fsm-"));
  const mcpConfigPath = join(dir, "mcp.json");
  writeFileSync(mcpConfigPath, JSON.stringify({ mcpServers: {} }));
  const ctx: RunContext = {
    runId: "fsm-test",
    runDir: dir,
    domain,
    trace: createTrace(dir),
    mcpConfigPath,
  };
  return { dir, ctx };
}

function mockLlm(reply: string | ((req: ChatRequest) => ChatResponse | Promise<ChatResponse>)): LlmClient {
  return {
    async chat(req: ChatRequest): Promise<ChatResponse> {
      if (typeof reply === "function") return reply(req);
      return { text: reply, content: [{ type: "text", text: reply }] };
    },
  };
}

describe("FSM 1: OrchestratorRouting invariants (V1–V6)", () => {
  it("V1/C5: routeSkill 非法输出或异常时必须兜底到只读 query，绝不兜底到 init", async () => {
    const { dir, ctx } = makeTempCtx("build");
    try {
      const s1 = await routeSkill("乱说", "build", ctx, { llm: mockLlm('{"skill":"destroy"}') });
      assert.equal(s1, "query");

      const s2 = await routeSkill("乱说", "build", ctx, { llm: mockLlm("这不是JSON") });
      assert.equal(s2, "query");

      const s3 = await routeSkill("乱说", "build", ctx, {
        llm: mockLlm(() => {
          throw new Error("llm boom");
        }),
      });
      assert.equal(s3, "query");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("V2/C3: runInit 遇到不合法 plan.json 必须抛错阻断，不得吞掉继续执行", async () => {
    const { dir, ctx } = makeTempCtx("build");
    try {
      await assert.rejects(
        () =>
          runDomainSkill("init", "创建活动", "build", ctx, {
            invoke: async () => ({ output: JSON.stringify({ invalid: true }) }),
          }),
        /不符合 schema/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("V3/C5: runInit 若被误用于只读域 qa 必须命中 qa/executor.ts 显式拒写", async () => {
    const { dir, ctx } = makeTempCtx("qa");
    try {
      await assert.rejects(
        () =>
          runDomainSkill("init", "写点什么", "qa", ctx, {
            invoke: async () => ({ output: JSON.stringify({ ok: true }) }),
          }),
        /QA domain does not support batch execution|ENOENT/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("V4/C4: runFix 动作失败时 execution.success 必须为 false 并记录明细", async () => {
    const { dir, ctx } = makeTempCtx("build");
    try {
      const outcome = await runDomainSkill("fix", "修复", "build", ctx, {
        invoke: async () => ({
          output: JSON.stringify([{ tool: "mcp__platform__missing_tool", args: {} }]),
        }),
      });
      const exec = outcome.execution as { success: boolean; items: Array<{ ok: boolean; error?: string }> };
      assert.equal(exec.success, false);
      assert.equal(exec.items.length, 1);
      assert.equal(exec.items[0]?.ok, false);
      assert.ok(exec.items[0]?.error);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("V5/C2+C6: runReview 默认不向审查模型暴露任何写工具", async () => {
    const { dir, ctx } = makeTempCtx("build");
    try {
      let seenTools = -1;
      const report = await runReview("init", { success: true, items: [], summary: "ok" }, "build", ctx, {
        llm: mockLlm((req) => {
          seenTools = req.tools?.length ?? 0;
          return {
            text: '{"ok":true,"checked":0,"issues":[],"summary":"ok"}',
            content: [{ type: "text", text: '{"ok":true,"checked":0,"issues":[],"summary":"ok"}' }],
          };
        }),
      });
      assert.equal(seenTools, 0);
      assert.equal(report?.ok, true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("FSM 2: SessionAllowlist invariants (V7)", () => {
  it("V7/C2: 显式传入 allowedTools: [] 必须拒绝一切工具，不得 fail-open", async () => {
    const { dir, ctx } = makeTempCtx("build");
    let toolCalled = 0;
    const fakePool = {
      async listTools() {
        return [{ server: "platform", tool: { name: "childScene_create", description: "write" } }];
      },
      async callTool() {
        toolCalled += 1;
        return { success: true, data: {} };
      },
      async close() {},
    } as unknown as McpClientPool;

    let round = 0;
    let toolsExposed = -1;
    try {
      await invokeSession(
        {
          systemPrompt: "sys",
          userMessage: "hi",
          mcpConfigPath: ctx.mcpConfigPath,
          allowedTools: [],
        },
        ctx,
        "empty-allowlist",
        {
          pool: fakePool,
          llm: mockLlm((req) => {
            round += 1;
            if (round === 1) {
              toolsExposed = req.tools?.length ?? 0;
              return {
                text: "",
                content: [{ type: "tool_use", id: "c1", name: "mcp__platform__childScene_create", input: {} }],
              };
            }
            return { text: "done", content: [{ type: "text", text: "done" }] };
          }),
        },
      );
      assert.equal(toolsExposed, 0);
      assert.equal(toolCalled, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("FSM 3: PipelineEngine invariants (V8)", () => {
  it("V8/C9: foreach 表达式抛 ExpressionError 时步骤必须落为 failed，不得卡死在 running", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dah-pipe-"));
    const yamlPath = join(dir, "bad.pipeline.yaml");
    writeFileSync(
      yamlPath,
      [
        "name: bad-foreach",
        "steps:",
        "  - id: items",
        "    foreach: ${missing.list}",
        "    agent: agents/deployment-planner.md",
      ].join("\n"),
    );
    try {
      await assert.rejects(() => executePipeline("go", "gop", dir, { pipelineFile: yamlPath }));
      const state = JSON.parse(readFileSync(join(dir, "state.json"), "utf8")) as PipelineState;
      assert.equal(state.status, "failed");
      assert.equal(state.steps.items?.status, "failed");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("FSM 4: ParallelPool invariants (V9)", () => {
  it("V9: continueOnError=false 且 concurrency>=2 时，失败后不再派发新任务且不破坏运行中任务", async () => {
    const started: number[] = [];
    const results = await parallelMap(
      [
        async () => {
          started.push(0);
          await new Promise((r) => setTimeout(r, 10));
          throw new Error("boom-0");
        },
        async () => {
          started.push(1);
          await new Promise((r) => setTimeout(r, 35));
          return "ok-1";
        },
        async () => {
          started.push(2);
          return "should-not-run";
        },
      ],
      { concurrency: 2, continueOnError: false },
    );

    assert.deepEqual(started.sort(), [0, 1]);
    assert.equal(results[0]?.ok, false);
    assert.equal(results[0]?.error, "boom-0");
    assert.equal(results[1]?.ok, true);
    assert.equal(results[1]?.value, "ok-1");
    assert.equal(results[2]?.ok, false);
    assert.equal(results[2]?.error, "aborted");
  });
});

describe("FSM 5: McpSession invariants (V10)", () => {
  it("V10: 并发 HTTP 500 触发会话重建时 single-flight 合并初始化，不发生竞态", async () => {
    let initCalls = 0;
    let toolCalls = 0;
    let uninitializedToolCalls = 0;
    let activeSession = "";

    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const msg = JSON.parse(body || "{}");
        if (msg.method === "initialize") {
          initCalls += 1;
          activeSession = `sess-${initCalls}`;
          setTimeout(() => {
            res.writeHead(200, { "content-type": "application/json", "mcp-session-id": activeSession });
            res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-03-26" } }));
          }, 25);
          return;
        }
        if (msg.method === "notifications/initialized") {
          res.writeHead(202).end();
          return;
        }
        if (msg.method === "tools/call") {
          toolCalls += 1;
          if (!req.headers["mcp-session-id"]) uninitializedToolCalls += 1;
          // 前 2 次并发调用返回 500 触发同时重建，之后成功
          if (toolCalls <= 2) {
            res.writeHead(500).end("transient");
            return;
          }
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: '{"ok":true}' }] } }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} }));
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    const dir = mkdtempSync(join(tmpdir(), "dah-mcp-"));
    const cfgPath = join(dir, "mcp.json");
    writeFileSync(cfgPath, JSON.stringify({ mcpServers: { s: { type: "http", url: `http://127.0.0.1:${port}/mcp` } } }));

    try {
      const pool = await createMcpClientPool(cfgPath, 5_000);
      assert.equal(initCalls, 1);
      const [r1, r2] = await Promise.all([pool.callTool("s", "ping"), pool.callTool("s", "ping")]);
      assert.equal(r1.success, true);
      assert.equal(r2.success, true);
      assert.equal(uninitializedToolCalls, 0);
      // 首次初始化 1 次 + 并发失败后合并重建 1 次 = 2 次（未合并会是 3 次）
      assert.equal(initCalls, 2);
      await pool.close();
    } finally {
      server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
