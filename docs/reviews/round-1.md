# Round 1 — Functional correctness

Date: 2026-11-29
Commit: 704109d
Environment: macOS, Node 26.12.0, Chrome 158.0.8127.38, Playwright Core 1.65.1

Commands / steps:
  - Load every bundled sample: shell first/data later, slow shell, blocked by resources, truncated stream, one big chunk.
  - Compare engine output with hand-checked expected results: 17 engine tests pass; see docs/evidence/unit-tests.log.
  - Confirm each visible diagnostic has a rule code, severity, and explanation: 16 browser checks pass; see docs/evidence/browser-shellfirst.log.

Observed:
  - Core samples produced the expected structures and findings. 17 unit tests and 16 browser checks passed after the functional fixes below.

Defects:
  - S1: a local const named chunks shadowed the function parameter and made the engine fail to load; renamed to chunkSummary.

Fixes:
  - See the defect lines above; each fix has a regression test or browser assertion and was re-run.

Re-test:
  - npm test: 17 pass, 0 fail. npm run test:browser: 16 checks pass.

Residual risk:
  - Print-engine-specific pagination is not reproduced. Confirm with the real printer.
