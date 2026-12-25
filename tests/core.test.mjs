import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  Store,
  defaults,
  parseDictionary,
  dictionaryExportData,
  applyAliases,
  validateWav,
  transcribe,
  refinementRequest,
} from '../src/core.mjs';
import { encodeWav } from '../renderer/wav.js';
const wav = () => Buffer.from(encodeWav([new Float32Array(1600).fill(0.2)], 16000));
test('migration imports all 214 identities, survives restart, respects a deleted seed entry', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'whisperdesk-test-'));
  try {
    const seed = {
      entries: Array.from({ length: 214 }, (_, id) => ({
        id: 'synthetic-' + id,
        originalId: 'source-' + id,
        term: 'Example' + id,
        aliases: [],
      })),
    };
    const manifest = { sha256: 'test-seed' };
    const s = new Store(dir);
    await s.load(seed, manifest);
    assert.equal(s.data.dictionary.length, 214);
    assert.equal(new Set(s.data.dictionary.map((e) => e.originalId)).size, 214);
    s.data.dictionary.pop();
    await s.save();
    const second = new Store(dir);
    await second.load(seed, manifest);
    assert.equal(second.data.dictionary.length, 213);
    assert.equal((await fs.stat(path.join(dir, 'state.json'))).mode & 0o777, 0o600);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
test('corrupt local state fails closed without overwriting user data', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'whisperdesk-test-'));
  try {
    await fs.writeFile(path.join(dir, 'state.json'), 'broken');
    await assert.rejects(new Store(dir).load(), /未覆盖/);
    assert.equal(await fs.readFile(path.join(dir, 'state.json'), 'utf8'), 'broken');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
test('history retention removes only expired recording and rejects unsafe paths', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'whisperdesk-test-'));
  try {
    const s = new Store(dir);
    await s.load();
    await s.addHistory({ id: 'old', createdAt: '2020-01-01T00:00:00Z' }, wav());
    await s.addHistory({ id: 'new', createdAt: new Date().toISOString() }, wav());
    s.data.settings.retentionDays = 7;
    await s.prune();
    assert.deepEqual(
      s.data.history.map((h) => h.id),
      ['new'],
    );
    await assert.rejects(fs.access(s.audioPath('old')));
    await fs.access(s.audioPath('new'));
    assert.throws(() => s.audioPath('../api-key.enc'));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
test('concurrent serialized persistence leaves the latest complete snapshot', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'whisperdesk-test-'));
  try {
    const s = new Store(dir);
    const tasks = [];
    for (let i = 0; i < 20; i++) {
      s.data.settings.style = String(i);
      tasks.push(s.save());
    }
    await Promise.all(tasks);
    assert.equal(JSON.parse(await fs.readFile(path.join(dir, 'state.json'))).settings.style, '19');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
test('CSV quoting, JSON export round trip, explicit aliases and invalid input', () => {
  assert.deepEqual(
    parseDictionary('term,comment\n"Bayes, London",x\n"say ""hi""",y', '.csv').map((e) => e.term),
    ['Bayes, London', 'say "hi"'],
  );
  const entries = parseDictionary('{"entries":[{"term":"OpenAI","aliases":["Open A I"]}]}', '.json');
  assert.equal(applyAliases('Open A I test', entries), 'OpenAI test');
  assert.throws(() => parseDictionary('"unclosed', '.csv'));
  assert.throws(() => parseDictionary('[{"term":""}]', '.json'));
});
test('WAV encoding downsample, header, amplitude and payload checks', () => {
  const audio = Buffer.from(encodeWav([new Float32Array(4800).fill(1)], 48000));
  validateWav(audio);
  assert.equal(audio.length, 3244);
  assert.equal(audio.readInt16LE(44), 32767);
  assert.throws(() => validateWav(Buffer.alloc(44)));
  const invalid = Buffer.from(audio);
  invalid.writeUInt32LE(48000, 24);
  assert.throws(() => validateWav(invalid));
});
test('transcription uses correct fixed endpoint, multipart credentials and strips no words', async () => {
  let calls = 0;
  const text = await transcribe({
    audio: wav(),
    key: 'test-only',
    settings: { ...defaults, audioModel: 'whisper-1' },
    dictionary: [],
    fetchImpl: async (url, options) => {
      calls++;
      assert.equal(url, 'https://api.openai.com/v1/audio/transcriptions');
      assert.equal(options.headers.Authorization, 'Bearer test-only');
      assert.equal(options.body.get('model'), 'whisper-1');
      assert.equal(options.body.get('file').size, 3244);
      assert.equal(options.redirect, 'error');
      return new Response(JSON.stringify({ text: '你好 world。' }), { status: 200 });
    },
  });
  assert.equal(calls, 1);
  assert.equal(text, '你好 world。');
});
test('API errors are safe, missing key makes no request, malformed success rejected', async () => {
  await assert.rejects(
    transcribe({
      audio: wav(),
      key: '',
      settings: defaults,
      dictionary: [],
      fetchImpl: () => {
        throw Error('network must not be called');
      },
    }),
    /API Key/,
  );
  await assert.rejects(
    transcribe({
      audio: wav(),
      key: 'test',
      settings: defaults,
      dictionary: [],
      fetchImpl: async () => new Response('sensitive server message', { status: 429 }),
    }),
    /额度不足/,
  );
  await assert.rejects(
    transcribe({
      audio: wav(),
      key: 'test',
      settings: defaults,
      dictionary: [],
      fetchImpl: async () => new Response('{}'),
    }),
    /未返回文本/,
  );
});
test('cancellation signal propagates to the request', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    transcribe({
      audio: wav(),
      key: 'test',
      settings: defaults,
      dictionary: [],
      signal: controller.signal,
      fetchImpl: async (_url, opts) => {
        opts.signal.throwIfAborted();
      },
    }),
    { name: 'AbortError' },
  );
});
test('selected text and per-app style stay on the Mac for every mode', () => {
  const args = {
    mode: 'dictate',
    text: 'hello',
    context: { bundleId: 'test', selection: 'private selection' },
    settings: { ...defaults, appStyles: { test: 'formal' } },
    dictionary: [],
    examples: [],
  };
  const request = refinementRequest(args);
  assert.ok(!request.input.includes('private selection'));
  assert.ok(!request.instructions.includes('formal'));
  assert.equal(refinementRequest({ ...args, mode: 'ask' }).input, args.text);
});

