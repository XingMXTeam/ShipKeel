------------------------ MODULE OrchestratorRouting ------------------------
(*
 * TLA+ Formal Specification of FSM 1:
 *   Orchestrator + Domain/Skill Routing + Schema Gate + Acceptance/Review
 *   Source: src/orchestrator.ts, src/runtime/domain-skill.ts, src/runtime/review.ts
 *
 * Parameter Mode \in {"buggy", "fixed"}:
 *   - "buggy" models the original implementation (V1..V6)
 *   - "fixed" models the repaired implementation satisfying C2, C3, C4, C5, C6
 *)
EXTENDS Naturals

CONSTANTS Mode

VARIABLES
  pc,                \* Control state of the orchestration run
  explicitDomain,    \* "none" | "build" | "qa" | "gop"
  domain,            \* "none" | "build" | "qa" | "gop"
  skill,             \* "none" | "init" | "query" | "fix"
  routeFault,        \* TRUE if Catalog or Brain returned invalid/error output
  planValid,         \* TRUE if plan.json passed JSON Schema validation
  wrotePlatform,     \* TRUE if a write executor ran against platform
  fixHasFailure,     \* TRUE if at least one fix action failed
  execSuccess,       \* Reported execution.success
  acceptanceRan,     \* TRUE if deterministic code acceptance ran
  acceptanceOk,      \* Result of deterministic code acceptance
  reviewToolsMode,   \* "none" | "readonly" | "unrestricted"
  reviewOk,          \* Final reported review.ok
  targetExecutor     \* "none" | "build" | "qa"

vars == <<pc, explicitDomain, domain, skill, routeFault, planValid,
          wrotePlatform, fixHasFailure, execSuccess, acceptanceRan,
          acceptanceOk, reviewToolsMode, reviewOk, targetExecutor>>

TypeOK ==
  /\ pc \in {"Start", "Catalog", "Dispatch", "Brain", "InitSchema",
             "InitExec", "FixExec", "QueryExec", "Acceptance", "Review",
             "Done", "Failed"}
  /\ explicitDomain \in {"none", "build", "qa", "gop"}
  /\ domain \in {"none", "build", "qa", "gop"}
  /\ skill \in {"none", "init", "query", "fix"}
  /\ routeFault \in BOOLEAN
  /\ planValid \in BOOLEAN
  /\ wrotePlatform \in BOOLEAN
  /\ fixHasFailure \in BOOLEAN
  /\ execSuccess \in BOOLEAN
  /\ acceptanceRan \in BOOLEAN
  /\ acceptanceOk \in BOOLEAN
  /\ reviewToolsMode \in {"none", "readonly", "unrestricted"}
  /\ reviewOk \in BOOLEAN
  /\ targetExecutor \in {"none", "build", "qa"}

Init ==
  /\ pc = "Start"
  /\ explicitDomain \in {"none", "build", "qa"}
  /\ domain = "none"
  /\ skill = "none"
  /\ routeFault = FALSE
  /\ planValid = FALSE
  /\ wrotePlatform = FALSE
  /\ fixHasFailure = FALSE
  /\ execSuccess = TRUE
  /\ acceptanceRan = FALSE
  /\ acceptanceOk = TRUE
  /\ reviewToolsMode = "none"
  /\ reviewOk = TRUE
  /\ targetExecutor = "none"

\* Phase 0: Resolve domain (explicit or Catalog)
StartToCatalog ==
  /\ pc = "Start"
  /\ IF explicitDomain = "none"
     THEN /\ pc' = "Catalog"
          /\ UNCHANGED <<explicitDomain, domain, skill, routeFault, planValid,
                         wrotePlatform, fixHasFailure, execSuccess, acceptanceRan,
                         acceptanceOk, reviewToolsMode, reviewOk, targetExecutor>>
     ELSE /\ domain' = explicitDomain
          /\ pc' = "Dispatch"
          /\ UNCHANGED <<explicitDomain, skill, routeFault, planValid,
                         wrotePlatform, fixHasFailure, execSuccess, acceptanceRan,
                         acceptanceOk, reviewToolsMode, reviewOk, targetExecutor>>

