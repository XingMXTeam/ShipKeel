---------------------------- MODULE ParallelPool ----------------------------
(*
 * TLA+ Formal Specification of FSM 4:
 *   Concurrent Worker Pool with continueOnError = FALSE (src/runtime/parallel.ts)
 *
 * Parameter Mode \in {"buggy", "fixed"}:
 *   - "buggy": failing worker writes "aborted" to i > index without a shared
 *     aborted flag; sibling workers continue grabbing cursor and overwrite
 *     already-aborted slots (V9)
 *   - "fixed": shared aborted flag checked before cursor++; unstarted slots
 *     marked "aborted" only after all workers drain
 *)
EXTENDS Naturals

CONSTANTS Mode, Workers, NumTasks

VARIABLES
  cursor,
  aborted,
  wState,        \* [w \in Workers -> "idle" | "running" | "done"]
  wTask,         \* [w \in Workers -> 0..NumTasks]  (0 = none)
  results,       \* [i \in 1..NumTasks -> "empty" | "ok" | "fail" | "aborted"]
  startedAfterAbort,
  abortedRunningSlot

vars == <<cursor, aborted, wState, wTask, results, startedAfterAbort, abortedRunningSlot>>

Tasks == 1..NumTasks

Init ==
  /\ cursor = 1
  /\ aborted = FALSE
  /\ wState = [w \in Workers |-> "idle"]
  /\ wTask = [w \in Workers |-> 0]
  /\ results = [i \in Tasks |-> "empty"]
  /\ startedAfterAbort = FALSE
  /\ abortedRunningSlot = FALSE

PickTask(w) ==
  /\ wState[w] = "idle"
  /\ IF (Mode = "fixed" /\ aborted) \/ cursor > NumTasks
     THEN /\ wState' = [wState EXCEPT ![w] = "done"]
          /\ UNCHANGED <<cursor, aborted, wTask, results, startedAfterAbort, abortedRunningSlot>>
     ELSE /\ wTask' = [wTask EXCEPT ![w] = cursor]
          /\ wState' = [wState EXCEPT ![w] = "running"]
          /\ cursor' = cursor + 1
          /\ startedAfterAbort' = (startedAfterAbort \/ aborted)
          /\ UNCHANGED <<aborted, results, abortedRunningSlot>>

FinishTask(w) ==
  /\ wState[w] = "running"
  /\ LET idx == wTask[w] IN
     \E ok \in BOOLEAN :
       IF ok
       THEN /\ results' = [results EXCEPT ![idx] = "ok"]
            /\ wState' = [wState EXCEPT ![w] = "idle"]
            /\ wTask' = [wTask EXCEPT ![w] = 0]
            /\ UNCHANGED <<cursor, aborted, startedAfterAbort, abortedRunningSlot>>
       ELSE /\ aborted' = TRUE
            /\ wState' = [wState EXCEPT ![w] = "done"]
            /\ wTask' = [wTask EXCEPT ![w] = 0]
            /\ IF Mode = "buggy"
               THEN /\ abortedRunningSlot' =
                         (abortedRunningSlot \/ \E ow \in Workers :
                            ow # w /\ wState[ow] = "running" /\ wTask[ow] > idx)
                    /\ results' = [i \in Tasks |->
                         IF i = idx THEN "fail"
                         ELSE IF i > idx THEN "aborted"
                         ELSE results[i]]
               ELSE /\ results' = [results EXCEPT ![idx] = "fail"]
                    /\ UNCHANGED abortedRunningSlot
            /\ UNCHANGED <<cursor, startedAfterAbort>>

FinalizeFixed ==
  /\ Mode = "fixed"
  /\ \A w \in Workers : wState[w] = "done"
  /\ \E i \in Tasks : results[i] = "empty"
  /\ results' = [i \in Tasks |-> IF results[i] = "empty" THEN "aborted" ELSE results[i]]
  /\ UNCHANGED <<cursor, aborted, wState, wTask, startedAfterAbort, abortedRunningSlot>>

Terminated ==
  /\ \A w \in Workers : wState[w] = "done"
  /\ (Mode = "buggy" \/ \A i \in Tasks : results[i] # "empty")
  /\ UNCHANGED vars

Next ==
  \/ \E w \in Workers : PickTask(w) \/ FinishTask(w)
  \/ FinalizeFixed
  \/ Terminated

Spec == Init /\ [][Next]_vars

\* V9a: Once any worker triggers abort, no worker may dispatch a new task
Inv_NoDispatchAfterAbort == ~startedAfterAbort

\* V9b: Aborting must never clobber a slot currently running on another worker
Inv_NoClobberRunningSlot == ~abortedRunningSlot

\* Every task slot has a settled outcome upon termination
Inv_AllSettledOnTermination ==
  (\A w \in Workers : wState[w] = "done" /\ (Mode = "buggy" \/ \A i \in Tasks : results[i] # "empty"))
    => \A i \in Tasks : results[i] # "empty"

AllInvariants == Inv_NoDispatchAfterAbort /\ Inv_NoClobberRunningSlot
=============================================================================
