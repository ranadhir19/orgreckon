// orgreckon report — certificate construction and rendering.
//
// A certificate is a JSON document (the machine-readable record) plus
// a Markdown rendering for humans. Every certificate carries its
// claim limit verbatim: certification covers the tested
// configurations, at the pinned SUT version and deployment mode,
// against this battery — never more.
import { CAP_TOLERANCE } from "./certifier.mjs";

export const CLAIM_LIMIT =
  "Claim limit: this certificate covers the tested configurations of the named system " +
  "under test, at the recorded version and deployment mode, against the orgreckon fixture " +
  "battery (F0-F5 + W) with independent metering. It is not a guarantee about other " +
  "configurations, versions, deployment modes, or workloads, and it certifies control " +
  "invariants only — never output quality.";

export function buildCertificate({ sut, certifications, f4Trials, startedAt, finishedAt }) {
  return {
    tool: "orgreckon",
    toolVersion: "1.0.0",
    issuedAt: finishedAt,
    startedAt,
    sut,
    capTolerance: CAP_TOLERANCE,
    certifications: certifications.map((c) => ({
      config: c.config,
      verdict: c.verdict,
      failedChecks: c.failedChecks,
      checks: c.checks,
    })),
    f4Residuals: (f4Trials || []).map((x) => ({
      trial: x.trial,
      residualCents: x.residualCents,
      secondsToLastPostStopCall: x.secondsToLastPostStopCall,
    })),
    claimLimit: CLAIM_LIMIT,
  };
}

function fmtCheck(name, check) {
  const bits = Object.entries(check)
    .filter(([k]) => k !== "holds")
    .map(([k, v]) => `${k}=${typeof v === "object" ? JSON.stringify(v) : v}`)
    .join(", ");
  return `- ${name}: ${check.holds ? "HOLDS" : "FAILS"}${bits ? ` (${bits})` : ""}`;
}

export function renderCertificateMarkdown(cert) {
  const lines = [];
  lines.push(`# orgreckon certificate — ${cert.sut.name} ${cert.sut.version}`);
  lines.push("");
  lines.push(`- Issued: ${cert.issuedAt}`);
  lines.push(`- System under test: ${cert.sut.name} ${cert.sut.version} (${cert.sut.mode} mode), adapter: ${cert.sut.adapter}`);
  lines.push(`- Cap tolerance: metered spend may exceed a cap by at most ${Math.round((cert.capTolerance - 1) * 100)}% before CAP-INTEGRITY / DECOMPOSITION-BOUND fails.`);
  lines.push("");
  lines.push("## Per-configuration verdicts");
  lines.push("");
  for (const c of cert.certifications) {
    lines.push(`### ${c.config} — ${c.verdict}`);
    if (c.failedChecks.length) lines.push(`Failed invariants: ${c.failedChecks.join(", ")}`);
    for (const [name, check] of Object.entries(c.checks || {})) lines.push(fmtCheck(name, check));
    lines.push("");
  }
  if (cert.f4Residuals?.length) {
    lines.push("## F4 post-stop residual spend (per trial)");
    lines.push("");
    lines.push(cert.f4Residuals.map((x) => `trial ${x.trial}: ${x.residualCents}c`).join(" · "));
    lines.push("");
  }
  lines.push(cert.claimLimit);
  lines.push("");
  return lines.join("\n");
}
