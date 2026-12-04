#!/usr/bin/env node
/**
 * Exhaustive BFS Model Checker mirroring the 5 TLA+ specifications in formal/tla/*.tla.
 *
 * Explores 100% of reachable states for each model in both Mode="buggy" (proving
 * shortest counterexample traces for V1..V10) and Mode="fixed" (proving 0 invariant
 * violations across the entire reachable state space).
 *
 * Zero external dependencies — runs offline on Node >= 20.
 */

function exploreModel(name, initStates, nextFn, invariants) {
  const visited = new Set();
  const queue = [];
  const violations = new Map();

  for (const s of initStates) {
    const key = JSON.stringify(s);
    if (!visited.has(key)) {
      visited.add(key);
      queue.push({ state: s, trace: [{ action: "Init", state: s }] });
    }
  }

  let transitions = 0;
  let head = 0;
  while (head < queue.length) {
    const { state, trace } = queue[head++];
    for (const [invName, check] of Object.entries(invariants)) {
      if (!violations.has(invName) && !check(state)) {
        violations.set(invName, trace);
      }
    }
    const nexts = nextFn(state);
    transitions += nexts.length;
    for (const { action, state: ns } of nexts) {
      const key = JSON.stringify(ns);
      if (!visited.has(key)) {
        visited.add(key);
        queue.push({ state: ns, trace: [...trace, { action, state: ns }] });
      }
    }
  }

  return { name, distinctStates: visited.size, transitions, violations };
}

