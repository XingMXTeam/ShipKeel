------------------------- MODULE DurableFinanceGraph ------------------------
(*
 * TLA+ Formal Specification of FSM 7:
 *   L3 Durable State Graph with Checkpointer & HITL Interrupts
 *   Source: scaffolds/durable-graph/src/domain/finance/{graph.ts,route.ts}
 *
 * Verifies C4 (code reconcile), C6 (single write path / read-only assistant),
 * C7 (bounded rework + stall stop), and C10 (HITL approval before ground-truth write).
 *)
EXTENDS Naturals

CONSTANTS MaxReworkRounds

VARIABLES
  pc,
  reconcilePass,
  stalled,
  reworkRounds,
  assistantUsed,
  commitApproved,
  groundTruthWritten

vars == <<pc, reconcilePass, stalled, reworkRounds, assistantUsed, commitApproved, groundTruthWritten>>

Init ==
  /\ pc = "Analyst"
  /\ reconcilePass = FALSE
  /\ stalled = FALSE
  /\ reworkRounds = 0
  /\ assistantUsed = FALSE
  /\ commitApproved = FALSE
  /\ groundTruthWritten = FALSE

RunAnalyst ==
  /\ pc = "Analyst"
  /\ pc' = "Compute"
  /\ UNCHANGED <<reconcilePass, stalled, reworkRounds, assistantUsed, commitApproved, groundTruthWritten>>

RunCompute ==
  /\ pc = "Compute"
  /\ \E pass \in BOOLEAN, sameSig \in BOOLEAN :
       LET st == (~pass /\ reworkRounds > 0 /\ sameSig)
           rr == IF pass THEN reworkRounds ELSE reworkRounds + 1
           stopRework == st \/ rr >= MaxReworkRounds
       IN
       /\ reconcilePass' = pass
       /\ stalled' = st
       /\ reworkRounds' = rr
       /\ pc' = IF pass THEN "ApproveCommit"
                ELSE IF stopRework /\ ~assistantUsed THEN "ApproveEscalate"
                ELSE IF stopRework THEN "EndFailed"
                ELSE "Analyst"
  /\ UNCHANGED <<assistantUsed, commitApproved, groundTruthWritten>>

RunApproveCommit ==
  /\ pc = "ApproveCommit"
  /\ \E approved \in BOOLEAN :
       /\ commitApproved' = approved
       /\ groundTruthWritten' = approved
       /\ pc' = IF approved THEN "Committed" ELSE "CommitRejected"
  /\ UNCHANGED <<reconcilePass, stalled, reworkRounds, assistantUsed>>

RunApproveEscalate ==
  /\ pc = "ApproveEscalate"
  /\ \E approved \in BOOLEAN :
       pc' = IF approved THEN "Assistant" ELSE "EscalateRejected"
  /\ UNCHANGED <<reconcilePass, stalled, reworkRounds, assistantUsed, commitApproved, groundTruthWritten>>

RunAssistant ==
  /\ pc = "Assistant"
  /\ assistantUsed' = TRUE
  /\ pc' = "ApproveApply"
  /\ UNCHANGED <<reconcilePass, stalled, reworkRounds, commitApproved, groundTruthWritten>>

RunApproveApply ==
  /\ pc = "ApproveApply"
  /\ \E approved \in BOOLEAN :
       pc' = IF approved THEN "Apply" ELSE "ApplyRejected"
  /\ UNCHANGED <<reconcilePass, stalled, reworkRounds, assistantUsed, commitApproved, groundTruthWritten>>

RunApply ==
  /\ pc = "Apply"
  /\ pc' = "Compute"
  /\ UNCHANGED <<reconcilePass, stalled, reworkRounds, assistantUsed, commitApproved, groundTruthWritten>>

Terminated ==
  /\ pc \in {"Committed", "CommitRejected", "EscalateRejected", "ApplyRejected", "EndFailed"}
  /\ UNCHANGED vars

Next ==
  \/ RunAnalyst \/ RunCompute \/ RunApproveCommit
  \/ RunApproveEscalate \/ RunAssistant \/ RunApproveApply \/ RunApply
  \/ Terminated

Spec == Init /\ [][Next]_vars

\* C10 + C4: Ground truth can ONLY be written after reconcilePass AND human commitApproved
Inv_GroundTruthRequiresReconcileAndApproval ==
  groundTruthWritten => (reconcilePass /\ commitApproved)

\* C7: Total rework rounds bounded by MaxReworkRounds + 1 (at most 1 post-assistant compute)
Inv_BoundedRework == reworkRounds <= MaxReworkRounds + 1

AllInvariants == Inv_GroundTruthRequiresReconcileAndApproval /\ Inv_BoundedRework
=============================================================================
