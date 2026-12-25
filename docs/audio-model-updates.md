# Audio model policy for Whisper 0.12.0

Reviewed 16 December 2026. This release defaults to **Stream · Fastest**. The file-model checker and the live-mode selector are independent. A model list confirms visibility only. Require compatible documentation and a non-private synthetic request before adding a family.

## Delivery and price

[GPT-Live-Transcribe](https://developers.openai.com/api/docs/models/gpt-live-transcribe) uses one 24 kHz, mono, signed PCM stream with low delay, no automatic turn detection and one final commit. Price at review was USD 0.017 per audio minute. [GPT-Transcribe](https://developers.openai.com/api/docs/models/gpt-transcribe) costs USD 0.0045 per minute in balanced streaming and file mode. One hour of audio at the two prices costs USD 1.02 or USD 0.27, before text generation. Audio sent during a stream cannot be recalled. Cancellation closes the connection. A user-initiated undo or retry submits the completed WAV as a new request.

See the [Realtime transcription guide](https://developers.openai.com/api/docs/guides/realtime-transcription) and [speech-to-text guide](https://developers.openai.com/api/docs/guides/speech-to-text). File uploads use 16 kHz mono WAV. GPT-Transcribe accepts explicit language selections. File, live and retry requests send no vocabulary, memory, selection, usage history, app identifiers or extracted terms. Recognition requests contain the recording and fixed or allowlisted transcription parameters. Text processing can receive the current raw transcript, task and explicit language choices. Apply [personalization](visible-vocabulary.md) locally after the last provider request. Keep personal vocabulary out of model probes and benchmarks, too.

The file allowlist prefers `gpt-transcribe`. Both provider shutdown metadata and the explicit [deprecation schedule](https://developers.openai.com/api/docs/deprecations) exclude retired models. The reviewed retirement date for `whisper-1`, `gpt-4o-transcribe` and `gpt-4o-mini-transcribe` is 26 February 2027. Manual pins are kept and their sunset is displayed. Change a retired pin explicitly. Unknown aliases, diarization, preview and live-only models cannot win file selection by name or creation time.

## Text quality and credentials

The default Ultra policy prefers [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna) for simple short dictation and [GPT-6.2 Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol) for complex or mixed content, translations and questions. Standard uncached text prices per million input and output tokens were USD 0.10 and 0.50 for Luna and USD 2 and 10 for Sol. Explicit manual choices win. [Responses WebSocket mode](https://developers.openai.com/api/docs/guides/websocket-mode) allows opening a connection during speech. No text is submitted until transcription completes. Before submission, an unavailable socket can be replaced with HTTPS. After submission there is no automatic repeat.

fnox starts a private worker with `fnox exec --only OPENAI_API_KEY`. The renderer sees connection status. The worker only supports the fixed OpenAI model, transcription and text operations. An explicitly chosen credential source remains selected. Local key entry uses macOS-backed encryption. Existing chat login and the encrypted file keep their historical storage identity.

[Subscriber API grants](https://developers.openai.com/api/docs/guides/chatgpt-api-credits) cover eligible API use, including Realtime and Responses, billed to the linked organization. Check [Credit grants](https://platform.openai.com/settings/organization/billing/credit-grants) for that organization. A project key alone cannot confirm eligibility, receipt, remaining balance or which pool a request consumed. Purchases can cover usage after a grant is depleted. [Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) is optional for supported text processing and does not authorize audio transcription.

Keep raw synthetic reports outside Git and publish only reviewed aggregate results. See [acceptance scope](typeless-parity.md) before interpreting the numbers.