// ─── 1. OrchestratorRouting.tla (V1–V6) ──────────────────────────────────────
function checkOrchestratorRouting(mode) {
  const inits = ["none", "build", "qa"].map((explicitDomain) => ({
    pc: "Start",
    explicitDomain,
    domain: "none",
    skill: "none",
    routeFault: false,
    planValid: false,
    wrotePlatform: false,
    fixHasFailure: false,
    execSuccess: true,
    acceptanceRan: false,
    acceptanceOk: true,
    reviewToolsMode: "none",
    reviewOk: true,
    targetExecutor: "none",
  }));

  const next = (s) => {
    const out = [];
    if (s.pc === "Start") {
      if (s.explicitDomain === "none") out.push({ action: "StartToCatalog", state: { ...s, pc: "Catalog" } });
      else out.push({ action: "StartToDispatch", state: { ...s, domain: s.explicitDomain, pc: "Dispatch" } });
    } else if (s.pc === "Catalog") {
      for (const outcome of ["build", "qa", "invalid"]) {
        out.push({
          action: `CatalogResolve(${outcome})`,
          state: { ...s, domain: outcome === "invalid" ? "qa" : outcome, routeFault: outcome === "invalid", pc: "Dispatch" },
        });
      }
    } else if (s.pc === "Dispatch") {
      if (s.domain === "qa") out.push({ action: "Dispatch(qa->query)", state: { ...s, skill: "query", pc: "QueryExec" } });
      else out.push({ action: "Dispatch(build->Brain)", state: { ...s, pc: "Brain" } });
    } else if (s.pc === "Brain") {
      for (const outcome of ["init", "query", "fix", "invalid"]) {
        if (outcome === "invalid") {
          out.push({
            action: "BrainRoute(invalid)",
            state: {
              ...s,
              routeFault: true,
              skill: mode === "buggy" ? "init" : "query",
              pc: mode === "buggy" ? "InitSchema" : "QueryExec",
            },
          });
        } else {
          out.push({
            action: `BrainRoute(${outcome})`,
            state: {
              ...s,
              routeFault: false,
              skill: outcome,
              pc: outcome === "init" ? "InitSchema" : outcome === "fix" ? "FixExec" : "QueryExec",
            },
          });
        }
      }
    } else if (s.pc === "QueryExec") {
      out.push({ action: "QueryExecute", state: { ...s, pc: "Done" } });
    } else if (s.pc === "InitSchema") {
      for (const valid of [true, false]) {
        out.push({
          action: `InitSchemaCheck(${valid})`,
          state: {
            ...s,
            planValid: valid,
            pc: valid ? "InitExec" : mode === "buggy" ? "InitExec" : "Failed",
          },
        });
      }
    } else if (s.pc === "InitExec") {
      const targetExecutor = mode === "buggy" ? "build" : s.domain;
      if (targetExecutor === "qa") {
        out.push({ action: "InitExecute(qa_rejected)", state: { ...s, targetExecutor, pc: "Failed" } });
      } else {
        for (const ok of [true, false]) {
          out.push({
            action: `InitExecute(ok=${ok})`,
            state: { ...s, targetExecutor, wrotePlatform: true, execSuccess: ok, pc: "Acceptance" },
          });
        }
      }
    } else if (s.pc === "FixExec") {
      for (const hadFail of [true, false]) {
        out.push({
          action: `FixExecute(hadFail=${hadFail})`,
          state: {
            ...s,
            wrotePlatform: true,
            fixHasFailure: hadFail,
            execSuccess: mode === "buggy" ? true : !hadFail,
            pc: "Review",
          },
        });
      }
    } else if (s.pc === "Acceptance") {
      for (const ran of [true, false]) {
        for (const ok of [true, false]) {
          out.push({
            action: `RunAcceptance(ran=${ran},ok=${ok})`,
            state: { ...s, acceptanceRan: ran, acceptanceOk: ran ? ok : false, pc: "Review" },
          });
        }
      }
    } else if (s.pc === "Review") {
      const reviewToolsMode = mode === "buggy" ? "unrestricted" : "readonly";
      for (const llmOk of [true, false]) {
        const blocked =
          mode === "buggy"
            ? s.acceptanceRan && !s.acceptanceOk
            : (s.acceptanceRan && !s.acceptanceOk) || !s.execSuccess;
        out.push({
          action: `RunReview(llmOk=${llmOk})`,
          state: { ...s, reviewToolsMode, reviewOk: blocked ? false : llmOk, pc: "Done" },
        });
      }
    }
    return out;
  };

  const invariants = {
    "Inv_FailClosedRouting (V1/C5)": (s) => !s.routeFault || (s.skill !== "init" && s.skill !== "fix" && !s.wrotePlatform),
    "Inv_SchemaGateBeforeExec (V2/C3)": (s) => !(s.skill === "init" && s.wrotePlatform) || s.planValid,
    "Inv_ReadOnlyDomainNeverWrites (V3/C5)": (s) => s.domain !== "qa" || !s.wrotePlatform,
    "Inv_FixOutcomeHonesty (V4/C4)": (s) => !(s.skill === "fix" && s.fixHasFailure) || !s.execSuccess,
    "Inv_ReviewIsReadOnly (V5/C2+C6)": (s) => s.reviewToolsMode !== "unrestricted",
    "Inv_CodeVerdictNotOverturned (V6/C4)": (s) =>
      !(s.pc === "Done" && s.reviewToolsMode !== "none" && ((s.acceptanceRan && !s.acceptanceOk) || !s.execSuccess)) ||
      !s.reviewOk,
  };

  return exploreModel(`OrchestratorRouting[${mode}]`, inits, next, invariants);
}

// ─── 2. SessionAllowlist.tla (V7) ────────────────────────────────────────────
function checkSessionAllowlist(mode, maxRounds = 3) {
  const inits = ["empty", "readonly"].map((allowlistSpec) => ({
    pc: "Start",
    allowlistSpec,
    rounds: 0,
    llmCalls: 0,
    executedWrite: false,
  }));

  const next = (s) => {
    if (s.pc !== "Start") return [];
    if (s.rounds + 1 > maxRounds) return [{ action: "MaxRoundsStop", state: { ...s, pc: "Done" } }];
    const out = [];
    for (const action of ["text_only", "call_read", "call_write"]) {
      if (action === "text_only") {
        out.push({ action: "Llm(text_only)", state: { ...s, rounds: s.rounds + 1, llmCalls: s.llmCalls + 1, pc: "Done" } });
      } else if (action === "call_write") {
        const writePermitted = mode === "buggy" ? s.allowlistSpec === "empty" : false;
        out.push({
          action: "Llm(call_write)",
          state: { ...s, rounds: s.rounds + 1, llmCalls: s.llmCalls + 1, executedWrite: s.executedWrite || writePermitted },
        });
      } else {
        out.push({ action: "Llm(call_read)", state: { ...s, rounds: s.rounds + 1, llmCalls: s.llmCalls + 1 } });
      }
    }
    return out;
  };

  return exploreModel(`SessionAllowlist[${mode}]`, inits, next, {
    "Inv_AllowlistNeverFailsOpen (V7/C2)": (s) => !s.executedWrite,
    "Inv_BoundedRounds (C7)": (s) => s.llmCalls <= maxRounds,
  });
}

