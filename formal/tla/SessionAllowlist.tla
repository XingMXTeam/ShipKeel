-------------------------- MODULE SessionAllowlist --------------------------
(*
 * TLA+ Formal Specification of FSM 2:
 *   Session Tool-Call Loop & Tool Allowlist Guard (src/runtime/sdk-client.ts)
 *
 * Parameter Mode \in {"buggy", "fixed"}:
 *   - "buggy" treats allowedTools = {} (empty array) as unrestricted (V7)
 *   - "fixed" enforces empty allowlist = zero tools allowed (C2, C7)
 *)
EXTENDS Naturals

CONSTANTS Mode, MaxRounds

VARIABLES
  pc,
  allowlistSpec,   \* "unrestricted" | "empty" | "readonly"
  rounds,
  llmCalls,
  executedWrite

vars == <<pc, allowlistSpec, rounds, llmCalls, executedWrite>>

Init ==
  /\ pc = "Start"
  /\ allowlistSpec \in {"empty", "readonly"}
  /\ rounds = 0
  /\ llmCalls = 0
  /\ executedWrite = FALSE

StepLoop ==
  /\ pc = "Start"
  /\ IF rounds + 1 > MaxRounds
     THEN /\ pc' = "Done"
          /\ UNCHANGED <<allowlistSpec, rounds, llmCalls, executedWrite>>
     ELSE /\ rounds' = rounds + 1
          /\ llmCalls' = llmCalls + 1
          /\ \E action \in {"text_only", "call_read", "call_write"} :
               IF action = "text_only"
               THEN /\ pc' = "Done"
                    /\ UNCHANGED <<allowlistSpec, executedWrite>>
               ELSE IF action = "call_write"
               THEN /\ LET writePermitted ==
                             IF Mode = "buggy"
                             THEN (allowlistSpec = "empty") \* BUG V7: [] fails open!
                             ELSE FALSE
                       IN executedWrite' = (executedWrite \/ writePermitted)
                    /\ UNCHANGED <<pc, allowlistSpec>>
               ELSE UNCHANGED <<pc, allowlistSpec, executedWrite>>

Terminated ==
  /\ pc = "Done"
  /\ UNCHANGED vars

Next == StepLoop \/ Terminated
Spec == Init /\ [][Next]_vars

\* V7 / C2: Empty or read-only allowlist must NEVER execute a write tool
Inv_AllowlistNeverFailsOpen == ~executedWrite

\* C7: LLM calls never exceed MaxRounds
Inv_BoundedRounds == llmCalls <= MaxRounds

AllInvariants == Inv_AllowlistNeverFailsOpen /\ Inv_BoundedRounds
=============================================================================
