# Whisper 0.12.0 verification

The baseline is 0.11.3. See the [acceptance criteria](../visible-vocabulary.md). This report contains aggregate checks on synthetic fixtures. Keep captures, personal data, generated packages, signing identities and raw logs outside version control.

## Release checks

All 116 Node tests, both Swift suites and seven isolated desktop suites passed. The UI tests exercised 6,972 bilingual combinations. They compared recording, stopping, transcription, formatting and final insertion against a single 116 × 34 capsule, including the position of the cancel control. The initial microphone window hid after the idle interval. Active turns and recoverable results have independent lifetimes.

The packaged app and a freshly extracted zip passed the isolated smoke test. Both signatures and the helper matched their expected designated requirements across the upgrade. The installed bundle verifier checked 120 source and resource files and found no unexpected private files. An independent run against the installed archive’s JavaScript modules passed 113 tests. The three release signing tests ran in the source tree. The clipboard policy test also inspects the corresponding native source.

The synthetic macOS accessibility window emitted only the five expected terms. Switching off cancelled pending work. Editable and sensitive text were excluded. The simulated Fn and insertion suite tested tap, hold, release order, cancellation, stale targets, failure paths and recovery. Installation checks verified permission status, shortcut registration, the system Fn preference and preservation of prior data. A physical keyboard and a human speaking into a live service were outside these automated checks.

## Privacy and resource limits

The isolation tests compare live session parameters, multipart fields and text requests with and without synthetic private context. Local dictionaries, app identity, observed terms, learned preferences, edits and selections do not enter model requests. Model authentication is separate from request content. An explicitly initiated cloud recording sends audio, including anything spoken aloud. Optional text processing uses the current unpersonalized transcript. A sensitive-text check after transcription cannot retract microphone audio. The verification suite used simulated provider responses. No production keys, real recordings or external packet captures were needed for these comparisons.

The local reading cache held 384 synthetic terms and eight observations each in 94,465 bytes. The ninth round did not grow the file. Clearing removed it. A short helper sample showed no measured CPU-time increase over 12 seconds with learning off, about 0.03 CPU seconds for activation and the first synthetic read, and no measured increase over 16 seconds after exit. This sample does not measure long-term battery drain.

With 50,000 synthetic entries, cold index construction took about 0.33 seconds for the Latin fixture and 0.59 seconds for the mixed fixture. Median local formatting time for a short phrase was about 0.17 and 0.24 milliseconds respectively over 40 warm runs. These measurements exclude audio processing and network latency.

## Standards

The first review found one explicit issue. Dropping an oversized label before sensitive-content checks let adjacent words survive. The native reader now rejects the batch on either size limit. The four design observations concerned different exclusion rules, duplicate permission prompts, repeated suggestion limits and duplicate screen bounds. Both readers now use a common test corpus. Permission handling, the limit and Swift bounds logic have been consolidated.

The second review identified three explicit issues. An unrelated setting could trigger a model lookup, an ordinary Chinese word could be treated as a name, and a cached reading spelling could remain effective past its two-hour window. Settings saves no longer look up ChatGPT models. Chinese automatic sound corrections require name cues. Per-app indexes expire with their earliest eligible observation. The additional design observation concerned duplicate edit extraction. The two consumers now share a segmented difference function and retain independent acceptance rules.

## Spec

The first review identified five gaps. Oversized sensitive labels could be skipped, a delayed request could retain revoked context, a disconnected helper could stop retention cleanup, a Unicode path could be edited and a selection could pull in an old reading term. The reader rejects unchecked batches. Retention is independent of helper availability. Provider requests exclude all learned inputs. Local application happens after provider work. Unicode paths are protected, and selection commands have a separate on-device path.

The second review found four gaps. Learning changes could contact the model directory, an ordinary phrase could trigger a near-sound edit, a qualified command or substring match could alter the selection and a cached term could outlive the freshness check. Regression tests cover all four. Literal replacement now uses word boundaries, protects code and links and rejects uncertain or compound requests. Unsupported local commands preserve the selection. Sound matching uses transcription spelling and cannot verify acoustic identity.

Standards had five initial and four follow-up findings, with the unchecked sensitive batch the most serious. Spec had five initial and four follow-up findings, with stale private context at the provider boundary the most serious.
