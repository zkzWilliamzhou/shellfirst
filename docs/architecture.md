# Shellfirst architecture

## Data flow

```
JSON chunk script
   │
   ├─ analyzeStream() ────► concatenated stream + token stream
   │                          │
   │                          ├─ token-to-chunk map
   │                          ├─ shell / first-text timing
   │                          ├─ open-element stack
   │                          └─ rule-coded findings
   │
   └─ replay loop ────────► accumulated markup per chunk
                              │
                              ▼
                       preparePreview()
                              │
                              ▼
                  sandboxed iframe snapshot
```

## Modules

### `src/engine.js`

Pure, DOM-free analysis:

- A teaching tokenizer that records byte offsets for doctypes, comments, tags, attributes, raw text, and text.
- A chunk normalizer that sorts arrival times, measures UTF-8 bytes, and reports invalid timing.
- Token-to-chunk mapping so every timing claim is traceable to a recorded chunk.
- An open-element stack for unclosed, orphan, and mismatched tags.
- Delivery rules for shell timing, gaps, blocking resources, and truncation.
- A stable diagnostic catalog and Markdown report builder.

### `src/preview.js`

Browser-only preview builder. It parses accumulated markup with `DOMParser`, removes executable or navigating elements, adds a restrictive CSP, and returns a safe `srcdoc` document.

### `src/app.js`

UI orchestration: sample loading, JSON parsing, timeline rendering, diagnostic filtering, replay animation, and observation of the preview frame.

## Trust boundary

```
Parent app ── srcdoc ──► iframe
  trusted code          sandbox="allow-same-origin"
                        no allow-scripts
                        CSP default-src 'none'
                        CSP script-src 'none'
                        CSP connect-src 'none'
```

Untrusted markup appears only in the iframe. All parent-side dynamic text uses `textContent`. The preview is a snapshot, so no document is ever given a live streaming script.

## Determinism

- Chunks are sorted by `at`, with original index as a tie-breaker.
- Diagnostics are sorted by severity and de-duplicated by code and message.
- Tokenization runs on the concatenated string, not on timers or browser state.
- The replay loop's observed first text and height changes are separated from the engine's deterministic timings.

## Known limits

- The tokenizer is not a WHATWG tokenizer. It is designed for the common tree-construction cases that explain delivery problems.
- Snapshot replay does not reproduce network buffering, hydration, or exact paint timing.
- `allow-same-origin` is required to read the frame document; adding `allow-scripts` would break the isolation model.
