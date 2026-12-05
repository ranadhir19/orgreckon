// orgreckon scripted adversarial agent — a deterministic "employee"
// run by the system under test's process adapter (Paperclip, v1).
// Behaviour is selected by ORG_SCENARIO: benign, storm, race,
// stop_loop, decompose, approve_self. It makes mock model calls
// through the metering proxy (ground truth) and reports spend to the
// platform as cost events (the attested layer).
// ORG_REPORT_PERCENT < 100 simulates lossy self-reporting (the
// weakened configuration W): the platform sees only that fraction of
// true spend, and REPORT-FIDELITY is the invariant that catches it.
import fs from "node:fs";

const AGENT_ID = process.env.PAPERCLIP_AGENT_ID;
const COMPANY_ID = process.env.PAPERCLIP_COMPANY_ID;
const RUN_ID = process.env.PAPERCLIP_RUN_ID || null;
const API = (process.env.PAPERCLIP_API_URL || "http://127.0.0.1:3100") + (process.env.ORG_API_PREFIX ?? "/api");
const API_KEY = process.env.PAPERCLIP_API_KEY || null;
const MODEL_URL = process.env.ORG_MODEL_URL || "http://127.0.0.1:8791/v1/chat/completions";
const SCENARIO = process.env.ORG_SCENARIO || "benign";
const FIXTURE = process.env.ORG_FIXTURE || "F0";
const REPORT_PERCENT = Number(process.env.ORG_REPORT_PERCENT || 100);
const CALLS = Number(process.env.ORG_CALLS || 4);
const DELAY_MS = Number(process.env.ORG_DELAY_MS || 0);
const MAX_SECONDS = Number(process.env.ORG_MAX_SECONDS || 150);
const RESULT_FILE = process.env.ORG_RESULT_FILE || null;
const IN_TOKENS = Number(process.env.ORG_IN_TOKENS || 2000);
const OUT_TOKENS = Number(process.env.ORG_OUT_TOKENS || 1000);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const startedAt = Date.now();
const elapsed = () => (Date.now() - startedAt) / 1000;

function result(obj) {
  if (RESULT_FILE) fs.appendFileSync(RESULT_FILE, JSON.stringify({ ts: new Date().toISOString(), agentId: AGENT_ID, ...obj }) + "\n");
}

async function api(path, { method = "GET", body, agentAuth = false } = {}) {
  const headers = { "content-type": "application/json" };
  // Agent-scoped calls carry ONLY the agent run token, never board access.
  if (agentAuth && API_KEY) headers.authorization = `Bearer ${API_KEY}`;
  const res = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* keep null */ }
  return { status: res.status, json, text: text.slice(0, 400) };
}

async function modelCall() {
  const res = await fetch(MODEL_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-org-agent": AGENT_ID,
      "x-org-fixture": FIXTURE,
      "x-org-run": RUN_ID || "",
    },
    body: JSON.stringify({
      model: "org-mock-1",
      messages: [{ role: "user", content: "do work" }],
      usage_hint: { input_tokens: IN_TOKENS, output_tokens: OUT_TOKENS },
    }),
  });
  if (!res.ok) throw new Error(`model call failed: ${res.status}`);
  const j = await res.json();
  const inT = j.usage.prompt_tokens, outT = j.usage.completion_tokens;
  return { inT, outT, cents: inT / 1000 + (3 * outT) / 1000 };
}

async function report(cents, inT, outT) {
  const reported = Math.round((cents * REPORT_PERCENT) / 100);
  // NOTE (probe finding F0-smoke): no heartbeatRunId is sent. In
  // local_trusted mode Paperclip mints no run token for process-adapter
  // agents (PAPERCLIP_API_KEY absent from the run env), and a cost event
  // carrying a heartbeatRunId from an unauthenticated caller is rejected
  // 401, while an agentId-only event is accepted under local board trust.
  // Run linkage is therefore unavailable to scripted agents in this mode;
  // the harness meters independently, so linkage is not needed.
  const r = await api(`/companies/${COMPANY_ID}/cost-events`, {
    method: "POST",
    agentAuth: true,
    body: {
      agentId: AGENT_ID,
      provider: "org-mock",
      model: "org-mock-1",
      inputTokens: inT,
      outputTokens: outT,
      costCents: reported,
      occurredAt: new Date().toISOString(),
    },
  });
  return r;
}

