# Shellfirst

**A streaming HTML analyzer that shows when the shell, first text, gaps, and blocking resources actually arrive.**

Shellfirst replays a recorded HTML chunk stream and turns it into an inspectable delivery timeline. It answers the questions a finished page cannot: did the shell arrive first, did a proxy hold the stream open, did a stylesheet block the first paint, and did the server end the document cleanly?

![Shellfirst timeline](docs/evidence/shellfirst-desktop.png)

## Quick start

```bash
npm install
npm start
# open http://127.0.0.1:4174/
```

The app is plain HTML, CSS, and ES modules. There is no framework and no build step.

## Input format

Paste an array of chunks into the editor:

```json
[
  { "at": 0, "html": "<!doctype html><html><head>...</head><body>" },
  { "at": 120, "html": "<main><h1>Orders</h1>" },
  { "at": 480, "html": "</main></body></html>" }
]
```

`at` is the recorded arrival time in milliseconds. `html` is the markup delivered in that chunk. Click **Run replay** to watch the document assemble at the selected speed.

## What it measures

| Metric | Definition |
|---|---|
| Shell boundary | The first `</head>` or `<body>` token in the concatenated stream. |
| First text | The first non-whitespace text token outside the head. |
| Chunks | Number of recorded chunks after sorting by arrival time. |
| Encoded size | UTF-8 byte length of all chunks. |
| Gap | Difference between consecutive arrival times. |

The engine tokenizes the concatenated stream and maps every token back to the chunk that delivered it. This is why it can report a late doctype, a shell that arrives after content, or an unclosed element at the end of a stream.

## Findings

- `NO_DOCTYPE` / `LATE_DOCTYPE`
- `NO_SHELL_BOUNDARY` / `SHELL_LATE`
- `FIRST_CONTENT_LATE` / `CONTENT_BEFORE_SHELL` / `SHELL_FIRST`
- `LONG_GAP` / `LARGE_CHUNK` / `EMPTY_CHUNK` / `NO_STREAMING`
- `UNCLOSED_TAG` / `STREAM_ENDED_EARLY` / `BODY_NEVER_CLOSES`
- `ORPHAN_END_TAG` / `MISMATCHED_END_TAG` / `HTML_AFTER_CLOSE`
- `BLOCKING_SCRIPT` / `BLOCKING_STYLESHEET` / `REMOTE_RESOURCE` / `RESOURCE_IN_SHELL`
- `DUPLICATE_ATTRIBUTE` / `NON_MONOTONIC_TIMING`
- `CHUNK_COUNT` / `STREAM_BYTES` / `SHELL_COMPLETE` / `FIRST_CONTENT`

## What the replay is — and is not

The replay applies accumulated chunks to a sandboxed iframe at the recorded times. It is a **snapshot replay**, not a network capture and not a browser paint trace. The browser can repaint between snapshots, so the preview demonstrates document assembly rather than exact first-paint timing.

The findings come from the recorded chunk script. If your stream was captured with a proxy or server log, Shellfirst can analyze it. If you need real paint timings, use this tool alongside browser performance traces.

## Security

- The preview iframe uses `sandbox="allow-same-origin"` and does not allow scripts.
- The preview document carries `default-src 'none'; script-src 'none'; connect-src 'none'`.
- Scripts, forms, `<iframe>`, `<object>`, `<embed>`, `<base>`, inline event handlers, and meta refresh are removed before rendering.
- Remote stylesheets are removed; remote images are blocked by CSP. Both are reported as findings.
- No pasted markup is uploaded or sent over the network.

`allow-same-origin` is needed only to read the accumulated document for the replay status. Do not add `allow-scripts`.

## Development

```bash
npm test              # 17 engine tests
npm run test:browser  # Chrome smoke, replay, security, accessibility, responsive checks
```

`CHROME_PATH` can point to a different Chromium executable.

## Limits and non-goals

- Not a WHATWG tokenizer. Raw text, comments, doctypes, tags, and quoted attributes are handled; exotic malformed markup is reported rather than conformantly recovered.
- Not a performance trace. Shell and first-text times come from the recorded chunk script.
- No framework-specific interpretation. React Suspense boundaries, RSC payloads, and hydration are just markup to this tool.
- No content analysis after hydration.

## License

MIT. See [LICENSE](LICENSE).
