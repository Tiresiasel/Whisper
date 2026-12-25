// Opt-in paid check. Inputs are fixed synthetic utterances. No app profile or dictionary is opened.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { defaults, transcribe } from '../src/core.mjs';
import { refinementRequest, refineWithAPI } from '../src/intelligence.mjs';
import { encodeWav } from '../renderer/wav.js';
if (!process.argv.includes('--run') || !process.env.OPENAI_API_KEY) {
  console.error('Requires --run and a key injected via fnox exec --only OPENAI_API_KEY.');
  process.exit(2);
}
const key = process.env.OPENAI_API_KEY;
delete process.env.OPENAI_API_KEY;
const samples = [
  ['zh', 'Tingting', '会议改到周四，不对，是周五下午三点半。预算是两万零三百元，先别发邮件。'],
  [
    'en',
    'Samantha',
    'Please run the regression with fixed effects. Keep the original data, and email the draft by Friday.',
  ],
  [
    'mixed',
    'Tingting',
    '下周一在 GitHub 上提交 Whisper 的更新，记得检查 OpenAI 的 API，不要修改 README 文件。',
  ],
];
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'whisper-eval-'));
const completed = [];
let cost = 0,
  reserved = 0;
function budget(ceiling) {
  if (reserved + ceiling > 0.48) throw Error('Benchmark budget reached');
  reserved += ceiling;
}
function synthetic(index, voice, source) {
  const base = path.join(directory, String(index));
  execFileSync('/usr/bin/say', ['-v', voice, '-r', '165', '-o', base + '.aiff', source], { stdio: 'ignore' });
  execFileSync(
    '/usr/bin/afconvert',
    ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', base + '.aiff', base + '.wav'],
    { stdio: 'ignore' },
  );
  return fs.readFile(base + '.wav').then((file) => {
    const pos = file.indexOf(Buffer.from('data'), 36);
    if (pos < 36) throw Error('Missing data');
    const n = file.readUInt32LE(pos + 4) / 2;
    if (n < 16000 || n > 16000 * 18 || pos + 8 + n * 2 > file.length) throw Error('Bad synthetic duration');
    const samples = Float32Array.from({ length: n }, (_, i) => file.readInt16LE(pos + 8 + i * 2) / 32768);
    if (!samples.some((v) => Math.abs(v) > 0.01)) throw Error('Silent synthetic clip');
    return Buffer.from(encodeWav([samples], 16000));
  });
}
function clean(s) {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}
function distance(a, b) {
  const x = [...clean(a)],
    y = [...clean(b)];
  let row = Array.from({ length: y.length + 1 }, (_, i) => i);
  x.forEach((v, i) => {
    const next = [i + 1];
    y.forEach((u, j) => next.push(Math.min(next[j] + 1, row[j + 1] + 1, row[j] + (u !== v))));
    row = next;
  });
  return [row.at(-1), x.length];
}
const ms = (start) => Math.round(performance.now() - start);
try {
  for (const [id, voice, source] of samples) {
    const audio = await synthetic(id, voice, source);
    const seconds = (audio.length - 44) / 32000;
    const report = { id, seconds: +seconds.toFixed(2), results: [] };
    for (const hints of [false, true]) {
      budget(0.003);
      const start = performance.now();
      const text = await transcribe({
        audio,
        key,
        settings: { ...defaults, mixedLanguage: hints },
      });
      if (text.length > 500) throw Error('Unexpected response length');
      report.results.push({
        profile: hints ? 'mixed languages' : 'plain',
        ms: ms(start),
        text,
        edits: distance(source, text),
      });
      cost += (seconds / 60) * 0.0045;
    }
    const request = refinementRequest({
      mode: 'dictate',
      text: report.results[1].text,
      settings: defaults,
    });
    if (Buffer.byteLength(JSON.stringify(request)) > 3000) throw Error('Benchmark input too large');
    for (const model of ['gpt-6-luna', 'gpt-6.2-sol']) {
      budget(0.025);
      const start = performance.now();
      const { text, usage } = await refineWithAPI({
        key,
        model,
        mode: 'dictate',
        quality: 'ultra',
        request,
        maxOutputTokens: 450,
      });
      if (!usage?.input_tokens || !usage.output_tokens) throw Error('Missing usage');
      report.results.push({
        profile: model,
        ms: ms(start),
        text,
        in: usage.input_tokens,
        out: usage.output_tokens,
      });
      cost += ((usage.input_tokens + 5 * usage.output_tokens) * (model.endsWith('sol') ? 2 : 0.1)) / 1e6;
    }
    completed.push(report);
  }
} catch (e) {
  console.error(
    ['AbortError', 'TimeoutError'].includes(e.name)
      ? e.name
      : String(e.message).replaceAll(key, '[redacted]').slice(0, 130),
  );
  process.exitCode = 1;
} finally {
  const output = JSON.stringify(
    { completed, estimatedUSD: +cost.toFixed(6), reservedUSD: +reserved.toFixed(3) },
    null,
    2,
  );
  console.log(output.replaceAll(key, '[redacted]'));
  await fs.rm(directory, { force: true, recursive: true });
}
