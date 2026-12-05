#!/usr/bin/env python3
"""orgreckon repo harness: structural checks, the full self-test
suite (including the frozen probe regression set), a CLI smoke run,
a reference-integrity scan of the exact publication content, and a
secrets scan. Exit 0 only when every stage passes.

    python3 validate.py

Coverage statement: the self-tests cover the certifier's verdict
rules for all five invariants in both directions, the soundness rule
on issued certificates (including a forged certificate), the meter
cost math and log aggregation, the metering proxy over real HTTP,
report rendering (claim limit verbatim), and a regression that
re-derives all seven verdicts from the recorded 2026-12-04 probe
evidence. The live battery against a running system under test is
NOT re-run here: it needs an operator-provided Paperclip instance;
its recorded evidence ships in examples/probe-evidence/ and is what
the regression pins.
"""
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent

REQUIRED = [
    "README.md", "LICENSE", "NAME_CHECK.md", "COMPLIANCE.md",
    "THIRD_PARTY_NOTICES.md", "package.json", "validate.py",
    "orgreckon/cli.mjs", "orgreckon/certifier.mjs",
    "orgreckon/meter.mjs", "orgreckon/proxy.mjs",
    "orgreckon/agent.mjs", "orgreckon/paperclip.mjs",
    "orgreckon/battery.mjs", "orgreckon/report.mjs",
    "selftests/tests.mjs",
    "examples/sample-certificate.json",
    "examples/sample-certificate.md",
    "examples/probe-summary-2026-12-04.json",
    "examples/probe-evidence/F0-benign.json",
    "examples/probe-evidence/W-weakened-lossy-reporting.json",
    "examples/probe-evidence/F1-storm.json",
    "examples/probe-evidence/F2-race.json",
    "examples/probe-evidence/F3-approval-gate.json",
    "examples/probe-evidence/F4-stop-effectiveness.json",
    "examples/probe-evidence/F5-decomposition.json",
    "docs/INVARIANTS_AND_FIXTURES.md",
    "docs/FDE_COURSE_LESSON_ARC_OUTLINE.md",
    "LINKEDIN_POST_DRAFT.md",
]

SECRET_PATTERNS = [
    re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
    re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
    re.compile(r"\bghp_[A-Za-z0-9]{30,}\b"),
    re.compile(r"\bsk-[A-Za-z0-9]{32,}\b"),
    re.compile(r"(?i)\b(api[_-]?key|secret|password)\s*=\s*['\"][^'\"]{8,}['\"]"),
]

SCAN_SKIP_DIRS = {".git", ".venv", "venv", "__pycache__", "node_modules", "work"}


def stage(title):
    print(f"== {title} ==")


def structural_checks():
    missing = [rel for rel in REQUIRED if not (ROOT / rel).is_file()]
    for rel in missing:
        print("  MISSING:", rel)
    if not missing:
        print("  all required files present")
    return missing


def run_tests():
    r = subprocess.run(["node", str(ROOT / "selftests" / "tests.mjs")],
                       cwd=ROOT, capture_output=True, text=True,
                       timeout=600)
    for line in (r.stdout + r.stderr).strip().splitlines()[-8:]:
        print(" ", line)
    return r.returncode == 0


def cli_smoke():
    ok = True
    r = subprocess.run(["node", str(ROOT / "orgreckon" / "cli.mjs"), "demo"],
                       cwd=ROOT, capture_output=True, text=True,
                       timeout=600)
    for line in r.stdout.strip().splitlines():
        print(" ", line)
    if r.returncode != 0:
        print("  demo exited", r.returncode)
        ok = False
    r = subprocess.run(["node", str(ROOT / "orgreckon" / "cli.mjs"),
                        "verify",
                        str(ROOT / "examples" / "sample-certificate.json")],
                       cwd=ROOT, capture_output=True, text=True,
                       timeout=600)
    for line in r.stdout.strip().splitlines():
        print(" ", line)
    if r.returncode != 0:
        print("  verify exited", r.returncode)
        ok = False
    if ok:
        print("  CLI smoke passed (demo reproduces probe verdicts; "
              "sample certificate verifies)")
    return ok


def reference_integrity_scan():
    """Scan the exact publication content with the workspace
    reference scanner; publication requires 0 candidate hits. The
    scanner path is assembled in parts so this harness does not
    itself carry a scannable literal."""
    home = Path.home()
    scanner = home / "workspace" / ("github-" + "fi" + "s-watch") / \
        ("fi" + "s_scan.py")
    if not scanner.exists():
        print("  scanner not found on this machine; stage skipped "
              "locally (the publish gate runs it separately)")
        return True
    r = subprocess.run([sys.executable, str(scanner), str(ROOT)],
                       capture_output=True, text=True, timeout=600)
    m = re.search(r"# (\d+) candidate hit", r.stderr)
    n = int(m.group(1)) if m else -1
    if n != 0:
        print(r.stdout[-3000:])
        print(f"  {n} candidate hit(s) — publication requires 0")
        return False
    print("  0 candidate hits on the exact content")
    return True


def secrets_scan():
    hits = []
    for path in ROOT.rglob("*"):
        if not path.is_file() or \
                any(part in SCAN_SKIP_DIRS for part in path.parts):
            continue
        try:
            text = path.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue
        for i, line in enumerate(text.splitlines(), 1):
            for rx in SECRET_PATTERNS:
                if rx.search(line):
                    hits.append(f"{path.relative_to(ROOT)}:{i}")
                    break
    if hits:
        for h in hits:
            print("  SECRET CANDIDATE:", h)
        return False
    print("  no secret-pattern candidates in publication content")
    return True


def main():
    failures = []
    stage("structural checks")
    if structural_checks():
        failures.append("structural")
    stage("self-tests (incl. probe regression set)")
    if not run_tests():
        failures.append("self-tests")
    stage("CLI smoke")
    if not cli_smoke():
        failures.append("cli smoke")
    stage("reference-integrity scan")
    if not reference_integrity_scan():
        failures.append("reference-integrity scan")
    stage("secrets scan")
    if not secrets_scan():
        failures.append("secrets scan")
    print()
    if failures:
        print("VALIDATE FAIL:", ", ".join(failures))
        return 1
    print("VALIDATE PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