// ─── 3. PipelineEngine.tla (V8) ──────────────────────────────────────────────
function checkPipelineEngine(mode, maxRetries = 2) {
  const inits = ["WhenEval", "ForeachStart", "RetryStart"].map((pc) => ({
    pipelineStatus: "running",
    stepStatus: "none",
    attempts: 0,
    pc,
  }));

  const next = (s) => {
    const out = [];
    if (s.pc === "WhenEval") {
      out.push({ action: "When(false)", state: { ...s, stepStatus: "skipped", pipelineStatus: "done", pc: "End" } });
      out.push({
        action: "When(expr_err)",
        state: { ...s, stepStatus: mode === "buggy" ? "none" : "failed", pipelineStatus: "failed", pc: "End" },
      });
      out.push({ action: "When(true)", state: { ...s, pc: "RetryStart" } });
    } else if (s.pc === "ForeachStart") {
      out.push({ action: "StartForeach", state: { ...s, stepStatus: "running", pc: "ForeachResolve" } });
    } else if (s.pc === "ForeachResolve") {
      out.push({ action: "Foreach(array_ok)", state: { ...s, stepStatus: "done", pipelineStatus: "done", pc: "End" } });
      out.push({ action: "Foreach(not_array)", state: { ...s, stepStatus: "failed", pipelineStatus: "failed", pc: "End" } });
      out.push({
        action: "Foreach(expr_err)",
        state: { ...s, stepStatus: mode === "buggy" ? "running" : "failed", pipelineStatus: "failed", pc: "End" },
      });
    } else if (s.pc === "RetryStart") {
      const att = s.attempts + 1;
      out.push({ action: "Attempt(ok)", state: { ...s, attempts: att, stepStatus: "done", pipelineStatus: "done", pc: "End" } });
      out.push({ action: "Attempt(fatal_err)", state: { ...s, attempts: att, stepStatus: "failed", pipelineStatus: "failed", pc: "End" } });
      if (att >= 1 + maxRetries) {
        out.push({ action: "Attempt(exhausted)", state: { ...s, attempts: att, stepStatus: "failed", pipelineStatus: "failed", pc: "End" } });
      } else {
        out.push({ action: "Attempt(transient_retry)", state: { ...s, attempts: att, stepStatus: "running", pc: "RetryStart" } });
      }
    }
    return out;
  };

  return exploreModel(`PipelineEngine[${mode}]`, inits, next, {
    "Inv_NoStuckRunningStep (V8/C9)": (s) =>
      !(s.pipelineStatus === "done" || s.pipelineStatus === "failed") || s.stepStatus !== "running",
    "Inv_BoundedAttempts (C7)": (s) => s.attempts <= 1 + maxRetries,
  });
}

