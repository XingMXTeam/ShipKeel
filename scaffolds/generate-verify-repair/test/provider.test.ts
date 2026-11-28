import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { createRealProvider, createReplayProvider } from "../src/provider.js";
import type { StageInput } from "../src/types.js";

const plannerInput: StageInput = { stage: "planner", prompt: "hi" };

describe("provider modes", () => {
  it("replay 磁带用尽或阶段错位时失败，不编造响应", async () => {
    const replay = createReplayProvider([
      { stage: "planner", body: { title: "t", prd: "p", acceptance: ["a"] } },
    ]);
    const first = await replay.complete(plannerInput);
    assert.equal(first.meta.mode, "replay");
    await assert.rejects(() => replay.complete(plannerInput), /用尽/);
    const mismatched = createReplayProvider([
      { stage: "architect", body: { files: ["a"], components: ["c"] } },
    ]);
    await assert.rejects(() => mismatched.complete(plannerInput), /不匹配/);
  });

  it("real 模式缺少环境变量时拒绝调用，注入的 fetch 不会打到真实网络", async () => {
    const missing = createRealProvider({ env: {} });
    await assert.rejects(() => missing.complete(plannerInput), /LLM_BASE_URL/);

    let requested = "";
    let authorization = "";
    const real = createRealProvider({
      env: {
        LLM_BASE_URL: "http://127.0.0.1:9/v1",
        LLM_API_KEY: "test-key",
        LLM_MODEL: "offline-fixture",
      },
      fetchImpl: async (url, init) => {
        requested = String(url);
        authorization = new Headers(init?.headers).get("authorization") ?? "";
        return new Response(JSON.stringify({
          choices: [{ message: { content: "{\"title\":\"t\",\"prd\":\"p\",\"acceptance\":[\"a\"]}" } }],
        }), { status: 200, headers: { "content-type": "application/json" } });
      },
    });
    const completion = await real.complete(plannerInput);
    assert.equal(completion.meta.mode, "real");
    assert.equal(requested, "http://127.0.0.1:9/v1/chat/completions");
    assert.equal(authorization, "Bearer test-key");
    assert.match(completion.text, /"title":"t"/);
  });
});
