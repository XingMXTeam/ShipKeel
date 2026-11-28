import { Annotation, Command, END, interrupt, MemorySaver, START, StateGraph } from "@langchain/langgraph";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";
import { loadDisclosed, loadMetrics } from "./load.js";
import { computeIndicators, reconcile } from "./compute.js";
import { applyCorrectionProposals } from "./save-fact.js";
import { routeAfterReconcile } from "./route.js";
import { runAnalystTurn, runAssistantTurn } from "./turns.js";
import type { Approval, CorrectionProposal, Fact, GraphClient, ModelClient } from "./types.js";
import { appendRunEvent, writeGroundTruth } from "../../runtime/events.js";

const FinanceState = Annotation.Root({
  threadId: Annotation<string>({ reducer: (_left, right) => right, default: () => "" }),
  company: Annotation<string>({ reducer: (_left, right) => right, default: () => "" }),
  period: Annotation<string>({ reducer: (_left, right) => right, default: () => "" }),
  facts: Annotation<Fact[]>({
    reducer: (left, right) => {
      const merged = new Map(left.map((fact) => [fact.id, fact]));
      for (const fact of right) merged.set(fact.id, fact);
      return [...merged.values()].sort((leftFact, rightFact) => leftFact.id.localeCompare(rightFact.id));
    },
    default: () => [],
  }),
  missing: Annotation<string[]>({ reducer: (_left, right) => right, default: () => [] }),
  roa: Annotation<string>({ reducer: (_left, right) => right, default: () => "" }),
  roae: Annotation<string>({ reducer: (_left, right) => right, default: () => "" }),
  reconcilePass: Annotation<boolean>({ reducer: (_left, right) => right, default: () => false }),
  detail: Annotation<string>({ reducer: (_left, right) => right, default: () => "" }),
  failureSignature: Annotation<string>({ reducer: (_left, right) => right, default: () => "" }),
  stalled: Annotation<boolean>({ reducer: (_left, right) => right, default: () => false }),
  reworkRounds: Annotation<number>({ reducer: (_left, right) => right, default: () => 0 }),
  assistantUsed: Annotation<boolean>({ reducer: (_left, right) => right, default: () => false }),
  status: Annotation<string>({ reducer: (_left, right) => right, default: () => "running" }),
  proposals: Annotation<CorrectionProposal[]>({ reducer: (_left, right) => right, default: () => [] }),
  rejections: Annotation<string[]>({ reducer: (_left, right) => right, default: () => [] }),
});

type FinanceUpdate = typeof FinanceState.Update;
type FinanceSnapshot = typeof FinanceState.State;

export interface FinanceClients {
  model: ModelClient;
  graph: GraphClient;
  runsRoot: string;
}

export interface InterruptView {
  kind: string;
  [key: string]: unknown;
}

