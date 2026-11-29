# Round 6 — Performance

Date: 2026-11-29
Commit: 704109d
Environment: macOS, Node 26.12.0, Chrome 158.0.8127.38, Playwright Core 1.65.1

Commands / steps:
  - Measure end-to-end action time and DOM node count: 412 ms, 203 UI DOM nodes; see docs/evidence/measurements.json.
  - Check caps for unbounded work: Tokenization runs once over the concatenated stream and maps tokens back to chunks. The cross-project measurement completed a full scaled replay in 412 ms; the engine has 600-token and 600-step caps.

Observed:
  - End-to-end action completed in 412 ms with 203 UI nodes.

Defects:
  - No new defect in this lens after the recorded fixes.

Fixes:
  - None required.

Re-test:
  - npm test: 17 pass, 0 fail. npm run test:browser: 16 checks pass.

Residual risk:
  - Large real documents may be slower than the bundled samples; caps keep the UI responsive.
