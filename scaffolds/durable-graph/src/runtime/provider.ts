import type { ModelClient, ModelResult, ModelTurn, ProviderMode } from "../domain/finance/types.js";

export function createMockModel(
  handler: (turn: ModelTurn) => Pick<ModelResult, "toolCalls" | "proposals">,
): ModelClient {
  return {
    mode: "mock",
    async complete(turn) {
      const result = handler(turn);
      return { ...result, meta: { mode: "mock" } };
    },
  };
}

export function createReplayModel(steps: Array<Pick<ModelResult, "toolCalls" | "proposals">>): ModelClient {
  let index = 0;
  return {
    mode: "replay",
    async complete() {
      const step = steps[index];
      if (!step) throw new Error("模型回放磁带已用尽");
      index += 1;
      return { ...step, meta: { mode: "replay" } };
    },
  };
}

export interface RealModelOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}

/** real 模式只从环境变量读地址和密钥。测试注入 fetchImpl，避免访问网络。 */
export function createRealModel(options: RealModelOptions = {}): ModelClient {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    mode: "real",
    async complete(turn) {
      const baseUrl = env.LLM_BASE_URL;
      const apiKey = env.LLM_API_KEY;
      if (!baseUrl || !apiKey) {
        throw new Error("real 模式需要环境变量 LLM_BASE_URL 与 LLM_API_KEY");
      }
      const response = await fetchImpl(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: env.LLM_MODEL || "gpt-4o-mini",
          temperature: 0,
          messages: [
            {
              role: "system",
              content: "Return JSON with toolCalls and proposals. Do not compute ROA or ROAE.",
            },
            { role: "user", content: JSON.stringify(turn) },
          ],
        }),
      });
      if (!response.ok) throw new Error(`real model failed: ${response.status}`);
      const parsed = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = parsed.choices?.[0]?.message?.content;
      if (!text) throw new Error("real model 返回空内容");
      const body = JSON.parse(text) as Pick<ModelResult, "toolCalls" | "proposals">;
      return {
        toolCalls: body.toolCalls ?? [],
        proposals: body.proposals ?? [],
        meta: { mode: "real" satisfies ProviderMode },
      };
    },
  };
}
