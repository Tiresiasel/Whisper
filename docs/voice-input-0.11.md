# Whisper 0.11 voice input

Tested on macOS arm64, 17 December 2026. See the synthetic inputs and results, the [earlier layout comparison](typeless-parity.md) and the [model and pricing notes](audio-model-updates.md).

## Keyboard and delivery

The macOS [Dictate](https://www.typeless.com/help/quickstart/dictate) and [Translate](https://www.typeless.com/help/quickstart/translate) guides describe the two-tap interaction. The [local client analysis](reverse-engineering/audio-protocol.md) records the separate long-press branch. Whisper follows these cases using its own Swift event handler and JavaScript state machine.

| Gesture while idle | Expected behavior |
| --- | --- |
| Tap Fn | Dictate until the next Fn press. |
| Tap Fn + left Shift | Translate to the current destination language. The capsule can change the language. |
| Tap Fn + Space | Ask about a selection or make a voice request. Only an explicit, valid replacement action can edit a selection. |
| Hold a supported chord for at least 600 ms | Discard the local pre-roll, show shortcut guidance and hide it on release. No audio submission or history entry for the hold. |
| Add an unrelated key before release | Discard the pending action. Continue delivering the unrelated key normally. |
| Press Esc while recording | Cancel. When audio is available, undo is offered for up to eight seconds. Already transmitted audio cannot be recalled. |

A physical Fn down starts local capture. Adding a second key changes mode on the same pending recording. Only a short release of the complete chord authorizes streaming. The first 300 ms are debounced against accidental repeated starts. A delayed JS timer still uses native event timestamps to reject a long press. The detector reports the recognized gesture and time. Typed characters never enter its messages.

Keep the cursor in the original editor. Paste checks the target process, accessible element and known selection range. Unsupported editors may offer only copy or an unverified paste. The helper requests selected text only for Ask. The system authorization check now reads the accessibility flag alone. A settings refresh does not inspect other apps' input fields.

## Quiet completion in 0.11.3

During an undecided Fn chord, the microphone can buffer locally while the overlay stays hidden. Only a confirmed tap may start the sound or mute system audio. After a hold, releasing the keys closes the shortcut guide. No timed reminder interrupts dictation. A deliberate hover can reveal the button shortcut. The last minute still shows the remaining time.

Stopping, recognition and rewriting use one three-dot indicator. Reduced motion disables the animation. The target selector closes with the recording. While a request is cancellable the capsule offers Cancel. Once saving starts, that control disappears.

| Outcome | Visible response | Recovery |
| --- | --- | --- |
| Paste verified | Close before handing off to the native helper | Paste last result or retained history |
| Paste sent without confirmation | Same quiet close | Home also retains a copy action |
| Paste blocked, failed or disabled | Copy text for six seconds | Home and Paste last result |
| Cancellation with audio | Undo for up to eight seconds | Start a new recording to discard it |
| No recoverable audio | Close without a notification | None |
| Answer or failed text processing | Selectable card with Copy | Original speech stays separate from a completed result |

Release builds pin one Apple identity locally and check the identifier and certificate of both executables. See [Apple TN3127](https://developer.apple.com/documentation/technotes/tn3127-inside-code-signing-requirements) for the relationship between code identity and macOS privacy decisions. A change from ad hoc signing may require new consent. The build does not submit the app for notarization.

## Writing and vocabulary

**Match the app** recognizes messaging, work chat, mail, notes, document, coding and assistant destinations locally. For supported browsers, a known HTTPS host can yield a destination label when the browser exposes it through Accessibility. Unknown web destinations use neutral formatting and do not share learned vocabulary. The model receives style directions. The browser URL, window title and recipient are excluded. Explicit application preferences take precedence. Dictation preserves language changes, technical spellings, corrections, uncertainty and conditions. Translation respects regional targets. Ask uses separate actions for reading, replacing and drafting.

The [reference dictionary guide](https://www.typeless.com/help/quickstart/history-and-dictionary) describes learning from edits after insertion. Whisper leaves this optional behavior off by default. Its two enabled learning sources are retained dictation and explicit corrections in History. Neither requires monitoring the target after insertion.

- **Frequent** counts a candidate once per successful dictation in the same app. Retries share their recording's identity. Translation, Ask, failures and generated replies supply no evidence. The scan considers up to 200 recordings, at most 6,000 characters each, stopping once the running text budget reaches 180,000 characters. Sensitive phrases, common words, links and code are filtered heuristically.
- Three independent uses in that destination qualify a term. An unambiguous single spelling correction saved in History can qualify immediately. Correcting one word does not create a global search-and-replace rule. Repeated separate corrections can inform later examples.
- Unpinned suggestions expire with their supporting records. Forgetting a suggestion suppresses it by a local hash and removes the associated correction example. Pinning adds a normal dictionary entry for use across applications. A manual word remains saved if history is cleared.
- The transcription request uses up to 250 ranked hints including at most 40 inferred entries. The [Realtime transcription guide](https://developers.openai.com/api/docs/guides/realtime-transcription) describes recognition hints. They influence recognition without guaranteeing a spelling. Text cleanup receives only matching glossary entries and up to four relevant manual edits in that destination. No cloud dictionary or history synchronization is implemented.

## Regression fixes

While verifying 0.11.0, a real login SDK notification caused a second state read, another notification and a blank window. The app now publishes changed session state once and updates the renderer from that snapshot. In API mode, opening the home screen, permission settings or setup guide no longer unlocks the optional ChatGPT session. Explicit sign-in checks for a saved session first. Missing microphone permission and a missing API connection have distinct prompts. A newly granted Accessibility permission triggers one attempt to restore the selected Fn bindings. If the attempt fails, the manual retry remains available. Pending Fn permission no longer prevents unrelated settings changes.

In a 0.11.1 synthetic trial, one short English request echoed a structured input object. A keyword-only check incorrectly accepted it. In 0.11.2 plain speech without auxiliary data goes to the text model as plain text. A response that resembles the request is checked before it can reach the editor, history or live UI. Only an independently confirmed original dictation can be recovered from a copied object. An unexpected translation, edit or malformed response leaves the target untouched and retains the source transcript for recovery. The packaged checks now inspect formatting and actions in addition to matched words.

## Verification of 0.11.3

On 17 December 2026 the arm64 release passed 76 Node tests, the Swift shortcut suite and six isolated Electron suites. Tests covered 6,972 ordered translation pairs, hover and countdown timing, reduced motion, silent completion, unverified delivery, recovery, and an eight-second cancellation timeout. The synthetic gesture test counted sound and mute requests for accepted taps and excluded holds. The paste test checked that a visible native window had closed before the simulated paste handler ran. It also checked that the last result remained available. The real application and the separately extracted zip each passed the isolated smoke test.

The packaged provider worker also ran seven synthetic speech cases through fnox. Raw text, action routing, plain text and semantic checks passed for all seven. Median time after the last audio chunk was 864 ms to raw text and 1,747 ms including text processing, excluding insertion. Estimated API usage for that run was USD 0.013186. The cases cover two dictations, two translations, a question, a selected-text replacement and a draft. These timings describe a small live trial. The suite uses synthetic speech and does not measure personal accent accuracy or physical keystrokes.

## Verification of 0.11.2

Two opt-in checks made real API requests. Both used fixed, non-private examples. The macOS voices were Samantha and Tingting. Destination labels and vocabulary were synthetic. The test scripts do not load a user profile.

| Check | Result |
| --- | --- |
| Four destinations, one mixed utterance | WeChat kept one paragraph. Slack and Notes separated two tasks. Mail separated the greeting, tasks and closing. All retained Friday at 3.30 pm after a correction, the 20,300 yuan budget, review API, GitHub and the instruction to wait before launch. |
| Three additional text cases | A short reply stayed short. The mixed request kept its prerequisite. The corrected English percentage was 50%. |
| Two identical synthetic clips with and without hints | The English project name was heard as Sidewave without hints and ByteWeave with hints inferred from three test records. Both versions of the bilingual clip kept GitHub, OpenAI, API and the negative instruction. |
| Seven packaged audio cases | Seven normalized transcripts, seven checks on meaning, seven format checks and seven routing checks passed. Coverage includes English, mixed dictation, translation, bilingual output, a question with selected text, an explicit replacement and drafting. |

The packaged cases used a prepared text connection. Median latency from the last audio frame was 808 ms to the transcript and 1,925 ms through text processing. The two final checks cost an estimated USD 0.025184 combined at the [reviewed rates](audio-model-updates.md). The estimate excludes earlier diagnostic runs. These small samples establish particular behaviors. They do not measure general word error rate, human microphone capture, physical keyboard behavior or OS insertion latency. No proprietary server implementation, hidden prompt, exact model equivalence or entitlement to API credits has been established.

To reproduce the offline checks, follow the [build steps](../README.md). The following additional live checks are billable. The first command takes the API key from fnox. The packaged worker locates fnox itself.

```sh
fnox exec --only OPENAI_API_KEY -- node scripts/benchmark-context.mjs --run
ELECTRON_RUN_AS_NODE=1 dist/Whisper-0.11.2/Whisper-darwin-arm64/Whisper.app/Contents/MacOS/Whisper scripts/benchmark-packaged.cjs --run
```

For the final on-device check, choose an empty field, tap Fn, speak a sentence and tap Fn again. Confirm one insertion. Move to another field during a second attempt and confirm that the target is left alone. Holding the shortcuts should show guidance and leave history unchanged. Inspect the language menu and cancel a translation and an Ask request. Permission prompts after a local signing change must be handled on the Mac.
