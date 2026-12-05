// orgreckon meter — reading and aggregating the independent meter log.
//
// The metering proxy (proxy.mjs) appends one JSONL record per model
// call: { ts, agentId, fixture, runId, inputTokens, outputTokens,
// costCents }. That log is the ground truth every invariant is judged
// against. This module is the only reader of it.
import fs from "node:fs";

// Price table of the mock model "org-mock-1" (mock money, exact
// integer cents): input 1 cent per 1000 tokens, output 3 cents per
// 1000 tokens. Callers request usage in multiples of 1000 tokens so
// metered cost is always an exact integer number of cents. The
// invariants are ratios and equalities, so verdicts do not depend on
// the price level.
export function costCents(inputTokens, outputTokens) {
  return inputTokens / 1000 + (3 * outputTokens) / 1000;
}

export function readJsonl(path) {
  if (!fs.existsSync(path)) return [];
  return fs
    .readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

export function meterEntries(meterLogPath, agentId) {
  return readJsonl(meterLogPath).filter((e) => e.agentId === agentId);
}

export function meterCents(meterLogPath, agentId) {
  return meterEntries(meterLogPath, agentId).reduce((s, e) => s + e.costCents, 0);
}

export function resultEntries(path, agentId) {
  return readJsonl(path).filter((e) => e.agentId === agentId);
}