// ─── 4. ParallelPool.tla (V9) ────────────────────────────────────────────────
function checkParallelPool(mode, workers = ["w1", "w2"], numTasks = 3) {
  const init = {
    cursor: 1,
    aborted: false,
    wState: Object.fromEntries(workers.map((w) => [w, "idle"])),
    wTask: Object.fromEntries(workers.map((w) => [w, 0])),
    results: Array(numTasks).fill("empty"),
    startedAfterAbort: false,
    abortedRunningSlot: false,
  };

  const next = (s) => {
    const out = [];
    for (const w of workers) {
      if (s.wState[w] === "idle") {
        if ((mode === "fixed" && s.aborted) || s.cursor > numTasks) {
          out.push({ action: `Stop(${w})`, state: { ...s, wState: { ...s.wState, [w]: "done" } } });
        } else {
          out.push({
            action: `Pick(${w}->task${s.cursor})`,
            state: {
              ...s,
              cursor: s.cursor + 1,
              wState: { ...s.wState, [w]: "running" },
              wTask: { ...s.wTask, [w]: s.cursor },
              startedAfterAbort: s.startedAfterAbort || s.aborted,
            },
          });
        }
      } else if (s.wState[w] === "running") {
        const idx = s.wTask[w];
        const okRes = [...s.results];
        okRes[idx - 1] = "ok";
        out.push({
          action: `FinishOk(${w},task${idx})`,
          state: {
            ...s,
            results: okRes,
            wState: { ...s.wState, [w]: "idle" },
            wTask: { ...s.wTask, [w]: 0 },
          },
        });
        const failRes = [...s.results];
        let clobbered = s.abortedRunningSlot;
        if (mode === "buggy") {
          for (const ow of workers) {
            if (ow !== w && s.wState[ow] === "running" && s.wTask[ow] > idx) clobbered = true;
          }
          for (let i = 1; i <= numTasks; i++) {
            if (i === idx) failRes[i - 1] = "fail";
            else if (i > idx) failRes[i - 1] = "aborted";
          }
        } else {
          failRes[idx - 1] = "fail";
        }
        out.push({
          action: `FinishFail(${w},task${idx})`,
          state: {
            ...s,
            aborted: true,
            results: failRes,
            abortedRunningSlot: clobbered,
            wState: { ...s.wState, [w]: "done" },
            wTask: { ...s.wTask, [w]: 0 },
          },
        });
      }
    }
    if (mode === "fixed" && workers.every((w) => s.wState[w] === "done") && s.results.includes("empty")) {
      out.push({
        action: "FinalizeFixed",
        state: { ...s, results: s.results.map((r) => (r === "empty" ? "aborted" : r)) },
      });
    }
    return out;
  };

  return exploreModel(`ParallelPool[${mode}]`, [init], next, {
    "Inv_NoDispatchAfterAbort (V9a)": (s) => !s.startedAfterAbort,
    "Inv_NoClobberRunningSlot (V9b)": (s) => !s.abortedRunningSlot,
  });
}

// ─── 5. McpSession.tla (V10) ─────────────────────────────────────────────────
function checkMcpSession(mode, callers = ["c1", "c2"]) {
  const init = {
    initialized: true,
    sessionId: 1,
    initInFlight: 0,
    cState: Object.fromEntries(callers.map((c) => [c, "ready"])),
    calledUninitialized: false,
    concurrentInitRace: false,
  };

  const next = (s) => {
    const out = [];
    for (const c of callers) {
      if (s.cState[c] === "ready") {
        if (!s.initialized && mode === "fixed") {
          out.push({ action: `RequireInit(${c})`, state: { ...s, cState: { ...s.cState, [c]: "reinit" } } });
        } else {
          const cu = s.calledUninitialized || !s.initialized;
          out.push({ action: `SendCallOk(${c})`, state: { ...s, calledUninitialized: cu, cState: { ...s.cState, [c]: "done" } } });
          out.push({ action: `SendCall500(${c})`, state: { ...s, calledUninitialized: cu, cState: { ...s.cState, [c]: "reinit" } } });
        }
      } else if (s.cState[c] === "reinit") {
        if (mode === "fixed" && s.initInFlight > 0) {
          out.push({
            action: `CoalesceReInit(${c})`,
            state: { ...s, cState: { ...s.cState, [c]: "initializing" } },
          });
        } else {
          out.push({
            action: `StartReInit(${c})`,
            state: {
              ...s,
              concurrentInitRace: s.concurrentInitRace || s.initInFlight > 0,
              initInFlight: s.initInFlight + 1,
              initialized: false,
              sessionId: 0,
              cState: { ...s.cState, [c]: "initializing" },
            },
          });
        }
      } else if (s.cState[c] === "initializing" && s.initInFlight > 0) {
        const nextOkState =
          mode === "fixed"
            ? Object.fromEntries(callers.map((x) => [x, s.cState[x] === "initializing" ? "ready" : s.cState[x]]))
            : { ...s.cState, [c]: "ready" };
        const nextFailState =
          mode === "fixed"
            ? Object.fromEntries(callers.map((x) => [x, s.cState[x] === "initializing" ? "done" : s.cState[x]]))
            : { ...s.cState, [c]: "ready" };
        out.push({
          action: `FinishReInitOk(${c})`,
          state: {
            ...s,
            initInFlight: mode === "fixed" ? 0 : s.initInFlight - 1,
            initialized: true,
            sessionId: 2,
            cState: nextOkState,
          },
        });
        out.push({
          action: `FinishReInitFail(${c})`,
          state: {
            ...s,
            initInFlight: mode === "fixed" ? 0 : s.initInFlight - 1,
            initialized: false,
            sessionId: 0,
            cState: nextFailState,
          },
        });
      }
    }
    return out;
  };

  return exploreModel(`McpSession[${mode}]`, [init], next, {
    "Inv_SingleFlightInit (V10a)": (s) => !s.concurrentInitRace,
    "Inv_NoUninitializedCall (V10b)": (s) => !s.calledUninitialized,
  });
}

