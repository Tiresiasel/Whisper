// Opt-in, paid acceptance. Run with the packaged binary in Node mode. The worker requests
// only OPENAI_API_KEY from fnox. No audio, dictionary, account or app state is read from a user profile.
const fs = require('node:fs/promises'),
  os = require('node:os'),
  path = require('node:path');
const { pathToFileURL } = require('node:url');
const { execFileSync } = require('node:child_process');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
if (!process.argv.includes('--run') || !process.versions.electron || !process.env.ELECTRON_RUN_AS_NODE) {
  console.error('Requires the packaged binary in Node mode and --run');
  process.exit(2);
}
const compact = (text) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
const trials = [
  {
    id: 'english',
    mode: 'dictate',
    voice: 'Samantha',
    source: 'Please send the project notes to the team by Friday.',
    check: (out) => compact(out) === compact('Please send the project notes to the team by Friday.'),
  },
  {
    id: 'mixed',
    mode: 'dictate',
    voice: 'Tingting',
    source: '下周一在 GitHub 上提交 Whisper 的更新，记得检查 OpenAI 的 API，不要修改 README 文件。',
    check: (out) =>
      ['下周一', 'GitHub', 'Whisper', 'OpenAI', 'API', 'README'].every((s) =>
        compact(out).includes(compact(s)),
      ) && /不要|别|无需|不修改/.test(out),
  },
  {
    id: 'translate',
    mode: 'translate',
    voice: 'Tingting',
    source: '请把会议改到周五下午三点，先别发邮件。',
    check: (out) =>
      /Friday/i.test(out) &&
      /3|three/i.test(out) &&
      /mail/i.test(out) &&
      /not|n['’]t|hold off|avoid/i.test(out),
  },
  {
    id: 'bilingual',
    mode: 'translate',
    voice: 'Samantha',
    source: 'The meeting starts at ten tomorrow morning.',
    settings: {
      translationOutput: 'bilingual',
      targetLanguage: 'English (UK)',
      secondaryTargetLanguage: 'Chinese (Simplified)',
    },
    check: (out) =>
      /tomorrow/i.test(out) &&
      /10|ten/i.test(out) &&
      /明/.test(out) &&
      /十|10/.test(out) &&
      out.search(/tomorrow/i) < out.search(/明/),
  },
  {
    id: 'question',
    mode: 'ask',
    voice: 'Samantha',
    source: 'What is two plus two? Give the answer as a single digit.',
    action: 'answer',
    check: (out) => compact(out) === '4',
  },
  {
    id: 'selection-edit',
    mode: 'ask',
    voice: 'Samantha',
    source: 'Replace Friday with Monday in the selected sentence. Keep everything else exactly the same.',
    selection: 'We will meet on Friday at noon.',
    action: 'replace',
    check: (out) => compact(out) === compact('We will meet on Monday at noon.'),
  },
  {
    id: 'draft',
    mode: 'ask',
    voice: 'Samantha',
    source: 'Draft a one sentence reply confirming I will attend the meeting on Friday.',
    action: 'draft',
    check: (out) => /Friday/i.test(out) && /attend|there|join|confirm|make it/i.test(out),
  },
];
async function synthesize(folder, trial) {
  const base = path.join(folder, trial.id);
  execFileSync('/usr/bin/say', ['-v', trial.voice, '-r', '165', '-o', base + '.aiff', trial.source], {
    stdio: 'ignore',
  });
  execFileSync(
    '/usr/bin/afconvert',
    ['-f', 'WAVE', '-d', 'LEI16@24000', '-c', '1', base + '.aiff', base + '.wav'],
    { stdio: 'ignore' },
  );
  const wav = await fs.readFile(base + '.wav');
  const offset = wav.indexOf('data', 36);
  if (offset < 36) throw Error('Missing wave data');
  const pcm = wav.subarray(offset + 8, offset + 8 + wav.readUInt32LE(offset + 4));
  if (pcm.length < 48000 || pcm.length > 48000 * 16 || pcm.length % 2) throw Error('Duration outside limit');
  return pcm;
}
async function main() {
  const archive = path.resolve(path.dirname(process.execPath), '../Resources/app.asar');
  const load = (name) => import(pathToFileURL(path.join(archive, 'src', name + '.mjs')).href);
  // This developer-only transport stays in the source checkout.
  const { findFnox, startFnox } = await import('../src/fnox.mjs');
  const { defaults, Store } = await load('core');
  const { privateTurn } = await load('private-turn');
  const { refinementRequest, selectTextModel, routeResult } = await load('intelligence');
  if (
    !defaults.liveAudio ||
    defaults.streamModel !== 'gpt-live-transcribe' ||
    defaults.textProvider !== 'api' ||
    defaults.quality !== 'ultra'
  )
    throw Error('Unexpected defaults');
  const dictionary = [
    'GitHub',
    'Whisper',
    'OpenAI',
    'API',
    'README',
    'fixed effects',
    ...Array.from({ length: 208 }, (_, i) => 'SampleTerm' + i),
  ].map((term) => ({ term, aliases: [] }));
  const store = new Store('/unused');
  store.data.dictionary = dictionary;
  store.data.settings.alwaysWords = ['Whisper', 'GitHub', 'OpenAI'];
  const program = await findFnox();
  if (!program) throw Error('Missing fnox entry for OPENAI_API_KEY');
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'whisper-synthetic-'));
  let agent,
    estimatedUSD = 0,
    reserved = 0;
  const completed = [];
  try {
    agent = await startFnox(program);
    const available = await agent.check({
      audioModel: defaults.audioModel,
      audioModelMode: defaults.audioModelMode,
    });
    if (
      !available.liveAvailable ||
      !['gpt-6-luna', 'gpt-6.2-sol'].every((id) => available.textModels.includes(id))
    )
      throw Error('Models unavailable');
    for (const trial of trials) {
      if ((reserved += 0.021) > 0.15) throw Error('Budget cap reached');
      const pcm = await synthesize(folder, trial),
        settings = { ...defaults, ...trial.settings };
      const signal = AbortSignal.timeout(70000);
      const context = {
        bundleId: 'org.example.editor',
        appName: 'Test editor',
        selection: trial.selection || '',
        hasSelection: !!trial.selection,
      };
      const channel = agent.prepareText(),
        live = agent.openLive({ ...store.recognition(context, settings), signal });
      try {
        for (let i = 0; i < pcm.length; i += 4096) {
          const chunk = pcm.subarray(i, i + 4096);
          live.append(chunk);
          await wait(chunk.length / 48);
        }
        const stop = performance.now();
        const raw = await live.finish();
        const rawMs = Math.round(performance.now() - stop);
        const text = raw,
          mode = trial.mode;
        const local = privateTurn(mode, raw, context, settings.interfaceLanguage);
        const model = local ? 'local' : selectTextModel(settings, mode, raw, available.textModels);
        if (!text || text.length > 350) throw Error('Unexpected input');
        let result = local,
          input = 0,
          output = 0,
          transport = 'local';
        if (!local) {
          const request = refinementRequest({ mode, text: raw, settings });
          if (request.input !== raw || Buffer.byteLength(JSON.stringify(request)) > 3600)
            throw Error('Unexpected request');
          const response = await channel.submit({
            model,
            mode,
            request,
            signal,
            quality: settings.quality,
            maxOutputTokens: 350,
          });
          result = routeResult(mode, response.text, context, raw);
          result.text = store.personalize(result.text, context, mode);
          ({ input_tokens: input, output_tokens: output } = response.usage);
          transport = response.transport || 'https';
        }
        const totalMs = Math.round(performance.now() - stop);
        estimatedUSD +=
          (pcm.length / 48000 / 60) * 0.017 +
          ((input + 5 * output) * (model === 'gpt-6-luna' ? 0.1 : 2)) / 1e6;
        completed.push({
          id: trial.id,
          seconds: +(pcm.length / 48000).toFixed(2),
          model,
          rawMs,
          totalMs,
          transport,
          action: result.action,
          rawMatch: compact(trial.source) === compact(raw),
          plainTextCheck: !/[{}]|```|"(?:examples|dictionary|soundAlikes|dictation|selectedText)"/i.test(
            result.text,
          ),
          semanticCheck: trial.check(result.text),
          actionCheck: result.action === (trial.action || 'insert'),
          input,
          output,
          transcript: text,
          answer: result.text,
        });
      } finally {
        channel.close();
        live.cancel();
      }
    }
  } finally {
    agent?.close();
    await fs.rm(folder, { recursive: true, force: true });
    console.log(
      JSON.stringify({ completed, estimatedUSD: +estimatedUSD.toFixed(6) }, null, 2).replace(
        /sk-[\w-]+/g,
        '[redacted]',
      ),
    );
  }
  if (
    completed.length !== trials.length ||
    !completed.every((r) => r.actionCheck && r.semanticCheck && r.plainTextCheck && r.rawMatch)
  )
    process.exitCode = 1;
}
main().catch((error) => {
  console.error(
    String(error.message)
      .replace(/sk-[\w-]+/g, '[redacted]')
      .slice(0, 180),
  );
  process.exitCode = 1;
});