CatalogResolve ==
  /\ pc = "Catalog"
  /\ \E outcome \in {"build", "qa", "invalid"} :
       IF outcome = "invalid"
       THEN /\ domain' = "qa"
            /\ routeFault' = TRUE
       ELSE /\ domain' = outcome
            /\ routeFault' = FALSE
  /\ pc' = "Dispatch"
  /\ UNCHANGED <<explicitDomain, skill, planValid, wrotePlatform, fixHasFailure,
                 execSuccess, acceptanceRan, acceptanceOk, reviewToolsMode,
                 reviewOk, targetExecutor>>

\* Phase 1: Domain dispatch
DispatchDomain ==
  /\ pc = "Dispatch"
  /\ IF domain = "qa"
     THEN /\ skill' = "query"
          /\ pc' = "QueryExec"
     ELSE /\ pc' = "Brain"
          /\ UNCHANGED skill
  /\ UNCHANGED <<explicitDomain, domain, routeFault, planValid, wrotePlatform,
                 fixHasFailure, execSuccess, acceptanceRan, acceptanceOk,
                 reviewToolsMode, reviewOk, targetExecutor>>

\* Domain-internal brain routing (V1: buggy falls back to validSkills[0] = "init"!)
BrainRoute ==
  /\ pc = "Brain"
  /\ \E outcome \in {"init", "query", "fix", "invalid"} :
       IF outcome = "invalid"
       THEN /\ routeFault' = TRUE
            /\ skill' = IF Mode = "buggy" THEN "init" ELSE "query"
            /\ pc' = IF Mode = "buggy" THEN "InitSchema" ELSE "QueryExec"
       ELSE /\ routeFault' = FALSE
            /\ skill' = outcome
            /\ pc' = IF outcome = "init" THEN "InitSchema"
                     ELSE IF outcome = "fix" THEN "FixExec"
                     ELSE "QueryExec"
  /\ UNCHANGED <<explicitDomain, domain, planValid, wrotePlatform, fixHasFailure,
                 execSuccess, acceptanceRan, acceptanceOk, reviewToolsMode,
                 reviewOk, targetExecutor>>

\* Query (read-only) execution
QueryExecute ==
  /\ pc = "QueryExec"
  /\ pc' = "Done"
  /\ UNCHANGED <<explicitDomain, domain, skill, routeFault, planValid,
                 wrotePlatform, fixHasFailure, execSuccess, acceptanceRan,
                 acceptanceOk, reviewToolsMode, reviewOk, targetExecutor>>

\* Init Phase 1: Schema check (V2: buggy swallows schema error and proceeds!)
InitSchemaCheck ==
  /\ pc = "InitSchema"
  /\ \E valid \in BOOLEAN :
       /\ planValid' = valid
       /\ IF valid
          THEN pc' = "InitExec"
          ELSE pc' = IF Mode = "buggy" THEN "InitExec" ELSE "Failed"
  /\ UNCHANGED <<explicitDomain, domain, skill, routeFault, wrotePlatform,
                 fixHasFailure, execSuccess, acceptanceRan, acceptanceOk,
                 reviewToolsMode, reviewOk, targetExecutor>>

\* Init Phase 2: Executor (V3: domain executor resolution)
InitExecute ==
  /\ pc = "InitExec"
  /\ targetExecutor' = IF Mode = "buggy" THEN "build" ELSE domain
  /\ IF targetExecutor' = "qa"
     THEN /\ pc' = "Failed"
          /\ UNCHANGED <<wrotePlatform, execSuccess>>
     ELSE /\ wrotePlatform' = TRUE
          /\ \E ok \in BOOLEAN : execSuccess' = ok
          /\ pc' = "Acceptance"
  /\ UNCHANGED <<explicitDomain, domain, skill, routeFault, planValid,
                 fixHasFailure, acceptanceRan, acceptanceOk, reviewToolsMode,
                 reviewOk>>

