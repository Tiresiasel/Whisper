// Explicit opt-in integration check. Never reads any Whisper profile, history or recording.
// --catalog only checks for a compatible model. --run sends three synthetic text tasks.
// Optionally add --repeat to exercise a second draw before choosing the first.
import { generateWriting } from '../src/writing-model.mjs';
import { writingSamples } from '../src/writing-samples.mjs';
import { selectTextModel, refinementRequest, routeResult } from '../src/intelligence.mjs';
import { defaults, Store } from '../src/core.mjs';
import { submitText } from '../src/text-service.mjs';
import { refreshAudioModels } from '../src/audio-models.mjs';
import { isOpenAIKey } from '../src/cloud-options.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const key = process.env.OPENAI_API_KEY?.trim();
delete process.env.OPENAI_API_KEY;
const run = process.argv.includes('--run');
if (!isOpenAIKey(key) || (!run && !process.argv.includes('--catalog'))) {
  console.error('Requires an injected OpenAI key and either --catalog or --run.');
  process.exit(2);
}
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'whisper-synthetic-writing-'));
let stage = 'catalog';
try {
  const store = new Store(dir);
  await store.load();
  const catalog = await refreshAudioModels({ store, key });
  const available = catalog?.textModels;
  if (!available?.length) throw Error('No compatible text models');
  const settings = { ...defaults, interfaceLanguage: 'zh', quality: 'fast' };
  const model = selectTextModel(settings, 'writing', '', available);
  console.log('Compatible text model:', model);
  if (run) {
    const signal = AbortSignal.timeout(120000);
    const service = { key, available, settings, signal };
    stage = 'draw';
    const { natural, brief, polished } = writingSamples.zh[0];
    const first = await generateWriting(
      { operation: 'draw', sample: 0, recent: [natural, brief, polished], round: 0 },
      service,
    );
    assert.equal(first.type, 'model');
    assert.equal(first.examples.length, 3);
    console.log('Generated one complete style and three examples.');
    if (process.argv.includes('--repeat')) {
      stage = 'second draw';
      const another = await generateWriting(
        {
          operation: 'draw',
          sample: 0,
          recent: [first.examples[0], natural, brief, polished],
          round: 1,
        },
        service,
      );
      assert.notEqual(another.prompt, first.prompt);
      assert.notEqual(another.examples[0], first.examples[0]);
      console.log('Generated another distinct version without replacing the first.');
    }
    stage = 'refine';
    const second = await generateWriting(
      {
        operation: 'refine',
        sample: 0,
        prompt: first.prompt,
        previous: first.examples,
        changes: ['split', 'thank'],
        note: '保留时间和地点。',
      },
      service,
    );
    stage = 'refine prompt';
    assert.notEqual(second.prompt, first.prompt);
    stage = 'refine closing';
    assert.match(second.prompt, /谢|感激/);
    assert.match(second.examples[0], /谢/);
    stage = 'refine layout';
    assert.match(second.examples[0], /\n/);
    console.log('Refined both paragraph layout and closing.');
    stage = 'restart';
    const id = 'org.example.Synthetic';
    await store.writing.save(id, second);
    const loaded = new Store(dir);
    await loaded.load();
    const writing = loaded.writing.resolve(id);
    assert.equal(writing.prompt, second.prompt);
    assert.equal(loaded.writing.resolve('org.example.Other'), null);
    assert.deepEqual(loaded.writing.profiles().apps[id.toLowerCase()], second);
    stage = 'new dictation';
    const text = '明天的设计讨论改到下午两点，地点还是小会议室。记得带上新版草图。';
    const mode = 'dictate';
    const request = refinementRequest({ mode, text, settings, writing });
    const { text: output } = await submitText(service, {
      model,
      request,
      mode,
      signal,
      quality: settings.quality,
    });
    const result = loaded.personalize(
      routeResult(mode, output, {}, text, undefined, writing.prompt).text,
      { bundleId: id },
      mode,
      undefined,
      { raw: text, writingApplied: true },
    );
    const check = (s) => ({
      thanks: /感谢|谢谢|多谢|致谢|谢啦|谢了|感激/.test(s),
      split: /\r?\n\s*\r?\n/.test(s),
    });
    console.log('Style checks:', JSON.stringify({ returned: check(output), inserted: check(result) }));
    stage = 'dictation details';
    assert.match(result, /草图/);
    stage = 'dictation closing';
    assert.ok(check(result).thanks);
    stage = 'dictation layout';
    assert.ok(check(result).split);
    stage = 'dictation time and place';
    assert.match(result, /两点|2\s*(?:点|:00)|14[:：]00/);
    assert.match(result, /小会议室/);
    console.log('PASS selected prompt applied to a new synthetic dictation after restart.');
  }
} catch (error) {
  const code = [
    'invalid',
    'connection',
    'model',
    'response',
    'repeat',
    'adjustment',
    'service',
    'timeout',
  ].includes(error.code)
    ? error.code
    : 'check';
  const detail = ['response', 'adjustment'].includes(code) ? error.detail : '';
  console.error('Synthetic writing check did not pass at stage:', stage, code, detail || '');
  process.exitCode = 1;
} finally {
  await fs.rm(dir, { recursive: true, force: true });
}
