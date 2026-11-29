# Round 8 — Regression

Date: 2026-11-29
Commit: 704109d
Environment: macOS, Node 26.12.0, Chrome 158.0.8127.38, Playwright Core 1.65.1

Commands / steps:
  - Rerun all unit tests: 17 pass, 0 fail; docs/evidence/unit-tests.log.
  - Rerun the full Chrome smoke suite: 16 checks pass; docs/evidence/browser-shellfirst.log.
  - Re-check every S1/S2 fix: All listed S1/S2 fixes have regression tests or browser assertions.

Observed:
  - Full suite passed after all fixes. Functionality was frozen before the architecture pass.

Defects:
  - No open S1 or S2 defect.

Fixes:
  - No changes after the regression run.

Re-test:
  - npm test: 17 pass, 0 fail. npm run test:browser: 16 checks pass.

Residual risk:
  - No manual browser/paint/printer confirmation is claimed here; see the final report.
