<p align="center">
  <img src="resources/branding/WhisperDesk.png" alt="Whisper logo" width="120">
</p>

# Whisper · Voice typing for Mac

[简体中文](README.md) · English

**Still have OpenAI API credits left this month? Why pay for another dictation subscription?**

<br>

If you like typing by voice with Typeless or Wispr Flow, give Whisper a try. Bring your own OpenAI API key and start talking.

Enable the Fn shortcuts, then tap `Fn` and think out loud. Change your mind mid-sentence? Just correct yourself. Tap again and the cleaned-up text appears at your cursor.

> **You say** “Um, tomorrow at two… actually, three. Let’s go over the new homepage. I’ll, I’ll drop the link in the group chat in a bit.”
>
> **You get** Let’s go over the new homepage tomorrow at 3 pm. I’ll drop the link in the group chat in a bit.

Use `Fn + Left Shift` to translate into one or two languages. Press `Fn + Space` to ask a question, or select text first and say “Replace tomorrow with Friday.”

## Whisper learns how you write

**Corrections carry over.** If you keep changing “Get Hub” to “GitHub” and save those corrections in History, Whisper can learn the spelling on your Mac. It can also learn how you space Chinese and English text and what punctuation you use at the end of chat messages. It remembers familiar names and terms, too.

## A different voice for each app

“Let’s go over the new homepage” works well in a group chat. In an email, you might prefer “Would you be available to review the new homepage tomorrow at 3 pm? I’ll share the link in the group chat shortly.” Whisper remembers the style you choose for each app and switches with you.

**Can’t describe your style? Pick it by reading a few examples.** Open Writing style to compare three versions of the same sample. Select “Try another” for a fresh take. When one feels close, choose “Refine this style” and try “Keep it short and a little less formal.” Save it just for that app when it sounds right.

## Give names and terms some context

**Use the current window.** If “Lisa Green” appears in a supported window and you say “Send the link to Lisa,” Whisper can check the spelling on your Mac. Turn on “Screen context” and give the app permission. No screenshots are taken.

**Pick up where you left off.** With “Use dictation history” enabled, Whisper searches the past hour of dictation on your Mac for clues that help the text model resolve ambiguous words. Enable “Learn from edits” and “Local edit history” as well to include spelling corrections made directly in authorized apps.

## You control what you share

**Your privacy deserves respect.** Your dictionary, the original text from your windows and full edit records stay on your Mac. When you use an online feature, Whisper sends the relevant provider only what that feature needs.

Whisper sends audio to OpenAI for transcription. In streaming mode, this happens as you speak. For text editing, your chosen provider receives the current transcript and relevant task settings. You can delete local history at any time.

Whisper includes the relevant writing instructions when editing text. Generating or refining a style sends built-in examples and your preferences to the text provider. Only if you enable “Use dictation history” can editing requests include up to two relevant dictation excerpts and three spelling correction pairs.

## Get started

[Download Whisper 0.18.1 for Apple silicon](https://github.com/Tiresiasel/Whisper/releases/download/v0.18.1/Whisper-0.18.1-macOS-arm64.zip). Unzip the archive and drag `Whisper.app` to Applications. This build is ad hoc signed and has not been notarized by Apple. macOS may block it on first launch.

### Build from source

On a Mac with Node.js 22.12 or later and Xcode Command Line Tools installed, run these commands from the project directory. Open `Whisper.app` at the path printed when the build finishes.

```sh
npm ci
npm run build
```

### First launch

**Speech transcription requires an OpenAI API key.** Connect OpenAI during setup and allow microphone and Accessibility access. Enable `Fn` or use the default shortcut, `Control + Option + Space`. Place your cursor in a text field to begin.

**Text processing** can use the OpenAI API or your existing ChatGPT subscription. Sign in with ChatGPT for editing, translation and answers. Whisper also supports your own DeepSeek or Google Gemini API key for text. You can turn off text editing to stay closer to what you said.

## License

Original project material is available under [MITNC-1.0 (MIT + NO CLAUDE)](LICENSE), a source-available license distinct from the standard MIT license. It applies only to original material the rights holder owns or is authorized to relicense. Third-party code, dependencies, assets, trademarks, datasets, papers, imported material and user content retain their respective rights and licenses. See [license scope](LICENSE-SCOPE.md).

The bundled Sign-in with ChatGPT Devkit, including local modifications, remains subject to its [noncommercial license](vendor/siwc-local/LICENSE). The root license grants no commercial rights to the Devkit.
