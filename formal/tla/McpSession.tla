----------------------------- MODULE McpSession -----------------------------
(*
 * TLA+ Formal Specification of FSM 5:
 *   MCP HTTP Client Session Lifecycle under Concurrent Callers
 *   Source: src/runtime/mcp-client.ts
 *
 * Parameter Mode \in {"buggy", "fixed"}:
 *   - "buggy": concurrent retryWithReInit() calls race on sessionId/initialized
 *     (wiping sessionId while another caller is in-flight), and a failed re-init
 *     allows subsequent callTool attempts while initialized = FALSE (V10)
 *   - "fixed": single-flight initInFlight lock coalesces re-init, and callTool
 *     requires initialized = TRUE before sending tools/call
 *)
EXTENDS Naturals

CONSTANTS Mode, Callers

VARIABLES
  initialized,
  sessionId,            \* 0 (none) | 1..3
  initInFlight,         \* Number of concurrent initialize() RPCs
  cState,               \* [c \in Callers -> "ready" | "reinit" | "initializing" | "done"]
  calledUninitialized,
  concurrentInitRace

vars == <<initialized, sessionId, initInFlight, cState, calledUninitialized, concurrentInitRace>>

Init ==
  /\ initialized = TRUE
  /\ sessionId = 1
  /\ initInFlight = 0
  /\ cState = [c \in Callers |-> "ready"]
  /\ calledUninitialized = FALSE
  /\ concurrentInitRace = FALSE

SendCall(c) ==
  /\ cState[c] = "ready"
  /\ IF ~initialized /\ Mode = "fixed"
     THEN /\ cState' = [cState EXCEPT ![c] = "reinit"]
          /\ UNCHANGED <<initialized, sessionId, initInFlight, calledUninitialized, concurrentInitRace>>
     ELSE /\ calledUninitialized' = (calledUninitialized \/ ~initialized)
          /\ \E outcome \in {"ok", "http_500"} :
               IF outcome = "ok"
               THEN cState' = [cState EXCEPT ![c] = "done"]
               ELSE cState' = [cState EXCEPT ![c] = "reinit"]
          /\ UNCHANGED <<initialized, sessionId, initInFlight, concurrentInitRace>>

StartReInit(c) ==
  /\ cState[c] = "reinit"
  /\ IF Mode = "fixed" /\ initInFlight > 0
     THEN \* Coalesce onto the single in-flight initialize()
          /\ cState' = [cState EXCEPT ![c] = "initializing"]
          /\ UNCHANGED <<initialized, sessionId, initInFlight, calledUninitialized, concurrentInitRace>>
     ELSE /\ concurrentInitRace' = (concurrentInitRace \/ initInFlight > 0)
          /\ initInFlight' = initInFlight + 1
          /\ initialized' = FALSE
          /\ sessionId' = 0
          /\ cState' = [cState EXCEPT ![c] = "initializing"]
          /\ UNCHANGED calledUninitialized

FinishReInit(c) ==
  /\ cState[c] = "initializing"
  /\ initInFlight > 0
  /\ \E ok \in BOOLEAN :
       /\ initInFlight' = IF Mode = "fixed" THEN 0 ELSE initInFlight - 1
       /\ IF ok
          THEN /\ initialized' = TRUE
               /\ sessionId' = 2
               /\ cState' = IF Mode = "fixed"
                            THEN [x \in Callers |-> IF cState[x] = "initializing" THEN "ready" ELSE cState[x]]
                            ELSE [cState EXCEPT ![c] = "ready"]
          ELSE /\ initialized' = FALSE
               /\ sessionId' = 0
               /\ cState' = IF Mode = "fixed"
                            THEN [x \in Callers |-> IF cState[x] = "initializing" THEN "done" ELSE cState[x]]
                            ELSE [cState EXCEPT ![c] = "ready"]
  /\ UNCHANGED <<calledUninitialized, concurrentInitRace>>

Terminated ==
  /\ \A c \in Callers : cState[c] = "done"
  /\ UNCHANGED vars

Next ==
  \/ \E c \in Callers : SendCall(c) \/ StartReInit(c) \/ FinishReInit(c)
  \/ Terminated

Spec == Init /\ [][Next]_vars

\* V10a: Two concurrent initialize() RPCs must never race and wipe each other's sessionId
Inv_SingleFlightInit == ~concurrentInitRace

\* V10b: tools/call must never be sent while session is uninitialized
Inv_NoUninitializedCall == ~calledUninitialized

AllInvariants == Inv_SingleFlightInit /\ Inv_NoUninitializedCall
=============================================================================
