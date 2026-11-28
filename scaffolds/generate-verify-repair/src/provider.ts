import type { LlmCompletion, LlmProvider, ProviderMode, StageInput } from "./types.js";

export interface ReplayStep {
  stage: StageInput["stage"];
  body: unknown;
}

export function createMockProvider(
  handler: (input: StageInput) => unknown,
): LlmProvider {
  return {
    mode: "mock",
    async complete(input) {
      return {
        text: JSON.stringify(handler(input)),
        meta: { mode: "mock" },
      };
    },
  };
}

/** 按调用顺序回放。请求阶段与磁带不匹配时直接失败，不编造下一条。 */
export function createReplayProvider(steps: ReplayStep[]): LlmProvider {
  let index = 0;
  return {
    mode: "replay",
    async complete(input) {
      const step = steps[index];
      if (!step) throw new Error(`回放磁带已用尽，无法响应阶段 ${input.stage}`);
      if (step.stage !== input.stage) {
        throw new Error(`回放阶段不匹配：期望 ${step.stage}，实际 ${input.stage}`);
      }
      index += 1;
      return {
        text: JSON.stringify(step.body),
        meta: { mode: "replay", label: "演示回放" },
      };
    },
  };
}

export interface RealProviderOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}

/**
 * `real` 模式走 OpenAI 兼容 HTTP。
 * Atoms 产品里的主链路是 Gemini，故障时切 DeepSeek；本脚手架不内置这两家 SDK。
 * 地址和密钥只从环境变量读取。
 */
export function createRealProvider(options: RealProviderOptions = {}): LlmProvider {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    mode: "real",
    async complete(input) {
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
              content: "Return one JSON object for the requested stage. Do not add markdown.",
            },
            { role: "user", content: JSON.stringify(input) },
          ],
        }),
      });
      if (!response.ok) {
        throw new Error(`real provider failed: ${response.status}`);
      }
      const parsed = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = parsed.choices?.[0]?.message?.content;
      if (!text) throw new Error("real provider 返回空内容");
      return { text, meta: { mode: "real" } };
    },
  };
}

/**
 * 主提供方抛错时降级到回放。
 * 流水线若发现「配置不是 replay，但完成结果是 replay」，会在增量修改时拒绝保存。
 */
export function withReplayFallback(primary: LlmProvider, replay: LlmProvider): LlmProvider {
  return {
    mode: primary.mode,
    async complete(input) {
      try {
        return await primary.complete(input);
      } catch (error) {
        if (primary.mode === "replay") throw error;
        const completion = await replay.complete(input);
        return tagReplayFallback(completion);
      }
    },
  };
}

function tagReplayFallback(completion: LlmCompletion): LlmCompletion {
  return {
    ...completion,
    meta: { ...completion.meta, mode: "replay", label: "演示回放", fallback: true },
  };
}

export function isReplayFallback(providerMode: ProviderMode, completion: LlmCompletion): boolean {
  return providerMode !== "replay" && completion.meta.mode === "replay";
}
