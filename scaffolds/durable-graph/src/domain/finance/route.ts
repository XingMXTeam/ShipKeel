import { MAX_REWORK_ROUNDS } from "./allowlist.js";

export interface RouteState {
  reconcilePass: boolean;
  stalled: boolean;
  reworkRounds: number;
  assistantUsed: boolean;
}

export type ReconcileRoute = "approve_commit" | "analyst" | "approve_escalate" | "end_failed";

export function routeAfterReconcile(state: RouteState): ReconcileRoute {
  if (state.reconcilePass) return "approve_commit";
  const stopRework = state.stalled || state.reworkRounds >= MAX_REWORK_ROUNDS;
  if (stopRework && !state.assistantUsed) return "approve_escalate";
  if (stopRework) return "end_failed";
  return "analyst";
}
