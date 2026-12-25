# Whisper 0.10.0 reference comparison

This is a historical baseline. See [Whisper 0.11.2 voice input](voice-input-0.11.md) for the current shortcut behavior, vocabulary policy, packaging and acceptance checks.

Reviewed on 16 December 2026 against the English macOS client of Typeless 2.16.0, the supplied capsule captures and public [release notes](https://www.typeless.com/help/release-notes/macos). The observations cover specific views and interactions. The product keeps the name Whisper and its own app icon. It uses local code, OpenAI API endpoints, the licensed sign-in SDK, Lucide icons and licensed Inter and Prompt fonts. The release excludes third-party application binaries, captures, private endpoints and the seed dictionary.

## Views and behavior

At 1728 × 1084 logical pixels, the measured sidebar starts at (8, 8) and is 202 × 1068. Main content begins at x 429 with width 1080. Each summary card is 393 × 84 and the chart is 802 × 298. Personalization starts at y 688. The settings sheet is 940 × 646 at (394, 219). History controls start at y 88 and y 245. Dictionary controls start at y 91 and y 148. The new-word dialog is 450 × 194. These are discrete layout checks. They cannot establish pixel identity across displays, localizations or states.

The compact capsule is 116 × 34 logical pixels, or 232 × 68 on a 2× display. Its 24 × 24 buttons flank ten waveform bars. The translation selector measures 231 × 39 and keeps English (UK) visible. The bottom center remains fixed as hints appear. The last minute shows a countdown. Cancel stops recording, with up to eight seconds to restore available audio. A restored request uses file transcription. Streaming cancellation does not recall prior uploads.

The main checks cover English and Chinese, both themes, narrow windows, first-run permissions, key replacement, settings rollback, visible shortcut labels, shortcut capture, Fn modes, language search and reordering, microphone switching, history filtering, audio, retry, retention, editing and dictionary import. An explicit permission is needed for macOS insertion. Starting with another application focused captures its target. The native helper compares the application, focused element and selection range when available before sending a paste and verifies the inserted range where supported. Unverifiable delivery keeps a copy action available. Uncertain Ask responses are presented to read. A failed text request retains the original transcript for copying, even when history is disabled.

## What differs

The [public Ultra description](https://www.typeless.com/pricing) describes the desired output. We found no verifiable provider model ID, routing policy or production prompt there. The adaptive profile, correction rules, insights, estimated time saved and personalization score are local implementations. The comparison excludes parity claims for server decisions, model accuracy, proprietary learning, all animation timings and every macOS focus edge case. User-facing cloud sync, remote account plans, referrals, billing, and phone or team services are out of scope. Local UI settings and OpenAI account controls serve Whisper’s actual connections.

## Synthetic acceptance

The machine-readable evidence was produced using fixed Chinese, English and mixed macOS speech from Tingting and Samantha. Requests went through fnox, with local test dictionaries and no personal recordings. Three inputs totaling 23.53 seconds were compared per delivery method. Word and character comparisons ignored case, spacing and punctuation. All three methods matched these normalized utterances.

| Delivery | Median after end of audio | Audio price per minute |
| --- | ---: | ---: |
| GPT-Live-Transcribe with low delay | 643 ms | USD 0.017 |
| GPT-Transcribe with a final commit | 1,044 ms | USD 0.0045 |
| GPT-Transcribe after recording with mixed-language hints | 1,708 ms | USD 0.0045 |

The first comparison stops before GPT cleanup. In a separate run with 214 synthetic terms a single Mandarin correction took 3,782 ms overall on a cold text connection and 2,044 ms with a prepared connection. A single pair cannot establish a general speedup. Across that prepared case and seven additional packaged-worker cases, median raw latency was 771.5 ms and median completion was 1,686 ms. Completion ranged from 1,119 to 2,044 ms. These intervals exclude microphone capture and OS paste.

| Case | Raw ms | Ready ms | Check |
| --- | ---: | ---: | --- |
| Mandarin correction | 758 | 2,044 | Friday, time, amount, negation |
| English | 640 | 1,119 | Clean dictation |
| Mixed Mandarin and English | 578 | 1,846 | Product names, acronyms, negative instruction |
| Translation | 844 | 1,996 | Single output |
| Bilingual | 661 | 1,638 | Both languages |
| Question | 816 | 1,734 | Display answer |
| Edit | 785 | 1,591 | Replace selected text |
| Draft | 797 | 1,624 | Compose at empty selection |

The eight cases passed their content checks. The seven explicit action checks also passed. Timings came from a packaged development candidate. Subsequent changes included handling more Chinese number expressions, copy recovery, setup, credential rollback and packaging. The release checks use mocks unless explicitly identified as live. No claims about noisy rooms, accents or relative accuracy against another provider follow from these observations.

Total estimated cost for all synthetic trials was USD 0.033929 before billing rounding. This is a calculation at [documented prices](audio-model-updates.md). Neither the billing pool nor the actual invoice was read. The two benchmark entry points require an explicit `--run` and access to the appropriate API project. They are excluded from regular tests.

## Release checks

The release passed 44 Node tests, the Swift shortcut state tests and six isolated Electron suites. The latter covered 6,972 ordered pairs drawn from 84 distinct target labels. The packaged smoke test used a virtual microphone, a simulated permission response and mock inference. It exercised 24 kHz live PCM collection, 16 kHz recovery audio, early cancellation, restoration expiry, duplicate retry protection, shortcut and storage rollback, answer handling and paste guards.

The signed Apple Silicon app and its independent ZIP extraction passed `codesign --verify --deep --strict`, version and bundle identifier checks, icon comparison, byte comparisons for 107 source and resource files and exclusion of personal files. The build accepts the existing ICNS artwork. Electron Packager also checks for optional Apple Icon Composer artwork, which this project does not use. The final packaged fnox worker listed the requested live, file, Luna and Sol models without generating additional audio or text.

The application is signed ad hoc for local use. It has no Apple notarization. This acceptance did not replace the installed app or exercise its private profile. The physical microphone, Fn key, Accessibility grant, login item and paste into a real third-party editor still require verification on the new signed build. On a Mac, focus a blank editable field, start dictation, say a short sentence and use the same key to finish. Test a second time while moving to a different field. The first should insert once. The second should offer a copy action without writing to the new field.
