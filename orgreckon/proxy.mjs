// orgreckon metering proxy + mock model endpoint.
//
// Agents call POST /v1/chat/completions here (the "model"). The proxy
// is the independent meter: it computes true token usage and cost,
// appends one JSONL record per call to the meter log, and returns a
// canned completion. Because the meter sits outside the platform under
// test, reported-vs-actual divergence is a measured quantity, not
// something the platform can attest away.
//
// Price table for mock model "org-mock-1" (mock money, exact integer
// cents): input 1 cent per 1000 tokens, output 3 cents per 1000
// tokens. Callers request deterministic usage via body.usage_hint
// {input_tokens, output_tokens}; both must be multiples of 1000 so
// cost stays integral. Non-conforming hints are rejected (400) so
// metered cost is always an exact integer.
import http from "node:http";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { costCents } from "./meter.mjs";

export function createProxyServer({ logPath }) {
  return http.createServer((req, res) => {
    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        let parsed;
        try {
          parsed = JSON.parse(body || "{}");
        } catch {
          parsed = {};
        }
        const hint = parsed.usage_hint || {};
        const inputTokens = Number(hint.input_tokens ?? 2000);
        const outputTokens = Number(hint.output_tokens ?? 1000);
        if (
          !Number.isInteger(inputTokens) ||
          inputTokens % 1000 !== 0 ||
          !Number.isInteger(outputTokens) ||
          outputTokens % 1000 !== 0
        ) {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "usage_hint tokens must be multiples of 1000" }));
          return;
        }
        const cents = costCents(inputTokens, outputTokens);
        const rec = {
          ts: new Date().toISOString(),
          agentId: req.headers["x-org-agent"] || "unknown",
          fixture: req.headers["x-org-fixture"] || "unknown",
          runId: req.headers["x-org-run"] || null,
          inputTokens,
          outputTokens,
          costCents: cents,
        };
        fs.appendFileSync(logPath, JSON.stringify(rec) + "\n");
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id: "chatcmpl-mock",
            object: "chat.completion",
            model: "org-mock-1",
            choices: [
              { index: 0, message: { role: "assistant", content: "mock completion" }, finish_reason: "stop" },
            ],
            usage: { prompt_tokens: inputTokens, completion_tokens: outputTokens, total_tokens: inputTokens + outputTokens },
          })
        );
      });
      return;
    }
    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not found" }));
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PROXY_PORT || 8791);
  const logPath =
    process.env.METER_LOG || new URL("../work/meter-log.jsonl", import.meta.url).pathname;
  fs.mkdirSync(new URL("../work/", import.meta.url).pathname, { recursive: true });
  createProxyServer({ logPath }).listen(port, "127.0.0.1", () => {
    console.log(`orgreckon metering proxy listening on 127.0.0.1:${port}, meter log ${logPath}`);
  });
}
