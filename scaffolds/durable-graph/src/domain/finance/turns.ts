import {
  ANALYST_TOOLS,
  ASSISTANT_TOOLS,
  MAX_ANALYST_MODEL_TURNS,
  assertToolsAllowed,
} from "./allowlist.js";
import { loadMetrics } from "./load.js";
import { validateFact } from "./schema.js";
import type {
  CorrectionProposal,
  Fact,
  GraphClient,
  GraphHit,
  ModelClient,
  ModelTurn,
  ToolCall,
} from "./types.js";
import { persistHits } from "../../runtime/graph-client.js";
import { appendRunEvent } from "../../runtime/events.js";

export interface AnalystTurnResult {
  facts: Fact[];
  rejections: string[];
}

export async function runAnalystTurn(input: {
  model: ModelClient;
  graph: GraphClient;
  runsRoot: string;
  threadId: string;
  round: number;
  missing: string[];
  detail: string;
  facts: Fact[];
}): Promise<AnalystTurnResult> {
  const metrics = loadMetrics();
  const have = new Set(input.facts.map((fact) => fact.id));
  // 缺键只补缺的。数值对不上时把口径键再查一遍，模型才能换掉取错的行。
  const retryValues = input.missing.length === 0 && input.detail !== "" && input.round > 0;
  const needed = retryValues
    ? [...metrics.requiredFacts]
    : metrics.requiredFacts.filter((id) => !have.has(id));
  const prefetched = needed.length > 0 ? await input.graph.query(needed) : [];
  persistHits(input.runsRoot, input.threadId, prefetched);
  appendRunEvent(input.runsRoot, {
    threadId: input.threadId,
    type: "query_graph",
    payload: { keys: prefetched.map((hit) => hit.key) },
  });

  const hits = new Map(prefetched.map((hit) => [hit.key, hit]));
  let pending = (await input.model.complete(toTurn("analyst", input, [...hits.values()]))).toolCalls;
  const saved: Fact[] = [];
  const rejections: string[] = [];
  let turns = 1;

  while (pending.length > 0) {
    assertToolsAllowed(pending, ANALYST_TOOLS);
    for (const call of pending.filter((item) => item.name === "save_fact")) {
      const outcome = validateFact(call.input, metrics);
      if (outcome.ok) saved.push(outcome.fact);
      else rejections.push(outcome.reason);
    }
    const queries = pending.filter((item) => item.name === "query_graph");
    if (queries.length === 0 || turns >= MAX_ANALYST_MODEL_TURNS) break;
    const keys = queries.flatMap((call) => readKeys(call));
    const more = keys.length > 0 ? await input.graph.query(keys) : [];
    persistHits(input.runsRoot, input.threadId, more);
    for (const hit of more) hits.set(hit.key, hit);
    appendRunEvent(input.runsRoot, {
      threadId: input.threadId,
      type: "query_graph",
      payload: { keys: more.map((hit) => hit.key) },
    });
    turns += 1;
    pending = (await input.model.complete(toTurn("analyst", input, [...hits.values()]))).toolCalls;
  }

  appendRunEvent(input.runsRoot, {
    threadId: input.threadId,
    type: "save_fact",
    payload: { ids: saved.map((fact) => fact.id), rejections },
  });
  return { facts: saved, rejections };
}

export async function runAssistantTurn(input: {
  model: ModelClient;
  runsRoot: string;
  threadId: string;
  round: number;
  missing: string[];
  detail: string;
  facts: Fact[];
  passages: GraphHit[];
}): Promise<CorrectionProposal[]> {
  const result = await input.model.complete(toTurn("assistant", input, input.passages));
  assertToolsAllowed(result.toolCalls, ASSISTANT_TOOLS);
  appendRunEvent(input.runsRoot, {
    threadId: input.threadId,
    type: "assistant_readonly",
    payload: {
      tools: result.toolCalls.map((call) => call.name),
      proposalIds: result.proposals.map((proposal) => proposal.id),
    },
  });
  return result.proposals;
}

function toTurn(
  stage: "analyst" | "assistant",
  input: { round: number; missing: string[]; detail: string; facts: Fact[] },
  hits: GraphHit[],
): ModelTurn {
  return {
    stage,
    round: input.round,
    missing: input.missing,
    detail: input.detail,
    passageKeys: hits.map((hit) => hit.key),
    factIds: input.facts.map((fact) => fact.id),
    passages: hits.map((hit) => ({ ...hit, textExcerpt: hit.text.slice(0, 500) })),
  };
}

function readKeys(call: ToolCall): string[] {
  const keys = call.input.keys;
  if (!Array.isArray(keys)) return [];
  return keys.filter((key): key is string => typeof key === "string" && key.length > 0);
}