test('generic imports accept BOM, nested word arrays, CSV column order, TSV and literal TXT lines', () => {
  assert.deepEqual(
    parseDictionary('\uFEFF{"data":{"words":[{"word":"OpenAI"},{"phrase":"Bayes"}]}}', '.json').map(
      (e) => e.term,
    ),
    ['OpenAI', 'Bayes'],
  );
  const csv = parseDictionary(
    'comment,word,aliases\nmetadata,"Bayes, London",Bayes London|Bayes school',
    '.csv',
  );
  assert.equal(csv[0].term, 'Bayes, London');
  assert.deepEqual(csv[0].aliases, ['Bayes London', 'Bayes school']);
  assert.equal(parseDictionary('word\tcomment\nOpenAI\ttest', '.tsv')[0].term, 'OpenAI');
  assert.equal(parseDictionary('Bayes, London\nOpenAI', '.txt')[0].term, 'Bayes, London');
  assert.throws(() => parseDictionary('{"unsupported":1}', '.json'), /未识别/);
  assert.throws(() => parseDictionary('[{"word":123}]', '.json'), /每个词条/);
  assert.throws(() => parseDictionary('word\n', '.csv'), /没有词条/);
});
test('portable dictionary export excludes source identity and original metadata while preserving aliases', () => {
  const data = dictionaryExportData([
    {
      id: 'legacy-1',
      term: 'OpenAI',
      aliases: ['Open A I'],
      source: 'other-app',
      original: { account: 'private' },
    },
  ]);
  assert.deepEqual(data, { version: 1, entries: [{ term: 'OpenAI', aliases: ['Open A I'] }] });
  assert.deepEqual(
    parseDictionary(JSON.stringify(data), '.json').map(({ term, aliases }) => ({ term, aliases })),
    data.entries,
  );
});
test('new installs have an empty dictionary; reopening existing user data without a seed preserves it', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'whisperdesk-empty-'));
  try {
    const s = new Store(dir);
    await s.load();
    assert.equal(s.data.dictionary.length, 0);
    s.data.dictionary = [{ id: 'mine', term: 'My term', aliases: [] }];
    await s.save();
    const reopened = new Store(dir);
    await reopened.load();
    assert.deepEqual(reopened.data.dictionary, s.data.dictionary);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('the editing level migrates without enabling an explicitly disabled text step', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'whisper-editing-'));
  try {
    for (const cleanup of [true, false]) {
      const initial = new Store(dir);
      delete initial.data.settings.cleanupLevel;
      initial.data.settings.cleanup = cleanup;
      await initial.save();
      const next = new Store(dir);
      await next.load();
      assert.equal(next.data.settings.cleanup, cleanup);
      assert.equal(next.data.settings.cleanupLevel, 'organize');
      next.data.settings.cleanupLevel = 'light';
      await next.save();
      const final = new Store(dir);
      await final.load();
      assert.equal(final.data.settings.cleanupLevel, 'light');
      assert.equal(final.data.settings.cleanup, cleanup);
    }
  } finally {
    await fs.rm(dir, { force: true, recursive: true });
  }
});
