import test from 'node:test';
import assert from 'node:assert/strict';
import { audioCheckDue, selectAudioModel, refreshAudioModels } from '../src/audio-models.mjs';
import { transcribe, defaults } from '../src/core.mjs';
import { encodeWav } from '../renderer/wav.js';
const now = Date.parse('2026-10-13T10:00:00Z');
const models = [
  { id: 'gpt-transcribe' },
  { id: 'whisper-1', shutdown_date: '2027-02-26' },
  { id: 'gpt-live-transcribe' },
  { id: 'gpt-transcribe-preview' },
];
const response = () => new Response(JSON.stringify({ data: models }));
const store = (mode = 'auto') => ({
  data: { settings: { audioModel: 'whisper-1', audioModelMode: mode } },
  save: async () => {},
});
test('auto selection uses reviewed file models and excludes retired, unknown, realtime and preview IDs', () => {
  assert.equal(selectAudioModel(models, 'whisper-1', now), 'gpt-transcribe');
  assert.equal(selectAudioModel(models.slice(1), 'whisper-1', now), 'whisper-1');
  assert.equal(selectAudioModel(models.slice(1), 'whisper-1', Date.parse('2027-02-27')), undefined);
  assert.equal(
    selectAudioModel([{ id: 'gpt-transcribe', shutdown_date: '2026-10-12' }], 'whisper-1', now),
    undefined,
  );
});
test('published shutdown takes precedence when catalog dates are missing, without rewriting a manual pin', async () => {
  const sunset = Date.parse('2027-02-26T00:00:00.000Z');
  const legacy = ['gpt-4o-transcribe', 'gpt-4o-mini-transcribe', 'whisper-1'].map((id) => ({ id }));
  for (const model of legacy) {
    assert.equal(selectAudioModel([model], model.id, sunset - 1), model.id);
    assert.equal(selectAudioModel([model], model.id, sunset), undefined);
  }
  const s = store('manual');
  const check = await refreshAudioModels({
    store: s,
    key: 'fixture',
    now: sunset,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          data: [
            ...legacy,
            { id: 'gpt-transcribe' },
            { id: 'gpt-live-transcribe', shutdown_date: '2027-02-24' },
            { id: 'gpt-6-luna' },
          ],
        }),
      ),
  });
  assert.deepEqual(check.available, ['gpt-transcribe']);
  assert.deepEqual(check.textModels, ['gpt-6-luna']);
  assert.equal(check.liveAvailable, false);
  assert.equal(s.data.settings.audioModel, 'whisper-1');
});
test('weekly checks catch up at startup; failures back off one day', () => {
  assert.equal(audioCheckDue({}, now), true);
  const date = (age) => new Date(now - age * 86400000).toISOString();
  assert.equal(audioCheckDue({ lastAttemptAt: date(6) }, now), false);
  assert.equal(audioCheckDue({ lastAttemptAt: date(7) }, now), true);
  assert.equal(audioCheckDue({ lastAttemptAt: date(0.5), error: 'offline' }, now), false);
  assert.equal(audioCheckDue({ lastAttemptAt: date(1), error: 'offline' }, now), true);
});
test('available model updates auto mode but preserves a manual pin, including a pin made during fetch', async () => {
  const s = store();
  await refreshAudioModels({
    store: s,
    key: 'fixture',
    now,
    fetchImpl: async (url, o) => {
      assert.equal(url, 'https://api.openai.com/v1/models');
      assert.equal(o.redirect, 'error');
      return response();
    },
  });
  assert.equal(s.data.settings.audioModel, 'gpt-transcribe');
  const manual = store('manual');
  await refreshAudioModels({ store: manual, key: 'fixture', now, fetchImpl: response });
  assert.equal(manual.data.settings.audioModel, 'whisper-1');
  const changed = store();
  await refreshAudioModels({
    store: changed,
    key: 'fixture',
    now,
    fetchImpl: async () => {
      changed.data.settings.audioModelMode = 'manual';
      return response();
    },
  });
  assert.equal(changed.data.settings.audioModel, 'whisper-1');
});
test('offline, unavailable and stale-account checks never overwrite a working selection', async () => {
  for (const fetchImpl of [
    async () => {
      throw Error('secret server text');
    },
    async () => new Response('{}'),
    async () => new Response(JSON.stringify({ data: [] })),
  ]) {
    const s = store();
    await refreshAudioModels({ store: s, key: 'fixture', now, fetchImpl });
    assert.equal(s.data.settings.audioModel, 'whisper-1');
    assert.ok(s.data.audioModelCheck.error);
    assert.ok(!s.data.audioModelCheck.error.includes('secret'));
  }
  const s = store();
  await refreshAudioModels({ store: s, key: 'fixture', isCurrent: () => false, now, fetchImpl: response });
  assert.equal(s.data.settings.audioModel, 'whisper-1');
  assert.equal(s.data.audioModelCheck, undefined);
});
test('gpt-transcribe sends only the requested languages without local terms', async () => {
  const text = await transcribe({
    audio: Buffer.from(encodeWav([new Float32Array(1600)], 16000)),
    key: 'fixture',
    settings: { ...defaults, language: 'zh' },
    dictionary: [
      { term: 'OpenAI' },
      { term: 'OpenAI' },
      { term: 'a<b' },
      { term: 'bad\nterm' },
      { term: '电动汽车' },
    ],
    fetchImpl: async (_url, { body }) => {
      assert.equal(body.get('model'), 'gpt-transcribe');
      assert.deepEqual(body.getAll('languages[]'), ['zh']);
      assert.equal(body.has('language'), false);
      assert.deepEqual(body.getAll('keywords[]'), []);
      assert.equal(body.has('prompt'), false);
      return new Response(JSON.stringify({ text: 'OpenAI 电动汽车', languages: [{ code: 'zh' }] }));
    },
  });
  assert.equal(text, 'OpenAI 电动汽车');
});
