import { loadPassages } from "./load.js";
import type { ModelTurn } from "./types.js";
import { createFixtureGraph } from "../../runtime/graph-client.js";
import { createMockModel } from "../../runtime/provider.js";

/** 演示用分析员：只抄夹具里已经结构化的命中，不算公式。 */
export function createSampleModel() {
  return createMockModel((turn: ModelTurn) => {
    if (turn.stage === "assistant") {
      return { toolCalls: [{ name: "read_facts", input: {} }], proposals: [] };
    }
    const toolCalls = turn.passages.flatMap((passage) => {
      if (!passage.structured || turn.factIds.includes(passage.key)) return [];
      return [{
        name: "save_fact",
        input: {
          id: passage.key,
          name: passage.structured.name,
          value: passage.structured.value,
          unit: passage.structured.unit,
          period: passage.structured.period,
          source: passage.source,
        },
      }];
    });
    return { toolCalls, proposals: [] };
  });
}

export function createSampleGraph() {
  return createFixtureGraph(loadPassages(), "mock");
}
