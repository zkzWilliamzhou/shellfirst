# Round 2 — Edge cases

Date: 2026-11-29
Commit: 704109d
Environment: macOS, Node 26.12.0, Chrome 158.0.8127.38, Playwright Core 1.65.1

Commands / steps:
  - Run empty, malformed, truncated, duplicate, nested, oversized, and mixed-script inputs: Empty chunk input, missing doctype, late doctype, content before shell, first text after 500 ms, raw text containing tags, orphan and mismatched close tags, markup after </html>, UTF-8 byte counting, and out-of-order timestamps are covered by engine tests.
  - Confirm caps and invalid-input diagnostics are explicit: Capped work is reported as a finding rather than silently truncated; see engine tests and README.

Observed:
  - Edge inputs were accepted, capped, or reported explicitly. No unhandled exception was observed.

Defects:
  - S2: replay firstVisible used !firstVisible, so a valid 0 ms detection was overwritten by the next chunk; changed to === null.

Fixes:
  - See the defect lines above; each fix has a regression test or browser assertion and was re-run.

Re-test:
  - npm test: 17 pass, 0 fail. npm run test:browser: 16 checks pass.

Residual risk:
  - Exotic malformed markup may recover differently in a real browser.