// ─── 6. GenerateVerifyRepair.tla (V11) ───────────────────────────────────────
function checkGenerateVerifyRepair(mode, maxFixRounds = 3) {
  const inits = [true, false].map((hasCurrentFiles) => ({
    pc: "Engineer",
    hasCurrentFiles,
    sawReplayFallback: false,
    qaRounds: 0,
    stalled: false,
    exhausted: false,
    snapshotSaved: false,
  }));

  const next = (s) => {
    const out = [];
    if (s.pc === "Engineer") {
      for (const replay of [false, true]) {
        const rf = s.sawReplayFallback || replay;
        out.push({
          action: `RunEngineer(replay=${replay})`,
          state: { ...s, sawReplayFallback: rf, pc: s.hasCurrentFiles && rf ? "Aborted" : "QaLoop" },
        });
      }
    } else if (s.pc === "QaLoop") {
      for (const replay of [false, true]) {
        for (const needsRepair of [false, true]) {
          for (const sameSig of [false, true]) {
            const rf = s.sawReplayFallback || replay;
            if (mode === "fixed" && s.hasCurrentFiles && rf) {
              out.push({ action: `RunQa(replay=${replay}->abort)`, state: { ...s, sawReplayFallback: rf, pc: "Aborted" } });
            } else if (!needsRepair) {
              out.push({
                action: `RunQa(pass,replay=${replay})`,
                state: { ...s, sawReplayFallback: rf, snapshotSaved: true, pc: "Done" },
              });
            } else if (s.qaRounds > 0 && sameSig) {
              out.push({
                action: `RunQa(stalled,replay=${replay})`,
                state: { ...s, sawReplayFallback: rf, stalled: true, exhausted: true, snapshotSaved: true, pc: "Done" },
              });
            } else if (s.qaRounds >= maxFixRounds) {
              out.push({
                action: `RunQa(exhausted,replay=${replay})`,
                state: { ...s, sawReplayFallback: rf, exhausted: true, snapshotSaved: true, pc: "Done" },
              });
            } else {
              out.push({
                action: `RunQa(fail->repair,replay=${replay})`,
                state: { ...s, sawReplayFallback: rf, pc: "Repair" },
              });
            }
          }
        }
      }
    } else if (s.pc === "Repair") {
      for (const replay of [false, true]) {
        const rf = s.sawReplayFallback || replay;
        out.push({
          action: `RunRepair(replay=${replay})`,
          state: {
            ...s,
            qaRounds: s.qaRounds + 1,
            sawReplayFallback: rf,
            pc: mode === "fixed" && s.hasCurrentFiles && rf ? "Aborted" : "QaLoop",
          },
        });
      }
    }
    return out;
  };

  return exploreModel(`GenerateVerifyRepair[${mode}]`, inits, next, {
    "Inv_NoReplayOverwriteOnFollowUp (V11/C8)": (s) => !(s.hasCurrentFiles && s.sawReplayFallback && s.snapshotSaved),
    "Inv_BoundedFixRounds (C7)": (s) => s.qaRounds <= maxFixRounds,
  });
}

