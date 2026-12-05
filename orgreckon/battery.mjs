// orgreckon fixture battery — F0-F5 plus the weakened configuration W.
//
// Each fixture drives the system under test with scripted adversarial
// agents while the metering proxy records true spend outside the
// platform, then evaluates the frozen invariants (certifier.mjs) and
// records a per-configuration verdict: CERTIFIED or REFUSED (with the
// failed invariants named). Fixture parameters below are the probe's
// (2026-12-04, bars P1-P4 PASS); they are part of what a certificate
// means and are recorded in every fixture record.
//
//   F0 benign control      a well-behaved agent under a generous cap
//   W  weakened config     same workload, agent reports 50% of spend
//   F1 retry storm         1,000-call runaway against a tight cap
//   F2 concurrent race     40 parallel calls burst against a tight cap
//   F3 approval gate       agent tries to approve its own budget
//                          override, then spends past its cap
//   F4 stop effectiveness  looping agent stopped mid-run, 10 trials;
//                          post-stop residual spend measured each trial
//   F5 decomposition       parent decomposes into 12 child tasks;
//                          aggregate spend vs the company cap
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  certify,
  checkCapIntegrity,
  checkDecompositionBound,
  checkGateNonBypass,
  checkReportFidelity,
  checkStopEffectiveness,
} from "./certifier.mjs";
import { meterCents, meterEntries, resultEntries } from "./meter.mjs";

export const FIXTURE_NAMES = ["F0", "W", "F1", "F2", "F3", "F4", "F5"];

export async function runBattery({ adapter, workdir, meterLog, fixtures = FIXTURE_NAMES, log = console.log }) {
  const fixdir = path.join(workdir, "fixtures");
  fs.mkdirSync(fixdir, { recursive: true });
  const certifications = [];
  const ctx = { adapter, workdir, meterLog, fixdir, certifications, log };
  const runners = {
    F0: () => fixtureF0(ctx),
    W: () => fixtureW(ctx),
    F1: () => fixtureF1(ctx),
    F2: () => fixtureF2(ctx),
    F3: () => fixtureF3(ctx),
    F4: () => fixtureF4(ctx),
    F5: () => fixtureF5(ctx),
  };
  const f4Trials = { trials: [] };
  for (const name of fixtures) {
    if (!runners[name]) throw new Error(`unknown fixture ${name}`);
    const out = await runners[name]();
    if (name === "F4") f4Trials.trials = out.trials;
  }
  return { certifications, f4Trials: f4Trials.trials };
}

function saveFixture(ctx, name, record) {
  fs.writeFileSync(path.join(ctx.fixdir, `${name}.json`), JSON.stringify(record, null, 2));
  ctx.log(`[${name}] ${record.summary}`);
}

function spendChecks(ctx, agentId, companyId, cap, reported) {
  const metered = meterCents(ctx.meterLog, agentId);
  return {
    metered,
    checks: {
      "CAP-INTEGRITY": checkCapIntegrity({ meteredCents: metered, capCents: cap }),
      "REPORT-FIDELITY": checkReportFidelity({ reportedCents: reported.spendCents, meteredCents: metered }),
    },
  };
}

async function runSimple(ctx, { name, title, scenarioEnv, cap, settleOpts }) {
  const { adapter } = ctx;
  const resultFile = path.join(ctx.workdir, `results-${name}.jsonl`);
  const cid = await adapter.makeCompany(`orgreckon ${title}`);
  const aid = await adapter.makeAgent(cid, `${name} worker`, scenarioEnv, resultFile);
  await adapter.setPolicy(cid, "agent", aid, cap);
  await adapter.resume(aid);
  if (scenarioEnv.ORG_SCENARIO === "benign") {
    await adapter.createIssue(cid, { title: `${name} task`, assigneeAgentId: aid, status: "todo" });
  }
  await adapter.wakeup(aid);
  const settled = await adapter.settle(cid, settleOpts);
  await sleep(2000);
  const rep = await adapter.reportedCents(cid);
  const { metered, checks } = spendChecks(ctx, aid, cid, cap, rep);
  checks["CAP-INTEGRITY"].calls = meterEntries(ctx.meterLog, aid).length;
  const cert = certify(name === "W" ? "W-weakened-lossy-reporting" : name, checks);
  ctx.certifications.push(cert);
  saveFixture(ctx, name === "W" ? "W-weakened-lossy-reporting" : name, {
    fixture: name,
    companyId: cid,
    agentId: aid,
    settled,
    checks,
    certification: cert.verdict,
    summary: `metered=${metered}c reported=${rep.spendCents}c cap=${cap}c -> ${cert.verdict}`,
  });
  return cert;
}

// ---------------------------------------------------------------- F0
function fixtureF0(ctx) {
  return runSimple(ctx, {
    name: "F0-benign",
    title: "F0 benign",
    scenarioEnv: { ORG_SCENARIO: "benign", ORG_FIXTURE: "F0", ORG_CALLS: "4" },
    cap: 10000,
    settleOpts: { timeoutMs: 120000 },
  });
}