export interface FinanceView {
  state: FinanceSnapshot;
  interrupt?: InterruptView;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

export function readFinanceView(result: unknown): FinanceView {
  const state = asRecord(result) as unknown as FinanceSnapshot;
  const interrupts = asRecord(result).__interrupt__;
  const first = Array.isArray(interrupts) ? asRecord(interrupts[0]).value : undefined;
  const interruptValue = first && typeof first === "object" ? first as InterruptView : undefined;
  return { state, ...(interruptValue ? { interrupt: interruptValue } : {}) };
}

export function compileFinanceGraph(checkpointer: BaseCheckpointSaver, clients: FinanceClients) {
  const metrics = () => loadMetrics();
  const disclosed = () => loadDisclosed();

  const analyst = async (state: FinanceSnapshot): Promise<FinanceUpdate> => {
    const result = await runAnalystTurn({
      model: clients.model,
      graph: clients.graph,
      runsRoot: clients.runsRoot,
      threadId: state.threadId,
      round: state.reworkRounds,
      missing: state.missing,
      detail: state.detail,
      facts: state.facts,
    });
    return { facts: result.facts, rejections: result.rejections, status: "facts_updated" };
  };

  const compute = async (state: FinanceSnapshot): Promise<FinanceUpdate> => {
    const computed = computeIndicators(state.facts, metrics());
    const verdict = reconcile(computed, metrics(), disclosed());
    const stalled = !verdict.pass && state.failureSignature !== "" && state.failureSignature === verdict.signature;
    const reworkRounds = verdict.pass ? state.reworkRounds : state.reworkRounds + 1;
    appendRunEvent(clients.runsRoot, {
      threadId: state.threadId,
      type: "reconcile",
      payload: {
        pass: verdict.pass,
        missing: verdict.missing,
        stalled,
        reworkRounds,
      },
    });
    return {
      roa: verdict.roa,
      roae: verdict.roae,
      reconcilePass: verdict.pass,
      missing: verdict.missing,
      detail: verdict.detail,
      failureSignature: verdict.signature,
      stalled,
      reworkRounds,
      status: verdict.pass ? "reconciled" : "reconcile_failed",
    };
  };

  const approveCommit = async (state: FinanceSnapshot): Promise<FinanceUpdate> => {
    const decision = interrupt({
      kind: "write_ground_truth",
      threadId: state.threadId,
      roa: state.roa,
      roae: state.roae,
      factIds: state.facts.map((fact) => fact.id),
    }) as Approval;
    if (decision?.approved !== true) return { status: "commit_rejected" };
    writeGroundTruth(clients.runsRoot, state.threadId, {
      threadId: state.threadId,
      company: state.company,
      period: state.period,
      roa: state.roa,
      roae: state.roae,
      facts: state.facts,
    });
    appendRunEvent(clients.runsRoot, {
      threadId: state.threadId,
      type: "commit",
      payload: { factIds: state.facts.map((fact) => fact.id) },
    });
    return { status: "committed" };
  };

  const approveEscalate = async (state: FinanceSnapshot): Promise<FinanceUpdate> => {
    const decision = interrupt({
      kind: "escalate_assistant",
      threadId: state.threadId,
      detail: state.detail,
      missing: state.missing,
      reworkRounds: state.reworkRounds,
    }) as Approval;
    if (decision?.approved !== true) return { status: "escalate_rejected" };
    return { status: "escalate_approved" };
  };

  const assistant = async (state: FinanceSnapshot): Promise<FinanceUpdate> => {
    const proposals = await runAssistantTurn({
      model: clients.model,
      runsRoot: clients.runsRoot,
      threadId: state.threadId,
      round: state.reworkRounds,
      missing: state.missing,
      detail: state.detail,
      facts: state.facts,
      passages: [],
    });
    return { proposals, assistantUsed: true, status: "assistant_proposed" };
  };

  const approveApply = async (state: FinanceSnapshot): Promise<FinanceUpdate> => {
    const decision = interrupt({
      kind: "write_ground_truth",
      threadId: state.threadId,
      proposals: state.proposals.map((proposal) => ({
        id: proposal.id,
        value: proposal.value,
        unit: proposal.unit,
        period: proposal.period,
        source: proposal.source,
        reason: proposal.reason,
      })),
    }) as Approval;
    if (decision?.approved !== true) return { status: "apply_rejected" };
    return { status: "apply_approved" };
  };

  const apply = async (state: FinanceSnapshot): Promise<FinanceUpdate> => {
    const applied = applyCorrectionProposals(state.proposals, metrics());
    appendRunEvent(clients.runsRoot, {
      threadId: state.threadId,
      type: "apply_proposals",
      payload: {
        ids: applied.facts.map((fact) => fact.id),
        rejections: applied.rejections,
      },
    });
    return {
      facts: applied.facts,
      rejections: applied.rejections,
      status: "proposals_applied",
    };
  };

  return new StateGraph(FinanceState)
    .addNode("analyst", analyst)
    .addNode("compute", compute)
    .addNode("approve_commit", approveCommit)
    .addNode("approve_escalate", approveEscalate)
    .addNode("assistant", assistant)
    .addNode("approve_apply", approveApply)
    .addNode("apply", apply)
    .addEdge(START, "analyst")
    .addEdge("analyst", "compute")
    .addConditionalEdges("compute", routeAfterReconcile, {
      approve_commit: "approve_commit",
      analyst: "analyst",
      approve_escalate: "approve_escalate",
      end_failed: END,
    })
    .addEdge("approve_commit", END)
    .addConditionalEdges("approve_escalate", (state) => (
      state.status === "escalate_approved" ? "assistant" : END
    ))
    .addEdge("assistant", "approve_apply")
    .addConditionalEdges("approve_apply", (state) => (
      state.status === "apply_approved" ? "apply" : END
    ))
    .addEdge("apply", "compute")
    .compile({ checkpointer });
}

export interface OpenRunOptions {
  checkpointer?: BaseCheckpointSaver;
  clients: FinanceClients;
  threadId: string;
  company?: string;
  period?: string;
}

export function openFinanceRun(options: OpenRunOptions) {
  const checkpointer = options.checkpointer ?? new MemorySaver();
  const graph = compileFinanceGraph(checkpointer, options.clients);
  const config = { configurable: { thread_id: options.threadId }, recursionLimit: 40 };
  return {
    graph,
    checkpointer,
    config,
    start(): Promise<FinanceView> {
      return graph.invoke({
        threadId: options.threadId,
        company: options.company ?? "example-bank",
        period: options.period ?? "2024年度",
      }, config).then(readFinanceView);
    },
    resume(approval: Approval): Promise<FinanceView> {
      return graph.invoke(new Command({ resume: approval }), config).then(readFinanceView);
    },
  };
}
