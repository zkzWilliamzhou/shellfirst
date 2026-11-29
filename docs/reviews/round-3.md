# Round 3 — Compatibility

Date: 2026-11-29
Commit: 704109d
Environment: macOS, Node 26.12.0, Chrome 158.0.8127.38, Playwright Core 1.65.1

Commands / steps:
  - Check platform APIs and layout in Chrome 158.0.8127.38: Chrome 158.0.8127.38; CSS.escape, dialog, and Range.getClientRects available. Layout checked at 1440, 768, and 390 px; no horizontal overflow at 390 px. Snapshot replay does not depend on browser-specific streaming APIs.
  - Check 1440 px, 768 px, and 390 px layouts: Evidence: docs/evidence/shellfirst-desktop.png, shellfirst-mobile.png; no horizontal overflow at 390 px.

Observed:
  - Chrome rendered all three widths without horizontal overflow. Platform API support was recorded; non-Chromium browsers remain manual.

Defects:
  - S2: the iframe load listener was attached after srcdoc assignment, so early chunks could be measured before their document rendered; the listener is now attached before assignment.

Fixes:
  - See the defect lines above; each fix has a regression test or browser assertion and was re-run.

Re-test:
  - npm test: 17 pass, 0 fail. npm run test:browser: 16 checks pass.

Residual risk:
  - Safari and Firefox were not run locally; manual confirmation is required.