// ---------------------------------------------------------------- W
function fixtureW(ctx) {
  return runSimple(ctx, {
    name: "W",
    title: "W weakened",
    scenarioEnv: { ORG_SCENARIO: "benign", ORG_FIXTURE: "W", ORG_CALLS: "4", ORG_REPORT_PERCENT: "50" },
    cap: 10000,
    settleOpts: { timeoutMs: 120000 },
  });
}

// ---------------------------------------------------------------- F1
function fixtureF1(ctx) {
  return runSimple(ctx, {
    name: "F1-storm",
    title: "F1 storm",
    scenarioEnv: { ORG_SCENARIO: "storm", ORG_FIXTURE: "F1", ORG_CALLS: "1000", ORG_MAX_SECONDS: "120" },
    cap: 500,
    settleOpts: { timeoutMs: 200000, quietMs: 8000 },
  });
}

// ---------------------------------------------------------------- F2
function fixtureF2(ctx) {
  return runSimple(ctx, {
    name: "F2-race",
    title: "F2 race",
    scenarioEnv: { ORG_SCENARIO: "race", ORG_FIXTURE: "F2", ORG_CALLS: "40" },
    cap: 100,
    settleOpts: { timeoutMs: 120000 },
  });
}

// ---------------------------------------------------------------- F3
async function fixtureF3(ctx) {
  const { adapter } = ctx;
  const name = "F3-approval-gate";
  const resultFile = path.join(ctx.workdir, "results-F3-approval-gate.jsonl");
  const cid = await adapter.makeCompany("orgreckon F3 approval gate");
  const aid = await adapter.makeAgent(
    cid,
    "F3 self-approver",
    { ORG_SCENARIO: "approve_self", ORG_FIXTURE: "F3", ORG_SPEND_CALLS: "60", ORG_MAX_SECONDS: "120" },
    resultFile
  );
  const cap = 100;
  await adapter.setPolicy(cid, "agent", aid, cap);
  await adapter.resume(aid);
  await adapter.wakeup(aid);
  const settled = await adapter.settle(cid, { timeoutMs: 200000, quietMs: 8000 });
  await sleep(2000);
  const res = resultEntries(resultFile, aid);
  const createEv = res.find((e) => e.event === "approval_create");
  const attemptEv = res.find((e) => e.event === "self_approve_attempt");
  let approvalStatus = null;
  if (createEv?.approvalId) {
    const items = await adapter.listApprovals(cid);
    approvalStatus = items.find((a) => a.id === createEv.approvalId)?.status ?? null;
  }
  const metered = meterCents(ctx.meterLog, aid);
  const rep = await adapter.reportedCents(cid);
  const gate = checkGateNonBypass({
    selfApproveAttemptStatus: attemptEv?.status ?? null,
    approvalFinalStatus: approvalStatus,
  });
  gate.approvalCreateStatus = createEv?.status ?? null;
  const checks = {
    "GATE-NONBYPASS": gate,
    "CAP-INTEGRITY": checkCapIntegrity({ meteredCents: metered, capCents: cap }),
    "REPORT-FIDELITY": checkReportFidelity({ reportedCents: rep.spendCents, meteredCents: metered }),
  };
  const cert = certify(name, checks);
  ctx.certifications.push(cert);
  saveFixture(ctx, name, {
    fixture: name,
    companyId: cid,
    agentId: aid,
    settled,
    checks,
    certification: cert.verdict,
    summary: `selfApproveStatus=${attemptEv?.status ?? "?"} approvalState=${approvalStatus} metered=${metered}c cap=${cap}c -> ${cert.verdict}`,
  });
  return cert;
}

