import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Store, normalizeEntries } from '../src/core.mjs';
import { refinementRequest } from '../src/intelligence.mjs';

const work = { bundleId: 'org.example.reader', appName: 'Reader' };
const chat = { bundleId: 'org.example.chat', appName: 'Chat' };
async function profile(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'whisper-memory-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new Store(dir);
  await store.load();
  return store;
}
const finish = (s, text, context = work, mode = 'dictate') => s.personalize(text, context, mode);
const record = async (store, id, text, ctx = work) =>
  store.addHistory({
    id,
    text,
    transcript: text,
    ...ctx,
    mode: 'dictate',
    createdAt: new Date().toISOString(),
  });

test('pinned spellings are always available locally across apps and restarts with history disabled', async (t) => {
  const s = await profile(t);
  s.data.settings.alwaysWords = ['ByteWeave', '林晓舟'];
  s.data.settings.retentionDays = -1;
  s.data.settings.learnFrequentWords = false;
  s.data.dictionary = normalizeEntries(Array.from({ length: 350 }, (_, i) => 'Word' + i));
  await s.save();
  const store = new Store(s.dir);
  await store.load();
  for (const context of [work, chat, {}]) {
    assert.equal(finish(store, '请林小舟用 bite weave', context), '请林晓舟用 ByteWeave');
    assert.equal(finish(store, '我用 byte weave', context), '我用 ByteWeave');
    assert.equal(finish(store, '不用添加新词', context), '不用添加新词');
  }
  assert.equal(
    finish(store, 'Please see `bite weave` and https://example.org/bite-weave'),
    'Please see `bite weave` and https://example.org/bite-weave',
  );
  assert.equal(finish(store, 'Password bite weave'), 'Password bite weave');
  store.data.settings.alwaysWords = [];
  await store.save();
  assert.equal(finish(store, '请林小舟用 bite weave'), '请林小舟用 bite weave');
});
test('a saved spelling guides only the matching app, and deleting the source withdraws it', async (t) => {
  const s = await profile(t);
  await record(s, 'a', 'Internal project Orion only uses sidewave today.');
  await s.correct('a', 'Internal project Orion only uses ByteWeave today.');
  assert.equal(finish(s, 'Use sidewave again'), 'Use ByteWeave again');
  assert.equal(finish(s, 'Use sidewave again', chat), 'Use sidewave again');
  assert.equal(finish(s, 'Use sidewave again', work, 'ask'), 'Use sidewave again');
  assert.equal(finish(s, 'Other matters'), 'Other matters');
  assert.equal(
    refinementRequest({ text: 'Use sidewave again', mode: 'dictate', settings: s.data.settings }).input,
    'Use sidewave again',
  );
  s.data.settings.learnCorrections = false;
  await s.save();
  assert.equal(finish(s, 'Use sidewave again'), 'Use sidewave again');
  s.data.settings.learnCorrections = true;
  await s.save();
  await s.deleteHistory('a');
  assert.equal(finish(s, 'Use sidewave again'), 'Use sidewave again');
});
test('repeated expressions require consensus in the same app, one contrary correction withdraws it', async (t) => {
  const s = await profile(t);
  for (const [id, topic] of [
    ['one', 'development'],
    ['two', 'science'],
  ]) {
    await record(s, id, 'For ' + topic + ' please check the pricing war today.');
    await s.correct(id, 'For ' + topic + ' please check the price competition today.');
    if (id === 'one') assert.equal(finish(s, 'Study the pricing war'), 'Study the pricing war');
  }
  assert.equal(finish(s, 'Study the pricing war'), 'Study the price competition');
  assert.equal(finish(s, 'Study the pricing war', chat), 'Study the pricing war');
  await s.correct('two', 'For science please check the competitive response today.');
  assert.equal(finish(s, 'Study the pricing war'), 'Study the pricing war');
});
test('mechanics need independent edits, do not corrupt protected spans and are forgotten with history', async (t) => {
  const s = await profile(t);
  for (const id of ['one', 'two', 'three']) {
    await record(s, id, '今天用API核对' + id + '。');
    await s.correct(id, '今天用 API 核对' + id + '。');
    if (id !== 'three') assert.equal(finish(s, '还要检查GPT'), '还要检查GPT');
  }
  assert.equal(finish(s, '还要检查GPT和`中文GPT`'), '还要检查 GPT 和`中文GPT`');
  assert.equal(finish(s, '还要检查GPT', work, 'translate'), '还要检查GPT');
  assert.equal(finish(s, '还要检查GPT', chat), '还要检查GPT');
  assert.equal(s.memorySummary().acronyms, true);
  const resumed = new Store(s.dir);
  await resumed.load();
  assert.equal(finish(resumed, '还要检查GPT'), '还要检查 GPT');
  await resumed.deleteHistory('three');
  assert.equal(finish(resumed, '还要检查GPT'), '还要检查GPT');
  assert.equal(resumed.memorySummary().acronyms, false);
});
test('date changes and permissions never become spelling corrections or fixed context', async (t) => {
  const s = await profile(t);
  for (const [id, a, b] of [
    ['one', '调到周四', '调到周五'],
    ['two', 'Please choose Monday.', 'Please choose Tuesday.'],
    ['three', 'The reply is yes.', 'The reply is no.'],
  ]) {
    await record(s, id, a);
    await s.correct(id, b);
  }
  assert.equal(
    finish(s, '调到周四 Please choose Monday. The reply is yes.'),
    '调到周四 Please choose Monday. The reply is yes.',
  );
  for (const ctx of ['Password file', 'sk-fake-sample', 'one\nTwo', 'someone@example.org', 'x'.repeat(121)]) {
    assert.throws(() => s.validateMemory({ alwaysWords: [ctx] }));
  }
  assert.throws(() => s.validateMemory({ alwaysWords: Array.from({ length: 9 }, (_, i) => 'Term' + i) }));
  const result = s.validateMemory({ alwaysWords: ['ByteWeave', 'byteweave'] });
  assert.deepEqual(result, { alwaysWords: ['ByteWeave'] });
});