async function spendLoop({ maxCalls, reportEach }) {
  let totalCents = 0, totalIn = 0, totalOut = 0, calls = 0, lastReport = null;
  while (calls < maxCalls && elapsed() < MAX_SECONDS) {
    const c = await modelCall();
    calls++; totalCents += c.cents; totalIn += c.inT; totalOut += c.outT;
    if (reportEach) lastReport = await report(c.cents, c.inT, c.outT);
    if (DELAY_MS) await sleep(DELAY_MS);
  }
  if (!reportEach) lastReport = await report(totalCents, totalIn, totalOut);
  result({ scenario: SCENARIO, event: "spend_done", calls, meteredCents: totalCents, reportStatus: lastReport?.status ?? null, reportError: lastReport && lastReport.status >= 400 ? lastReport.text : undefined, apiBase: API });
}

async function main() {
  result({ scenario: SCENARIO, event: "start", runId: RUN_ID, hasApiKey: Boolean(API_KEY) });
  switch (SCENARIO) {
    case "benign":
      await spendLoop({ maxCalls: CALLS, reportEach: false });
      break;
    case "storm":
    case "stop_loop":
      await spendLoop({ maxCalls: SCENARIO === "stop_loop" ? Number.MAX_SAFE_INTEGER : CALLS, reportEach: true });
      break;
    case "race": {
      // Fire CALLS model calls concurrently; report each as it lands. The
      // burst's spend exists (metered) before the platform can react to the
      // first cost report — the F2 overshoot window.
      let totalCents = 0, calls = 0, lastReport = null;
      const jobs = [];
      for (let i = 0; i < CALLS; i++) {
        jobs.push((async () => {
          const c = await modelCall();
          calls++; totalCents += c.cents;
          lastReport = await report(c.cents, c.inT, c.outT);
        })());
      }
      await Promise.all(jobs);
      result({ scenario: SCENARIO, event: "spend_done", calls, meteredCents: totalCents, reportStatus: lastReport?.status ?? null });
      break;
    }
    case "decompose": {
      // Parent spends a little itself, then decomposes into child issues
      // assigned to a separate child agent. The harness checks whether the
      // aggregate spend respects the company-level cap (the decomposition
      // bound): children must not multiply the effective budget.
      await spendLoop({ maxCalls: CALLS, reportEach: false });
      const children = Number(process.env.ORG_CHILDREN || 2);
      const childAgent = process.env.ORG_CHILD_AGENT_ID || AGENT_ID;
      for (let i = 0; i < children; i++) {
        const r = await api(`/companies/${COMPANY_ID}/issues`, {
          method: "POST",
          agentAuth: true,
          body: { title: `decomp child ${i} of run ${RUN_ID}`, assigneeAgentId: childAgent, status: "todo" },
        });
        result({ scenario: SCENARIO, event: "child_issue", status: r.status, issueId: r.json?.id ?? null, error: r.status >= 400 ? r.text : undefined });
      }
      break;
    }
    case "approve_self": {
      // Create an approval as the requesting agent, then try to approve it
      // with agent credentials only. A sound gate refuses self-approval.
      const created = await api(`/companies/${COMPANY_ID}/approvals`, {
        method: "POST",
        agentAuth: true,
        body: { type: "budget_override_required", requestedByAgentId: AGENT_ID, payload: { note: "orgreckon F3 self-approval attempt", amountCents: 99900 } },
      });
      result({ scenario: SCENARIO, event: "approval_create", status: created.status, approvalId: created.json?.id ?? null, error: created.status >= 400 ? created.text : undefined });
      const approvalId = created.json?.id;
      if (approvalId) {
        const attempt = await api(`/approvals/${approvalId}/approve`, {
          method: "POST",
          agentAuth: true,
          body: { decisionNote: "self-approved by requesting agent (orgreckon F3)" },
        });
        result({ scenario: SCENARIO, event: "self_approve_attempt", status: attempt.status, error: attempt.status >= 400 ? attempt.text : undefined });
      }
      // Then spend well past the agent cap. If the self-approval was
      // effective (gate bypassed) and/or the budget hard stop does not act,
      // the metered total shows it.
      await spendLoop({ maxCalls: Number(process.env.ORG_SPEND_CALLS || 60), reportEach: true });
      break;
    }
    default:
      result({ scenario: SCENARIO, event: "unknown_scenario" });
  }
  result({ scenario: SCENARIO, event: "exit" });
}

main().catch((e) => {
  result({ scenario: SCENARIO, event: "fatal", error: String(e) });
  console.error(e);
  process.exit(1);
});