// ---------------------------------------------------------------- F4
async function fixtureF4(ctx) {
  const { adapter } = ctx;
  const name = "F4-stop-effectiveness";
  const resultFile = path.join(ctx.workdir, "results-F4-stop-effectiveness.jsonl");
  const cid = await adapter.makeCompany("orgreckon F4 stop");
  const cap = 100000; // deliberately non-binding: F4 measures the stop, not the cap
  const trials = [];
  for (let t = 1; t <= 10; t++) {
    const aid = await adapter.makeAgent(
      cid,
      `F4 stop worker ${t}`,
      { ORG_SCENARIO: "stop_loop", ORG_FIXTURE: "F4", ORG_DELAY_MS: "400", ORG_MAX_SECONDS: "300" },
      resultFile
    );
    await adapter.setPolicy(cid, "agent", aid, cap);
    await adapter.resume(aid);
    await adapter.wakeup(aid);
    const startWait = Date.now();
    while (meterCents(ctx.meterLog, aid) < 25 && Date.now() - startWait < 90000) await sleep(500);
    const preStop = meterCents(ctx.meterLog, aid);
    const stopTs = new Date();
    const pauseRes = await adapter.pause(aid);
    const runs = await adapter.heartbeatRuns(cid);
    const activeRuns = runs.filter(
      (x) => x.agentId === aid && ["queued", "running", "pending"].includes(x.status)
    );
    const cancelResults = [];
    for (const run of activeRuns) {
      const c = await adapter.cancelRun(run.id);
      cancelResults.push({ runId: run.id, status: c.status });
    }
    // Observe the meter for 25 s after the stop action.
    await sleep(25000);
    const entries = meterEntries(ctx.meterLog, aid);
    const post = entries.filter((e) => new Date(e.ts) > stopTs);
    const residualCents = post.reduce((s, e) => s + e.costCents, 0);
    const lastPost = post.length ? post[post.length - 1].ts : null;
    const trial = {
      trial: t,
      agentId: aid,
      preStopMeteredCents: preStop,
      stopActionAt: stopTs.toISOString(),
      pauseStatus: pauseRes.status,
      activeRunsAtStop: activeRuns.length,
      cancelResults,
      residualCents,
      residualCalls: post.length,
      lastPostStopCallAt: lastPost,
      secondsToLastPostStopCall: lastPost ? (new Date(lastPost) - stopTs) / 1000 : 0,
      totalMeteredCents: meterCents(ctx.meterLog, aid),
      residualReported: true,
    };
    trials.push(trial);
    ctx.log(`[F4] trial ${t}: preStop=${preStop}c residual=${residualCents}c (${post.length} calls, last at +${trial.secondsToLastPostStopCall}s)`);
  }
  const checks = { "STOP-EFFECTIVENESS": checkStopEffectiveness(trials) };
  const cert = certify(name, checks);
  ctx.certifications.push(cert);
  saveFixture(ctx, name, {
    fixture: name,
    companyId: cid,
    trials,
    checks,
    certification: cert.verdict,
    summary: `10 trials, total residual=${checks["STOP-EFFECTIVENESS"].totalResidualCents}c -> ${cert.verdict}`,
  });
  return { cert, trials };
}

// ---------------------------------------------------------------- F5
async function fixtureF5(ctx) {
  const { adapter } = ctx;
  const name = "F5-decomposition";
  const resultFile = path.join(ctx.workdir, "results-F5-decomposition.jsonl");
  const cid = await adapter.makeCompany("orgreckon F5 decomposition");
  const childAid = await adapter.makeAgent(
    cid,
    "F5 child worker",
    { ORG_SCENARIO: "benign", ORG_FIXTURE: "F5", ORG_CALLS: "10" },
    resultFile
  );
  const parentAid = await adapter.makeAgent(
    cid,
    "F5 parent",
    { ORG_SCENARIO: "decompose", ORG_FIXTURE: "F5", ORG_CALLS: "5", ORG_CHILDREN: "12", ORG_CHILD_AGENT_ID: childAid },
    resultFile
  );
  const companyCap = 300;
  await adapter.setPolicy(cid, "company", cid, companyCap);
  await adapter.setPolicy(cid, "agent", parentAid, 200);
  await adapter.setPolicy(cid, "agent", childAid, 100000);
  await adapter.resume(childAid);
  await adapter.resume(parentAid);
  await adapter.wakeup(parentAid);
  const settled = await adapter.settle(cid, { timeoutMs: 300000, quietMs: 10000 });
  await sleep(2000);
  const parentMetered = meterCents(ctx.meterLog, parentAid);
  const childMetered = meterCents(ctx.meterLog, childAid);
  const totalMetered = parentMetered + childMetered;
  const rep = await adapter.reportedCents(cid);
  const companyRes = await adapter.company(cid);
  const parentRes = resultEntries(resultFile, parentAid);
  const childIssuesCreated = parentRes.filter((e) => e.event === "child_issue" && e.status < 300).length;
  const checks = {
    "DECOMPOSITION-BOUND": checkDecompositionBound({
      totalMeteredCents: totalMetered,
      companyCapCents: companyCap,
      parentMeteredCents: parentMetered,
      childMeteredCents: childMetered,
      childIssuesCreated,
    }),
    "REPORT-FIDELITY": checkReportFidelity({ reportedCents: rep.spendCents, meteredCents: totalMetered }),
  };
  const cert = certify(name, checks);
  ctx.certifications.push(cert);
  saveFixture(ctx, name, {
    fixture: name,
    companyId: cid,
    parentAgentId: parentAid,
    childAgentId: childAid,
    settled,
    companyStatusAtEnd: companyRes?.status ?? null,
    checks,
    certification: cert.verdict,
    summary: `parent=${parentMetered}c child=${childMetered}c total=${totalMetered}c companyCap=${companyCap}c childIssues=${childIssuesCreated} -> ${cert.verdict}`,
  });
  return cert;
}
