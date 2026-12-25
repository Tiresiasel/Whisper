// Paid, opt-in. Fixed synthetic cases only. Never read a user profile or a real dictionary.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { defaults, Store } from '../src/core.mjs';
import { refinementRequest, refineWithAPI, selectTextModel, routeResult } from '../src/intelligence.mjs';
import { openLive } from '../src/live-transcription.mjs';

if (!process.argv.includes('--run') || !process.env.OPENAI_API_KEY) {
  console.error('Pass --run and inject only OPENAI_API_KEY with fnox.');
  process.exit(2);
}
const key = process.env.OPENAI_API_KEY;
const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'whisper-scenes-'));
const settings = structuredClone(defaults);
const targets = {
  WeChat: 'com.tencent.xinWeChat',
  Slack: 'com.tinyspeck.slackmacgap',
  Mail: 'com.apple.mail',
  Notes: 'com.apple.notes',
};
const context = (appName) => ({ appName, bundleId: targets[appName] });
const fixtures = new Store(folder);
fixtures.data.history = ['a', 'b', 'c'].map((id) => ({
  id,
  mode: 'dictate',
  ...context('Slack'),
  createdAt: new Date().toISOString(),
  transcript: 'ByteWeave HTML GitHub OpenAI API',
  text: 'ByteWeave HTML GitHub OpenAI API',
}));
const mainText =
  '大家好，呃那个周四，不对，周五下午三点半我们一起 review API。第一，检查 GitHub 上的文档，第二，确认预算是两万零三百元。先别上线。谢谢大家。';
const summary = [];
let reserved = 0,
  cost = 0;
function reserve(usd) {
  if (reserved + usd > 0.15) throw Error('Budget reached.');
  reserved += usd;
}
async function write(appName, text, checks, label = appName) {
  const destination = context(appName);
  const request = refinementRequest({ mode: 'dictate', settings, text });
  const model = selectTextModel(settings, 'dictate', text);
  if (!['gpt-6.2-sol', 'gpt-6-luna'].includes(model) || Buffer.byteLength(JSON.stringify(request)) > 3900)
    throw Error('Unexpected model or size.');
  reserve(0.014);
  const start = performance.now();
  const { text: raw, usage } = await refineWithAPI({
    key,
    model,
    request,
    mode: 'dictate',
    quality: 'ultra',
    maxOutputTokens: 512,
  });
  if (!usage?.input_tokens || !usage.output_tokens) throw Error('No usage data.');
  cost += ((usage.input_tokens + 5 * usage.output_tokens) * (model === 'gpt-6-luna' ? 0.1 : 2)) / 1e6;
  const out = fixtures.personalize(routeResult('dictate', raw, destination, text).text, destination);
  const missing = Object.keys(checks).filter((k) => !checks[k](out));
  if (/[{}]|```/.test(out)) missing.push('plainText');
  summary.push({ label, model, ms: Math.round(performance.now() - start), missing, out });
  if (missing.length) process.exitCode = 1;
}
function synthetic(name, voice, source) {
  const base = path.join(folder, name);
  const invoke = (cmd, args) =>
    execFileSync(cmd, args, { stdio: 'ignore', env: { PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8' } });
  invoke('/usr/bin/say', ['-v', voice, '-r', '165', '-o', base + '.aiff', source]);
  invoke('/usr/bin/afconvert', ['-f', 'WAVE', '-d', 'LEI16@24000', '-c', '1', base + '.aiff', base + '.wav']);
  return fs.readFile(base + '.wav').then((wav) => {
    const offset = wav.indexOf('data', 36);
    if (offset < 36) throw Error('Missing PCM.');
    const audio = wav.subarray(offset + 8, offset + 8 + wav.readUInt32LE(offset + 4));
    if (audio.length < 48000 || audio.length > 16 * 48000 || audio.length % 2)
      throw Error('Unexpected duration.');
    return audio;
  });
}
async function compare(name, voice, source, terms) {
  if (settings.streamModel !== 'gpt-live-transcribe') throw Error('Unexpected audio model.');
  const audio = await synthetic(name, voice, source);
  const seconds = audio.length / 48000;
  {
    reserve(0.005);
    const live = openLive({
      key,
      settings,
      signal: AbortSignal.timeout(50000),
    });
    try {
      for (let i = 0; i < audio.length; i += 4096) {
        const chunk = audio.subarray(i, i + 4096);
        live.append(chunk);
        await wait(chunk.length / 48);
      }
      const start = performance.now();
      const raw = await live.finish();
      const out = fixtures.personalize(raw, context('Slack'));
      cost += (seconds * 0.017) / 60;
      const missing = terms.filter((term) => !out.includes(term));
      summary.push({
        label: name,
        raw,
        seconds: +seconds.toFixed(2),
        afterStopMs: Math.round(performance.now() - start),
        out,
        missing,
      });
      if (missing.length) process.exitCode = 1;
    } finally {
      live.cancel();
    }
  }
}
try {
  if (!process.argv.includes('--audio-only')) {
    for (const name of Object.keys(targets)) {
      await write(name, mainText, {
        time: (s) => /周五|星期五/.test(s) && /3[:：]30|3点半|三点半|15:30/.test(s) && !/周四|不对/.test(s),
        names: (s) => /review/i.test(s) && s.includes('API') && s.includes('GitHub'),
        budget: (s) => /20,?300|两万零三百|二万零三百/.test(s),
        negative: (s) => /先.{0,2}(?:别|不)|暂不|不要|暂缓/.test(s) && s.includes('上线'),
        intent: (s) => s.includes('检查') && s.includes('文档') && s.includes('确认') && s.includes('预算'),
      });
    }
    await write(
      'WeChat',
      '嗯嗯，好的呀，明天见。',
      { brief: (s) => s.length < 18 && s.includes('明天见') },
      'casual',
    );
    await write(
      'Slack',
      '先别发给 Nina，等她确认 HTML 的结果以后，再用 ByteWeave 生成 draft。',
      {
        exact: (s) => ['Nina', 'HTML', 'ByteWeave', 'draft'].every((t) => s.includes(t)),
        condition: (s) => /别|不要|暂不/.test(s) && s.includes('确认') && s.includes('再'),
      },
      'terms',
    );
    await write(
      'Notes',
      'The rate was fifteen percent, sorry, make that fifty percent. Keep the original data.',
      {
        current: (s) => /50\s*%|fifty percent/i.test(s) && !/fifteen|15%/i.test(s),
        original: (s) => /original data/i.test(s),
      },
      'correction',
    );
  }
  if (!process.argv.includes('--text-only')) {
    await compare('terms-en', 'Samantha', 'Use ByteWeave to review the research draft on GitHub.', [
      'ByteWeave',
      'GitHub',
    ]);
    await compare('mixed', 'Tingting', '请在 GitHub 上检查 OpenAI 的 API，先别上线。', [
      'GitHub',
      'OpenAI',
      'API',
    ]);
  }
} catch (e) {
  process.exitCode = 1;
  console.error(String(e.message).replaceAll(key, '[redacted]').slice(0, 120));
} finally {
  console.log(
    JSON.stringify({ summary, estimatedUSD: +cost.toFixed(6), reservedUSD: +reserved.toFixed(3) }).replaceAll(
      key,
      '[redacted]',
    ),
  );
  await fs.rm(folder, { recursive: true, force: true });
}