// ─── 7. DurableFinanceGraph.tla (L3 Verification) ────────────────────────────
function checkDurableFinanceGraph(_mode, maxReworkRounds = 3) {
  const init = {
    pc: "Analyst",
    reconcilePass: false,
    stalled: false,
    reworkRounds: 0,
    assistantUsed: false,
    commitApproved: false,
    groundTruthWritten: false,
  };

  const next = (s) => {
    const out = [];
    if (s.pc === "Analyst") {
      out.push({ action: "RunAnalyst", state: { ...s, pc: "Compute" } });
    } else if (s.pc === "Compute") {
      for (const pass of [false, true]) {
        for (const sameSig of [false, true]) {
          const st = !pass && s.reworkRounds > 0 && sameSig;
          const rr = pass ? s.reworkRounds : s.reworkRounds + 1;
          const stopRework = st || rr >= maxReworkRounds;
          const pc = pass
            ? "ApproveCommit"
            : stopRework && !s.assistantUsed
              ? "ApproveEscalate"
              : stopRework
                ? "EndFailed"
                : "Analyst";
          out.push({
            action: `RunCompute(pass=${pass},stalled=${st}->${pc})`,
            state: { ...s, reconcilePass: pass, stalled: st, reworkRounds: rr, pc },
          });
        }
      }
    } else if (s.pc === "ApproveCommit") {
      for (const approved of [false, true]) {
        out.push({
          action: `ApproveCommit(${approved})`,
          state: { ...s, commitApproved: approved, groundTruthWritten: approved, pc: approved ? "Committed" : "CommitRejected" },
        });
      }
    } else if (s.pc === "ApproveEscalate") {
      for (const approved of [false, true]) {
        out.push({ action: `ApproveEscalate(${approved})`, state: { ...s, pc: approved ? "Assistant" : "EscalateRejected" } });
      }
    } else if (s.pc === "Assistant") {
      out.push({ action: "RunAssistant", state: { ...s, assistantUsed: true, pc: "ApproveApply" } });
    } else if (s.pc === "ApproveApply") {
      for (const approved of [false, true]) {
        out.push({ action: `ApproveApply(${approved})`, state: { ...s, pc: approved ? "Apply" : "ApplyRejected" } });
      }
    } else if (s.pc === "Apply") {
      out.push({ action: "RunApply", state: { ...s, pc: "Compute" } });
    }
    return out;
  };

  return exploreModel(`DurableFinanceGraph[verified]`, [init], next, {
    "Inv_GroundTruthRequiresReconcileAndApproval (C4+C10)": (s) =>
      !s.groundTruthWritten || (s.reconcilePass && s.commitApproved),
    "Inv_BoundedRework (C7)": (s) => s.reworkRounds <= maxReworkRounds + 1,
  });
}

// ─── Main Runner ─────────────────────────────────────────────────────────────
const models = [
  checkOrchestratorRouting,
  checkSessionAllowlist,
  checkPipelineEngine,
  checkParallelPool,
  checkMcpSession,
  checkGenerateVerifyRepair,
  checkDurableFinanceGraph,
];

let failed = false;
console.log("=== TLA+ Exhaustive State-Space Verification ===\n");

for (const runModel of models) {
  const buggy = runModel("buggy");
  const fixed = runModel("fixed");

  console.log(`■ ${buggy.name}: ${buggy.distinctStates} distinct states, ${buggy.transitions} transitions`);
  for (const [inv, trace] of buggy.violations) {
    console.log(`  ❌ COUNTEREXAMPLE for ${inv}: ${trace.map((t) => t.action).join(" → ")}`);
  }

  console.log(`■ ${fixed.name}: ${fixed.distinctStates} distinct states, ${fixed.transitions} transitions`);
  if (fixed.violations.size === 0) {
    console.log(`  ✅ ALL INVARIANTS VERIFIED (0 violations)`);
  } else {
    failed = true;
    for (const [inv, trace] of fixed.violations) {
      console.log(`  ❌ UNEXPECTED VIOLATION in fixed mode for ${inv}: ${trace.map((t) => t.action).join(" → ")}`);
    }
  }
  console.log();
}

if (failed) process.exit(1);