\* Fix execution (V4: buggy ignores tool failures and always sets execSuccess = TRUE!)
FixExecute ==
  /\ pc = "FixExec"
  /\ wrotePlatform' = TRUE
  /\ \E hadFail \in BOOLEAN :
       /\ fixHasFailure' = hadFail
       /\ execSuccess' = IF Mode = "buggy" THEN TRUE ELSE ~hadFail
  /\ pc' = "Review"
  /\ UNCHANGED <<explicitDomain, domain, skill, routeFault, planValid,
                 acceptanceRan, acceptanceOk, reviewToolsMode, reviewOk,
                 targetExecutor>>

\* Phase 3a: Deterministic code acceptance
RunAcceptance ==
  /\ pc = "Acceptance"
  /\ \E ran \in BOOLEAN, ok \in BOOLEAN :
       /\ acceptanceRan' = ran
       /\ acceptanceOk' = IF ran THEN ok ELSE FALSE
  /\ pc' = "Review"
  /\ UNCHANGED <<explicitDomain, domain, skill, routeFault, planValid,
                 wrotePlatform, fixHasFailure, execSuccess, reviewToolsMode,
                 reviewOk, targetExecutor>>

\* Phase 3b: Review (V5: buggy gives unrestricted tools; V6: buggy ignores execSuccess=FALSE)
RunReview ==
  /\ pc = "Review"
  /\ reviewToolsMode' = IF Mode = "buggy" THEN "unrestricted" ELSE "readonly"
  /\ \E llmOk \in BOOLEAN :
       LET blocked ==
             IF Mode = "buggy"
             THEN (acceptanceRan /\ ~acceptanceOk)
             ELSE ((acceptanceRan /\ ~acceptanceOk) \/ ~execSuccess)
       IN reviewOk' = IF blocked THEN FALSE ELSE llmOk
  /\ pc' = "Done"
  /\ UNCHANGED <<explicitDomain, domain, skill, routeFault, planValid,
                 wrotePlatform, fixHasFailure, execSuccess, acceptanceRan,
                 acceptanceOk, targetExecutor>>

Terminated ==
  /\ pc \in {"Done", "Failed"}
  /\ UNCHANGED vars

Next ==
  \/ StartToCatalog
  \/ CatalogResolve
  \/ DispatchDomain
  \/ BrainRoute
  \/ QueryExecute
  \/ InitSchemaCheck
  \/ InitExecute
  \/ FixExecute
  \/ RunAcceptance
  \/ RunReview
  \/ Terminated

Spec == Init /\ [][Next]_vars

\* ==================== SAFETY INVARIANTS (C2–C6) ====================

\* V1 / C5: Routing failure must never enter a write skill ("init" or "fix")
Inv_FailClosedRouting ==
  routeFault => (skill \notin {"init", "fix"} /\ ~wrotePlatform)

\* V2 / C3: Write executor for init must never run if plan failed schema check
Inv_SchemaGateBeforeExec ==
  (skill = "init" /\ wrotePlatform) => planValid

\* V3 / C5: Read-only domain "qa" must never execute writes
Inv_ReadOnlyDomainNeverWrites ==
  (domain = "qa") => ~wrotePlatform

\* V4 / C4: Fix execution cannot report success if any fix action failed
Inv_FixOutcomeHonesty ==
  (skill = "fix" /\ fixHasFailure) => ~execSuccess

\* V5 / C2+C6: Review agent must never receive unrestricted write tools
Inv_ReviewIsReadOnly ==
  reviewToolsMode # "unrestricted"

\* V6 / C4: Code acceptance failure or execution failure cannot be overturned by Review
Inv_CodeVerdictNotOverturned ==
  (pc = "Done" /\ reviewToolsMode # "none" /\ ((acceptanceRan /\ ~acceptanceOk) \/ ~execSuccess))
    => ~reviewOk

AllInvariants ==
  /\ TypeOK
  /\ Inv_FailClosedRouting
  /\ Inv_SchemaGateBeforeExec
  /\ Inv_ReadOnlyDomainNeverWrites
  /\ Inv_FixOutcomeHonesty
  /\ Inv_ReviewIsReadOnly
  /\ Inv_CodeVerdictNotOverturned
=============================================================================
