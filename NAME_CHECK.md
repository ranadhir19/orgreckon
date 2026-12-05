# Name check — orgreckon

**Checked:** 2026-12-04 in the originating study (search-index),
re-verified registry-direct on 2026-12-05, before publication.

**Result: CLEAR.**

- PyPI: `GET https://pypi.org/pypi/orgreckon/json` → **404**
  (no package with this name)
- npm: `GET https://registry.npmjs.org/orgreckon` → **404**
  (no package with this name)
- GitHub: repository search `orgreckon in:name` → **total_count 1**,
  and the single hit is this project's own repository
  (`ranadhir19/orgreckon`, created 2026-12-05 by the owner ahead of
  the push). No third-party repository carries the name.

The name was chosen because it names the measured thing — whether an
agent *organisation's* controls hold when reckoned against
independent evidence — and matches the reckon family's claim-naming
pattern.

**Kinship disclosure (from the study, recorded openly):** orgreckon
is a close relative of the unpublished, unbuilt candidate
*controlreckon* (seeded-violation testing of claimed governance
controls across an estate). The two are distinct in unit (a running
platform's enforcement invariants vs an estate's control-detection
rates), method (adversarial execution against a live system under
test vs planted-agent detection), and output (a per-invariant
certificate vs a detection-rate signal). The project owner ruled on
2026-12-04 that orgreckon stands alone, with the kinship recorded —
see `COMPLIANCE.md`.
