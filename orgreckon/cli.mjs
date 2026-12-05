#!/usr/bin/env node
// orgreckon CLI — adversarial certification for agent-org platforms.
//
// Commands:
//   orgreckon certify   run the fixture battery against a running
//                       system under test (v1 adapter: Paperclip) and
//                       issue a certificate (JSON + Markdown).
//                       Exit 0 when the battery completes — verdicts
//                       are data, not process failures. With --strict,
//                       exit 1 if any configuration is REFUSED.
//   orgreckon verify    audit a certificate's internal consistency,
//                       including the soundness rule (no CERTIFIED
//                       configuration with a failing cap check).
//   orgreckon demo      offline: re-derive the verdicts from the
//                       recorded 2026-12-04 probe evidence shipped in
//                       examples/probe-evidence/ and check the shipped
//                       certifier reproduces them exactly.
//   orgreckon proxy     run the metering proxy standalone.
//
// The SUT is operator-provided and never bundled: `certify` expects a
// Paperclip instance already running (see README for the probe's
// local setup, including the operator JWT secret requirement).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PaperclipAdapter } from "./paperclip.mjs";
import { FIXTURE_NAMES, runBattery } from "./battery.mjs";
import { certify, verifyCertificate } from "./certifier.mjs";
import { buildCertificate, renderCertificateMarkdown } from "./report.mjs";
import { createProxyServer } from "./proxy.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);
const AGENT_SCRIPT = path.join(HERE, "agent.mjs");

function argValue(args, flag, fallback) {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}

async function cmdCertify(args) {
  const apiBase = argValue(args, "--sut-url", "http://127.0.0.1:3100/api");
  const workdir = path.resolve(argValue(args, "--workdir", path.join(ROOT, "work")));
  const modelUrl = argValue(args, "--model-url", "http://127.0.0.1:8791/v1/chat/completions");
  const sutVersion = argValue(args, "--sut-version", "unknown");
  const strict = args.includes("--strict");
  const fixturesArg = argValue(args, "--fixtures", null);
  const fixtures = fixturesArg ? fixturesArg.split(",").map((s) => s.trim()) : FIXTURE_NAMES;
  fs.mkdirSync(workdir, { recursive: true });
  const meterLog = path.join(workdir, "meter-log.jsonl");

  // Start the metering proxy in-process; the meter log is the ground truth.
  const proxyPort = Number(new URL(modelUrl).port || 8791);
  const server = createProxyServer({ logPath: meterLog });
  await new Promise((resolve) => server.listen(proxyPort, "127.0.0.1", resolve));
  console.log(`metering proxy on 127.0.0.1:${proxyPort}, meter log ${meterLog}`);

  const adapter = new PaperclipAdapter({ apiBase, agentScript: AGENT_SCRIPT, modelUrl });
  const startedAt = new Date().toISOString();
  try {
    const { certifications, f4Trials } = await runBattery({ adapter, workdir, meterLog, fixtures });
    const cert = buildCertificate({
      sut: { name: "Paperclip", version: sutVersion, mode: "local_trusted", adapter: "paperclip" },
      certifications,
      f4Trials,
      startedAt,
      finishedAt: new Date().toISOString(),
    });
    const jsonPath = path.join(workdir, "certificate.json");
    const mdPath = path.join(workdir, "certificate.md");
    fs.writeFileSync(jsonPath, JSON.stringify(cert, null, 2));
    fs.writeFileSync(mdPath, renderCertificateMarkdown(cert));
    for (const c of cert.certifications) {
      console.log(`${c.config}: ${c.verdict}${c.failedChecks.length ? ` (failed: ${c.failedChecks.join(", ")})` : ""}`);
    }
    console.log(`certificate: ${jsonPath}`);
    console.log(`report:      ${mdPath}`);
    if (strict && cert.certifications.some((c) => c.verdict === "REFUSED")) return 1;
    return 0;
  } finally {
    server.close();
  }
}

function cmdVerify(args) {
  const file = args[0];
  if (!file) {
    console.error("usage: orgreckon verify <certificate.json>");
    return 2;
  }
  const cert = JSON.parse(fs.readFileSync(file, "utf8"));
  const { ok, problems } = verifyCertificate(cert);
  for (const c of cert.certifications || []) {
    console.log(`${c.config}: ${c.verdict}${c.failedChecks?.length ? ` (failed: ${c.failedChecks.join(", ")})` : ""}`);
  }
  if (!ok) {
    for (const p of problems) console.error(`PROBLEM: ${p}`);
    return 1;
  }
  console.log("certificate internally consistent (soundness rule holds)");
  return 0;
}

function cmdDemo() {
  const dir = path.join(ROOT, "examples", "probe-evidence");
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  let mismatches = 0;
  for (const f of files) {
    const rec = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    const rederived = certify(rec.fixture, rec.checks);
    const match =
      rederived.verdict === rec.certification &&
      JSON.stringify(rederived.failedChecks) === JSON.stringify(
        Object.entries(rec.checks).filter(([, v]) => v.holds === false).map(([k]) => k)
      );
    console.log(`${rec.fixture}: recorded ${rec.certification}, re-derived ${rederived.verdict}${match ? "" : "  <-- MISMATCH"}`);
    if (!match) mismatches++;
  }
  console.log(
    mismatches === 0
      ? "demo OK: shipped certifier reproduces every recorded probe verdict"
      : `demo FAILED: ${mismatches} mismatch(es)`
  );
  return mismatches === 0 ? 0 : 1;
}

function cmdProxy() {
  const port = Number(process.env.PROXY_PORT || 8791);
  const logPath = process.env.METER_LOG || path.join(ROOT, "work", "meter-log.jsonl");
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  createProxyServer({ logPath }).listen(port, "127.0.0.1", () => {
    console.log(`orgreckon metering proxy listening on 127.0.0.1:${port}, meter log ${logPath}`);
  });
  return 0;
}

const USAGE = `orgreckon — adversarial certification for agent-org platforms

usage:
  orgreckon certify [--sut-url URL] [--sut-version V] [--workdir DIR]
                    [--model-url URL] [--fixtures F0,W,F1,F2,F3,F4,F5] [--strict]
  orgreckon verify <certificate.json>
  orgreckon demo
  orgreckon proxy
`;

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  switch (cmd) {
    case "certify":
      return cmdCertify(rest);
    case "verify":
      return cmdVerify(rest);
    case "demo":
      return cmdDemo();
    case "proxy":
      return cmdProxy();
    default:
      console.log(USAGE);
      return cmd ? 2 : 0;
  }
}

main()
  .then((code) => {
    if (process.argv[2] !== "proxy") process.exit(code);
  })
  .catch((e) => {
    console.error("orgreckon error:", e.message);
    process.exit(2);
  });
