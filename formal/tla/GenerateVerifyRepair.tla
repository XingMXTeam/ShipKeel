------------------------ MODULE GenerateVerifyRepair ------------------------
(*
 * TLA+ Formal Specification of FSM 6:
 *   L1 Generate-Verify-Repair Pipeline (scaffolds/generate-verify-repair/src/pipeline.ts)
 *
 * Parameter Mode \in {"buggy", "fixed"}:
 *   - "buggy": checks (hasCurrentFiles /\ sawReplayFallback) only after initial
 *     runEngineer, NOT after runQa / runEngineerRepair; replay fallback during
 *     repair overwrites user's existing version (V11)
 *   - "fixed": aborts before merging repair delta or saving snapshot whenever
 *     hasCurrentFiles /\ sawReplayFallback
 *)
EXTENDS Naturals

CONSTANTS Mode, MaxFixRounds

VARIABLES
  pc,
  hasCurrentFiles,
  sawReplayFallback,
  qaRounds,
  stalled,
  exhausted,
  snapshotSaved

vars == <<pc, hasCurrentFiles, sawReplayFallback, qaRounds, stalled, exhausted, snapshotSaved>>

Init ==
  /\ pc = "Engineer"
  /\ hasCurrentFiles \in BOOLEAN
  /\ sawReplayFallback = FALSE
  /\ qaRounds = 0
  /\ stalled = FALSE
  /\ exhausted = FALSE
  /\ snapshotSaved = FALSE

RunEngineer ==
  /\ pc = "Engineer"
  /\ \E replay \in BOOLEAN :
       /\ sawReplayFallback' = (sawReplayFallback \/ replay)
       /\ IF hasCurrentFiles /\ (sawReplayFallback \/ replay)
          THEN pc' = "Aborted"
          ELSE pc' = "QaLoop"
  /\ UNCHANGED <<hasCurrentFiles, qaRounds, stalled, exhausted, snapshotSaved>>

RunQaAndProbe ==
  /\ pc = "QaLoop"
  /\ \E replay \in BOOLEAN, needsRepair \in BOOLEAN, sameSig \in BOOLEAN :
       LET rf == sawReplayFallback \/ replay IN
       /\ sawReplayFallback' = rf
       /\ IF Mode = "fixed" /\ hasCurrentFiles /\ rf
          THEN /\ pc' = "Aborted"
               /\ UNCHANGED <<stalled, exhausted, snapshotSaved>>
          ELSE IF ~needsRepair
          THEN /\ snapshotSaved' = TRUE
               /\ pc' = "Done"
               /\ UNCHANGED <<stalled, exhausted>>
          ELSE IF qaRounds > 0 /\ sameSig
          THEN /\ stalled' = TRUE
               /\ exhausted' = TRUE
               /\ snapshotSaved' = TRUE
               /\ pc' = "Done"
          ELSE IF qaRounds >= MaxFixRounds
          THEN /\ exhausted' = TRUE
               /\ snapshotSaved' = TRUE
               /\ pc' = "Done"
               /\ UNCHANGED stalled
          ELSE /\ pc' = "Repair"
               /\ UNCHANGED <<stalled, exhausted, snapshotSaved>>
  /\ UNCHANGED <<hasCurrentFiles, qaRounds>>

RunRepair ==
  /\ pc = "Repair"
  /\ qaRounds' = qaRounds + 1
  /\ \E replay \in BOOLEAN :
       LET rf == sawReplayFallback \/ replay IN
       /\ sawReplayFallback' = rf
       /\ IF Mode = "fixed" /\ hasCurrentFiles /\ rf
          THEN pc' = "Aborted"
          ELSE pc' = "QaLoop"
  /\ UNCHANGED <<hasCurrentFiles, stalled, exhausted, snapshotSaved>>

Terminated ==
  /\ pc \in {"Done", "Aborted"}
  /\ UNCHANGED vars

Next == RunEngineer \/ RunQaAndProbe \/ RunRepair \/ Terminated
Spec == Init /\ [][Next]_vars

\* V11: Incremental follow-up with replay fallback must NEVER save/overwrite snapshot
Inv_NoReplayOverwriteOnFollowUp ==
  ~(hasCurrentFiles /\ sawReplayFallback /\ snapshotSaved)

\* C7: Repair rounds never exceed MaxFixRounds
Inv_BoundedFixRounds == qaRounds <= MaxFixRounds

AllInvariants == Inv_NoReplayOverwriteOnFollowUp /\ Inv_BoundedFixRounds
=============================================================================
