# Architecture review pass

Date: 2026-11-29
Status: completed after functional freeze; no behavior was changed.

A visual portfolio report was generated at `/private/var/folders/62/lq64tx1173zbb5wlrbwfbqs80000gn/T/opencode/architecture-review-20261129.html` and opened locally. It uses the codebase-design vocabulary: module, interface, depth, seam, adapter, leverage, locality, and the deletion test.

## Candidate: Tokenizer inside the analyzer

- **Strength:** Strong
- **Problem:** The tokenizer has its own contract but no separate seam; tokenizer tests live inside analyzer tests.
- **Solution:** Extract tokenizeHtml into a pure module; keep analyzeStream as the deep chunk-mapping module.
- **Deletion test / decision:** No behavior change applied after functional freeze. Recorded for a future change.

## Frozen decision

The eight review rounds passed before this pass. No refactor was applied in the architecture pass, so the recorded review evidence still describes the shipped code.
