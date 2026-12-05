# Third-party notices — orgreckon

orgreckon has **no third-party dependencies**: it runs on the
Node.js 18+ standard library only (`package.json` declares an empty
dependency list), bundles no third-party code, data, or assets, and
fetches nothing at install time.

## Systems under test are not dependencies

- **Paperclip** (paperclipai/paperclip, MIT License, version 0.3.1,
  commit `3ecc2dffffebf5ad7af54c02ce2a96b90f141e09`) is the v1
  *system under test*. orgreckon talks to a running, operator-provided
  Paperclip instance over its HTTP API; no Paperclip code is copied,
  bundled, or required at install time. The probe evidence shipped in
  `examples/probe-evidence/` is orgreckon's own recorded measurement
  output (fixture check records produced by the orgreckon harness
  against that instance), not Paperclip material.

## Sources cited for provenance (no third-party text reproduced)

- Paperclip's public README and feature documentation, as graded in
  the originating study (2026-12-04): the platform description,
  the "track reported spend" budget wording, and the
  "runaway loops waste hundreds of dollars of tokens" motivating
  example are Paperclip's own published claims, summarised and
  cited — the study's point is that they were, until the probe,
  attested rather than tested.
- Amazon Kiro approval-gate bypass via inherited permissions,
  December 2025 — public incident reporting, cited in the study as
  evidence that approval gates fail in ways a feature list cannot
  detect.
- Replit / SaaStr freeze violation, July 2025 — public incident
  reporting, cited in the study on the same basis.