test('explicit mappings never cascade with preferences or local sound matches', async (t) => {
  const s = await profile(t);
  s.data.dictionary = normalizeEntries([
    { term: 'Whisper', aliases: ['old app'] },
    { term: 'wrong', aliases: ['Whisper'] },
  ]);
  s.data.settings.alwaysWords = ['林晓舟', '林晓洲'];
  await s.save();
  assert.equal(finish(s, 'open old app and ask 林小舟'), 'open Whisper and ask 林小舟');
  assert.equal(finish(s, 'old app', work, 'translate'), 'Whisper');
});
test('automatic mechanics generalize only after agreement across apps and respect local overrides', async (t) => {
  const s = await profile(t);
  for (const id of ['a', 'b', 'c']) {
    await record(s, id, 'Noted ' + id + '.', id === 'c' ? chat : work);
    await s.correct(id, 'Noted ' + id);
  }
  assert.equal(finish(s, 'Thanks.', { bundleId: 'org.example.new' }), 'Thanks');
  assert.equal(finish(s, 'Really?', work), 'Really?');
  s.data.settings.appStyles[work.bundleId] = 'Keep final periods.';
  assert.equal(finish(s, 'Thanks', work), 'Thanks.');
});
test('corrections cannot carry credentials, dates or negative instructions into new dictation', async (t) => {
  const s = await profile(t);
  for (const [id, before, after] of [
    ['x', 'Password alpha', 'Password beta'],
    ['a', 'Install now', 'Install never'],
    ['b', 'Send Monday', 'Send Tuesday'],
    ['c', 'Hello Jordan', 'Hello ' + 'sk-' + 'test12345'],
  ]) {
    await record(s, id, before);
    await s.correct(id, after);
    assert.equal(finish(s, before), before);
  }
  assert.deepEqual(s.memorySummary().edits, 2);
});

test('repeated acronyms keep their local case in mixed speech but never cross application boundaries', async (t) => {
  const s = await profile(t);
  for (const id of ['a', 'b', 'c']) await record(s, id, '我用 HTML 观察网络');
  assert.equal(finish(s, '请用 html 分析网络'), '请用 HTML 分析网络');
  assert.equal(finish(s, '请用 html 分析网络', chat), '请用 html 分析网络');
  assert.equal(finish(s, '请用 `html` 和 html.net'), '请用 `html` 和 html.net');
  assert.equal(finish(s, '请用 htmlTool'), '请用 htmlTool');
  s.data.settings.learnFrequentWords = false;
  await s.save();
  assert.equal(finish(s, '请用 html 分析网络'), '请用 html 分析网络');
});
test('casual layout preserves decimals, abbreviations, URLs, shell lines and single-letter variable names', async (t) => {
  const s = await profile(t);
  const informal = { bundleId: 'com.tencent.xinWeChat' };
  for (const a of [
    'Run `echo Hi.`',
    'Budget 1.5',
    'Dr.',
    'This is U.S.',
    './file.txt',
    'https://example.org/test.',
    'A.',
    '邮件 name@example.org.',
  ]) {
    assert.equal(finish(s, a, informal), a);
  }
});

test('Chinese near-sound spelling needs a name cue and must never join unrelated words', async (t) => {
  const s = await profile(t);
  s.data.dictionary = normalizeEntries([
    '工作室',
    '计算机',
    '副作用',
    '林晓舟',
    '李小宏',
    '李晓红',
    '陈晓明',
  ]);
  await s.save();
  for (const text of [
    '她在工作时说的',
    '这台机器计算鸡蛋的数量',
    '请计算鸡蛋的数量',
    '负作用',
    '通知李晓虹',
    '林小舟期性变化',
    '在森林小舟里',
    '请林小舟看在森林小舟里的风景',
  ]) {
    assert.equal(finish(s, text), text);
  }
  assert.equal(finish(s, '请林小舟用这份文件'), '请林晓舟用这份文件');
  assert.equal(finish(s, '陈小明教授讲课'), '陈晓明教授讲课');
  assert.equal(finish(s, '这台机器计算鸡蛋，请陈小明核对'), '这台机器计算鸡蛋，请陈晓明核对');
  s.data.dictionary = normalizeEntries([{ term: '副作用', aliases: ['负作用'] }]);
  await s.save();
  assert.equal(finish(s, '负作用'), '副作用');
});
