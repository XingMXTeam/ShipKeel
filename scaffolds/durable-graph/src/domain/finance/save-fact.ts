import { validateFact } from "./schema.js";
import type { CorrectionProposal, Fact, MetricsFile } from "./types.js";

export interface ApplyResult {
  facts: Fact[];
  rejections: string[];
}

/** 外部提议与分析员工具调用共用这一条校验。reason 不进入事实库。 */
export function applyCorrectionProposals(
  proposals: CorrectionProposal[],
  metrics: MetricsFile,
): ApplyResult {
  const facts: Fact[] = [];
  const rejections: string[] = [];
  for (const proposal of proposals) {
    const outcome = validateFact({
      id: proposal.id,
      name: proposal.name,
      value: proposal.value,
      unit: proposal.unit,
      period: proposal.period,
      source: proposal.source,
    }, metrics);
    if (!outcome.ok) rejections.push(`${proposal.id || "?"}: ${outcome.reason}`);
    else facts.push(outcome.fact);
  }
  return { facts, rejections };
}
