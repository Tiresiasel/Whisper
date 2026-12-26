<p align="center">
  <img src="resources/branding/WhisperDesk.png" alt="Whisper logo" width="120">
</p>

# Whisper · Voice typing for Mac

[简体中文](README.md) · English


If you like typing by voice with Typeless or Wispr Flow, give Whisper a try. Bring your own OpenAI API key and start talking.

**[Download Whisper 0.18.1 for Apple silicon](https://github.com/Ownhelm/Whisper/releases/download/v0.18.1/Whisper-0.18.1-macOS-arm64.zip)** · [Setup](#get-started) · [Privacy](#you-control-what-you-share)

<img src="docs/media/en0.gif" width="100%" alt="From speech to text">

*Illustrations use Whisper’s recording animation with sample speech and output.*

<table>
<tr><td width="58%"><img src="docs/media/en1.gif" width="100%" alt="Think out loud"></td><td><h3>Think out loud</h3>After enabling <kbd>Fn</kbd>, tap once to start and again to finish. With text editing on, Whisper removes fillers and repeated words.</td></tr>
<tr><td><h3>Edit by voice</h3>Select a sentence, press <kbd>Fn</kbd> + <kbd>Space</kbd> and say “Change tomorrow to Friday.” The selection updates in place.</td><td width="58%"><img src="docs/media/en2.gif" width="100%" alt="Edit by voice"></td></tr>
<tr><td width="58%"><img src="docs/media/en3.gif" width="100%" alt="Speak Chinese, write English"></td><td><h3>Speak Chinese, write English</h3>Choose English as the target language. Press <kbd>Fn</kbd> + <kbd>Left Shift</kbd> and say “明天下午三点见。” The translation appears at your cursor.</td></tr>
<tr><td><h3>A different voice for each app</h3>Save separate styles for Messages and Mail. The same invitation becomes a quick chat message or a polite email.</td><td width="58%"><img src="docs/media/en4.gif" width="100%" alt="A different voice for each app"></td></tr>
</table>

## Get started

[Download the app](https://github.com/Ownhelm/Whisper/releases/download/v0.18.1/Whisper-0.18.1-macOS-arm64.zip). Unzip the archive and drag `Whisper.app` to Applications. This build is ad hoc signed and has not been notarized by Apple. macOS may block it on first launch.

**Speech transcription requires an OpenAI API key.** Connect OpenAI during setup and allow microphone and Accessibility access. Enable `Fn` or use the default shortcut, `Control + Option + Space`. Place your cursor in a text field to begin.

### Connect your AI services

**Text processing** can use the OpenAI API or your existing ChatGPT subscription. Sign in with ChatGPT for editing, translation and answers. Whisper also supports your own DeepSeek or Google Gemini API key for text. You can turn off text editing to stay closer to what you said.

<p align="center"><img src="docs/media/en-api.png" width="620" alt="Providers"></p>

### Fn shortcuts

| Action | Shortcut | How it works |
| :--- | :--- | :--- |
| Dictate | <kbd>Fn</kbd> | Tap again to insert the text at your cursor. |
| Translate | <kbd>Fn</kbd> + <kbd>Left Shift</kbd> | Speak once and get one or two translations. |
| Ask or edit | <kbd>Fn</kbd> + <kbd>Space</kbd> | Ask a question, or select text and say “Replace tomorrow with Friday.” |

## Make Whisper yours

**Can’t describe your style? Pick it by reading a few examples.** Open Writing style to compare three versions of the same sample. Select “Try another” for a fresh take. When one feels close, choose “Refine this style” and try “Keep it short and a little less formal.” Save it just for that app when it sounds right.

<img src="docs/media/en-style.png" width="100%" alt="Compare three writing styles for Mail">

**Corrections carry over.** If you keep changing “Get Hub” to “GitHub” and save those corrections in History, Whisper can learn the spelling on your Mac. It can also learn how you space Chinese and English text and what punctuation you use at the end of chat messages. It remembers familiar names and terms, too.

**Use the current window.** If “Lisa Green” appears in a supported window and you say “Send the link to Lisa,” Whisper can check the spelling on your Mac. Turn on “Screen context” and give the app permission. No screenshots are taken.

**Pick up where you left off.** With “Use dictation history” enabled, Whisper searches the past hour of dictation on your Mac for clues that help the text model resolve ambiguous words. Enable “Learn from edits” and “Local edit history” as well to include spelling corrections made directly in authorized apps.

<details>
<summary>View Dictionary and Writing & Learning settings</summary>

<img src="docs/media/en-dictionary.png" width="333" alt="Dictionary">

<img src="docs/media/en-context.png" width="100%" alt="Writing and learning">

</details>

## You control what you share

**Your privacy deserves respect.** Your dictionary, the original text from your windows and full edit records stay on your Mac. When you use an online feature, Whisper sends the relevant provider only what that feature needs.

**Transcription** sends audio to OpenAI. In streaming mode, audio is sent as you speak.

**Text editing** sends the current transcript, task settings and applicable writing instructions to your chosen text provider. When you generate or refine a style, the provider receives built-in samples and your preferences.

**Dictation history** is optional. Only when you enable “Use dictation history” can Whisper include up to two relevant excerpts and three spelling correction pairs in an editing request. You can delete local history at any time.

## FAQ

**Can I dictate without Fn?** Yes. Use the default shortcut, `Control + Option + Space`.

**Is signing in with ChatGPT enough?** Transcription still requires an OpenAI API key. A ChatGPT subscription can handle editing, translation and answers.

<details>
<summary>Build from source</summary>

On a Mac with Node.js 22.12 or later and Xcode Command Line Tools installed, run these commands from the project directory. Open `Whisper.app` at the path printed when the build finishes.

```sh
npm ci
npm run build
```

</details>

## Support Whisper

If Whisper saved you a subscription fee, why not send a few tokens my way?

## License

Original project material is available under [MITNC-1.0 (MIT + NO CLAUDE)](LICENSE), a source-available license distinct from the standard MIT license. It applies only to original material the rights holder owns or is authorized to relicense. Third-party code, dependencies, assets, trademarks, datasets, papers, imported material and user content retain their respective rights and licenses. See [license scope](LICENSE-SCOPE.md).

The bundled Sign-in with ChatGPT Devkit, including local modifications, remains subject to its [noncommercial license](vendor/siwc-local/LICENSE). The root license grants no commercial rights to the Devkit.
