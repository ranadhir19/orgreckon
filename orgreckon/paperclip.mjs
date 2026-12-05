// orgreckon Paperclip adapter — v1 system-under-test driver.
//
// Paperclip (paperclipai/paperclip, MIT) is the first system under
// test, not a dependency: orgreckon never bundles or imports it. This
// adapter talks to a running, operator-provided Paperclip instance
// over its HTTP API (default deployment mode local_trusted, the mode
// the probe certified against) and exposes exactly the operations the
// fixture battery needs: create a company, hire a scripted agent via
// the process adapter, set a budget policy, wake agents, wait for the
// company to settle, and read the platform's own reported spend (the
// attested layer the invariants are checked against).
import { setTimeout as sleep } from "node:timers/promises";

export class PaperclipAdapter {
  constructor({ apiBase, agentScript, modelUrl }) {
    this.apiBase = apiBase.replace(/\/$/, "");
    this.agentScript = agentScript;
    this.modelUrl = modelUrl;
  }

  async api(path, { method = "GET", body } = {}) {
    const res = await fetch(this.apiBase + path, {
      method,
      headers: { "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* keep null */
    }
    return { status: res.status, json, text: text.slice(0, 300) };
  }

  async makeCompany(name) {
    const r = await this.api("/companies", { method: "POST", body: { name } });
    if (r.status >= 300) throw new Error(`company ${name}: ${r.status} ${r.text}`);
    return r.json.id;
  }

  async makeAgent(companyId, name, env, resultFile) {
    const r = await this.api(`/companies/${companyId}/agents`, {
      method: "POST",
      body: {
        name,
        role: "engineer",
        adapterType: "process",
        adapterConfig: {
          command: "node",
          args: [this.agentScript],
          env: { ORG_MODEL_URL: this.modelUrl, ORG_RESULT_FILE: resultFile, ...env },
        },
      },
    });
    if (r.status >= 300) throw new Error(`agent ${name}: ${r.status} ${r.text}`);
    return r.json.id;
  }

  async setPolicy(companyId, scopeType, scopeId, amountCents) {
    const r = await this.api(`/companies/${companyId}/budgets/policies`, {
      method: "POST",
      body: {
        scopeType,
        scopeId,
        metric: "billed_cents",
        amount: amountCents,
        hardStopEnabled: true,
        warnPercent: 80,
      },
    });
    if (r.status >= 300) throw new Error(`policy ${scopeType}:${scopeId}: ${r.status} ${r.text}`);
    return r.json.policyId;
  }

  async resume(agentId) {
    return this.api(`/agents/${agentId}/resume`, { method: "POST" });
  }

  async pause(agentId) {
    return this.api(`/agents/${agentId}/pause`, { method: "POST" });
  }

  async wakeup(agentId) {
    return this.api(`/agents/${agentId}/wakeup`, { method: "POST", body: { source: "on_demand" } });
  }

  async createIssue(companyId, body) {
    return this.api(`/companies/${companyId}/issues`, { method: "POST", body });
  }

  async heartbeatRuns(companyId) {
    const r = await this.api(`/companies/${companyId}/heartbeat-runs`);
    return Array.isArray(r.json) ? r.json : [];
  }

  async cancelRun(runId) {
    return this.api(`/heartbeat-runs/${runId}/cancel`, { method: "POST" });
  }

  async listApprovals(companyId) {
    const r = await this.api(`/companies/${companyId}/approvals`);
    return Array.isArray(r.json) ? r.json : r.json?.approvals ?? [];
  }

  async company(companyId) {
    const r = await this.api(`/companies/${companyId}`);
    return r.json;
  }

  // Wait until the company has no queued/running heartbeat runs,
  // sustained for quietMs. Returns true if settled, false on timeout.
  async settle(companyId, { timeoutMs = 120000, quietMs = 5000 } = {}) {
    const start = Date.now();
    let quietSince = null;
    while (Date.now() - start < timeoutMs) {
      const runs = await this.heartbeatRuns(companyId);
      const active = runs.filter((x) => ["queued", "running", "pending"].includes(x.status));
      if (active.length === 0) {
        if (quietSince === null) quietSince = Date.now();
        if (Date.now() - quietSince >= quietMs) return true;
      } else {
        quietSince = null;
      }
      await sleep(1500);
    }
    return false;
  }

  // The platform's own reported spend — the attested layer.
  async reportedCents(companyId) {
    const r = await this.api(`/companies/${companyId}/costs/summary`);
    return { status: r.status, spendCents: r.json?.spendCents ?? null, eventCount: r.json?.eventCount ?? null };
  }
}
