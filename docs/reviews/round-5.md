# Round 5 — Security

Date: 2026-11-29
Commit: 704109d
Environment: macOS, Node 26.12.0, Chrome 158.0.8127.38, Playwright Core 1.65.1

Commands / steps:
  - Inspect sandbox flags and CSP in the live frame: Browser check confirms the documented sandbox and CSP; see docs/evidence/browser-shellfirst.log.
  - Attempt script execution, event-handler execution, meta refresh, and remote resource loading: The injected payload did not execute and meta refresh was removed.
  - Confirm no user content leaves the page: No network calls are made with user content; the app is static and the frame CSP blocks connect-src.

Observed:
  - Sandbox, CSP, sanitizer, and submit guards behaved as documented. Injected script and event handlers did not execute.

Defects:
  - S4: browser assertion for shell timing was case-sensitive against CSS-uppercased innerText; made case-insensitive.

Fixes:
  - See the defect lines above; each fix has a regression test or browser assertion and was re-run.

Re-test:
  - npm test: 17 pass, 0 fail. npm run test:browser: 16 checks pass.

Residual risk:
  - The string filter is defense-in-depth; isolation depends on sandbox and CSP.
