--------------------------- MODULE PipelineEngine ---------------------------
(*
 * TLA+ Formal Specification of FSM 3:
 *   Declarative Pipeline Engine & State Store
 *   Source: src/runtime/pipeline-engine.ts, src/runtime/pipeline-state.ts
 *
 * Parameter Mode \in {"buggy", "fixed"}:
 *   - "buggy": runForeach calls state.start(id) before resolveValue(expr), so
 *     ExpressionError leaves stepStatus = "running" after pipeline fails (V8)
 *   - "fixed": wraps expression resolution in try/catch and marks step "failed"
 *)
EXTENDS Naturals

CONSTANTS Mode, MaxRetries

VARIABLES
  pipelineStatus,   \* "running" | "done" | "failed"
  stepStatus,       \* "none" | "running" | "done" | "failed" | "skipped"
  attempts,
  pc

vars == <<pipelineStatus, stepStatus, attempts, pc>>

Init ==
  /\ pipelineStatus = "running"
  /\ stepStatus = "none"
  /\ attempts = 0
  /\ pc \in {"WhenEval", "ForeachStart", "RetryStart"}

EvalWhen ==
  /\ pc = "WhenEval"
  /\ \E outcome \in {"false", "true", "expr_err"} :
       IF outcome = "false"
       THEN /\ stepStatus' = "skipped"
            /\ pipelineStatus' = "done"
            /\ pc' = "End"
       ELSE IF outcome = "expr_err"
       THEN /\ stepStatus' = IF Mode = "buggy" THEN "none" ELSE "failed"
            /\ pipelineStatus' = "failed"
            /\ pc' = "End"
       ELSE /\ pc' = "RetryStart"
            /\ UNCHANGED <<pipelineStatus, stepStatus>>
  /\ UNCHANGED attempts

StartForeach ==
  /\ pc = "ForeachStart"
  /\ stepStatus' = "running"
  /\ pc' = "ForeachResolve"
  /\ UNCHANGED <<pipelineStatus, attempts>>

ResolveForeach ==
  /\ pc = "ForeachResolve"
  /\ \E outcome \in {"array_ok", "not_array", "expr_err"} :
       IF outcome = "array_ok"
       THEN /\ stepStatus' = "done"
            /\ pipelineStatus' = "done"
            /\ pc' = "End"
       ELSE IF outcome = "not_array"
       THEN /\ stepStatus' = "failed"
            /\ pipelineStatus' = "failed"
            /\ pc' = "End"
       ELSE \* expr_err thrown by resolveValue
            /\ stepStatus' = IF Mode = "buggy" THEN "running" ELSE "failed"
            /\ pipelineStatus' = "failed"
            /\ pc' = "End"
  /\ UNCHANGED attempts

RunRetryStep ==
  /\ pc = "RetryStart"
  /\ stepStatus' = "running"
  /\ attempts' = attempts + 1
  /\ \E outcome \in {"ok", "transient_err", "fatal_err"} :
       IF outcome = "ok"
       THEN /\ stepStatus' = "done"
            /\ pipelineStatus' = "done"
            /\ pc' = "End"
       ELSE IF outcome = "fatal_err" \/ attempts + 1 >= 1 + MaxRetries
       THEN /\ stepStatus' = "failed"
            /\ pipelineStatus' = "failed"
            /\ pc' = "End"
       ELSE /\ pc' = "RetryStart"
            /\ UNCHANGED pipelineStatus

Terminated ==
  /\ pc = "End"
  /\ UNCHANGED vars

Next == EvalWhen \/ StartForeach \/ ResolveForeach \/ RunRetryStep \/ Terminated
Spec == Init /\ [][Next]_vars

\* V8 / C9: Once pipeline finishes (done or failed), NO step may remain "running"
Inv_NoStuckRunningStep ==
  (pipelineStatus \in {"done", "failed"}) => (stepStatus # "running")

\* C7: Attempts never exceed 1 + MaxRetries
Inv_BoundedAttempts == attempts <= 1 + MaxRetries

AllInvariants == Inv_NoStuckRunningStep /\ Inv_BoundedAttempts
=============================================================================
