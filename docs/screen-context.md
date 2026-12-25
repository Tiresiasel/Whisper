# Whisper 0.13.0 screen context verification

Screen context requires an enabled app under Settings → Read access. New installs start with no allowed apps and screen context off. The initial Accessibility request batches the window and focus handles. Text extraction runs once after gesture confirmation and microphone startup. A separate worker checks the original process, focused window, control and available selection offsets. It inspects up to 480 UTF-16 units near the caret, with a combined budget of 4,096 units and 96 nodes. Its 300 ms deadline is checked between calls. System calls can outlast that deadline. The microphone and the final insertion never wait for the term request.

The native helper returns up to 48 terms. A per-recording index matches distinctive spelling, explicit letters, a limited set of acronyms, code identifiers in editors, and constrained sound matches. Ambiguous matches are skipped. Manual rules and prior corrections have priority. The app discards pending results on cancellation and never reuses them for recovery or history retry. Screen text is absent from speech and refinement requests. Applied corrections are part of the final text and follow normal history settings.

Common browsers, browser sites, background launchers and sensitive apps are excluded from the app picker. There is no screenshot or OCR fallback. Unsupported controls and clipped labels may yield no terms. Hidden text filtering and detection of sensitive fields depend on the accessibility tree and heuristics. A change of target during sampling discards the result. Subsequent focus changes remain subject to the existing paste guard.

## Reproducible checks

Run `npm test`, `npm run test:native`, `npm run test:desktop` and the packaged app with `--smoke-test`. The local release passed 124 Node tests, the Swift checks, seven desktop suites and packaged smoke tests. The smoke test withholds a synthetic response until after insertion, then tests a timely response in the next recording. The original transcript remains intact. Provider tests use simulated responses.

After `npm run build:native`, run `node scripts/test-reading-window.mjs` and `node scripts/test-context-editor.mjs` from an Accessibility-enabled test host. The synthetic native window returned eight terms, rejected moved cursors, reused targets and sensitive input, and allowed concurrent helper commands. Across eight pairs, median initial snapshot time was 1.95 ms off and 1.50 ms on. Background sampling took 11–33 ms. The synthetic Electron editor recovered visible terms with an empty and populated input in 84 and 31 ms respectively. Hidden and offscreen test terms were excluded. Repeat on target hardware before interpreting small timing differences.

Run `node scripts/benchmark-screen-context.mjs` for a synthetic mixed-language short sentence with 48 candidates. Over 500 warm runs the median index preparation time was 0.027 ms. Local formatting took 0.014 ms without the index and 0.068 ms with it. These measurements exclude the network, microphone and paste. They do not establish real speech accuracy or end-to-end latency.

The 0.13.0 build retained the installed 0.12.0 recorder stylesheet to isolate unrelated concurrent capsule work. The local Apple signature, native helper, 121 packaged files and prior settings, dictionary, edits and history were verified after installation.
