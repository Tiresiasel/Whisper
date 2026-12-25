import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Store, defaults, normalizeEntries, refinementRequest, transcribe } from '../src/core.mjs';
import { hintRows } from '../src/lexicon.mjs';

const work = { bundleId: 'com.tinyspeck.slackmacgap', appName: 'Slack' };
const chat = { bundleId: 'com.tencent.xinWeChat', appName: 'WeChat' };
const record = (id, transcript, extra = {}) => ({
  id,
  mode: 'dictate',
  transcript,
  text: transcript,
  createdAt: new Date().toISOString(),
  ...work,
  ...extra,
});
function sample(items, terms = []) {
  const store = new Store('/unused');
  store.data.history = items;
  store.data.dictionary = normalizeEntries(terms);
  return store;
}
const keywords = (store, ctx = work) =>
  store
    .vocabulary()
    .forTarget(ctx)
    .map((w) => w.term);
test('a new term needs three different successful voice inputs in the same app, never generated replies', () => {
  const history = [
    record('a', 'ByteWeave ByteWeave ByteWeave 今天 review HTML'),
    record('b', 'ByteWeave HTML'),
    record('c', 'ByteWeave HTML', chat),
    record('d', 'ByteWeave HTML', { error: 'failed' }),
    record('e', 'ByteWeave HTML', { mode: 'ask' }),
    record('f', 'ByteWeave HTML', { retryOf: 'b' }),
    record('g', '其他内容', { text: 'ByteWeave HTML' }),
    record('h', 'ByteWeave HTML', { mode: 'translate' }),
    record('unclear', 'ByteWeave HTML', { mandarinReview: 'unclear' }),
  ];
  assert.deepEqual(keywords(sample(history)), []);
  const store = sample([record('i', '用 ByteWeave 做 HTML'), ...history]);
  assert.deepEqual(new Set(keywords(store)), new Set(['ByteWeave', 'HTML']));
  assert.deepEqual(keywords(store, chat), []);
  const word = store.vocabulary().frequent.find((w) => w.term === 'ByteWeave');
  assert.equal(word.count, 3);
  assert.deepEqual(word.apps, ['Slack']);
  assert.equal(word.source, 'frequent');
});
test('dictionary phrases, aliases, and frequent words are ranked and resolved locally without reaching either model', async () => {
  const manual = [
    ...Array.from({ length: 300 }, (_, i) => 'Term' + i),
    { term: 'Network Dynamics', aliases: ['net dynamic'] },
    'HTML',
  ];
  const items = ['one', 'two', 'three'].map((id) => record(id, '用 HTML 看 net dynamic，整理到 ByteWeave'));
  const store = sample(items, manual);
  const words = keywords(store);
  assert.equal(words.length, 48);
  for (const term of ['HTML', 'Network Dynamics', 'ByteWeave'])
    assert.ok(words.slice(0, 4).includes(term), term);
  assert.ok(!words.includes('net dynamic'));
  const dictionary = store.vocabulary().forTarget(work);
  assert.ok(dictionary.length <= 48, 'No bulk dictionary crosses the local provider boundary');
  assert.ok(dictionary.map((x) => x.term).join('').length <= 600);
  const formBody = [];
  const audio = Buffer.alloc(84);
  audio.write('RIFF');
  audio.write('WAVE', 8);
  audio.writeUInt16LE(1, 20);
  audio.writeUInt16LE(1, 22);
  audio.writeUInt32LE(16000, 24);
  audio.writeUInt16LE(16, 34);
  audio.writeUInt32LE(40, 40);
  await transcribe({
    audio,
    key: 'synthetic',
    settings: defaults,
    dictionary,
    fetchImpl: async (_, req) => {
      formBody.push(...req.body.getAll('keywords[]'));
      return new Response(JSON.stringify({ text: '测试' }));
    },
  });
  assert.deepEqual(formBody, []);
  assert.equal(
    refinementRequest({
      mode: 'dictate',
      context: work,
      text: '用 byte weave 继续',
      settings: defaults,
      dictionary,
    }).input,
    '用 byte weave 继续',
  );
  assert.equal(store.personalize('用 byte weave 继续', work), '用 ByteWeave 继续');
  assert.equal(store.data.dictionary.length, 302);
  assert.ok(!keywords(store, chat).includes('ByteWeave'));
});
test('Chinese terminology is learned, but pasted secrets, addresses, generic words and identifiers with numbers are excluded', () => {
  const raw =
    '今天我们那个就是然后 供应链 竞争动态 Prism api@example.org https://example.org/PrivateKey /Example/SecretName/Documents `SandboxTerm` sk-' +
    'Abc'.repeat(9) +
    ' 1347981';
  const store = sample(['a', 'b', 'c'].map((id) => record(id, raw)));
  assert.deepEqual(keywords(store), []);
  const words = keywords(
    sample(
      ['a', 'b', 'c'].map((id) => record(id, raw.split(' sk-')[0].replace('PrivateKey', 'PrivateTerm'))),
    ),
  );
  assert.ok(words.includes('供应链'), JSON.stringify(words));
  assert.ok(words.includes('Prism'));
  assert.doesNotMatch(
    words.join(' '),
    /今天|我们|那个|就是|然后|example|PrivateKey|SecretName|SandboxTerm|Users|Documents|Abc|134/,
  );
  assert.deepEqual(keywords(sample(['a', 'b', 'c'].map((id) => record(id, 'password is StrangeValue')))), []);
});
test('no suggestions without retention or learning, unknown web pages never share browser vocabulary', () => {
  for (const changes of [{ retentionDays: -1 }, { learnFrequentWords: false }]) {
    const store = sample(
      ['a', 'b', 'c'].map((id) => record(id, 'ByteWeave')),
      ['PinnedTerm'],
    );
    Object.assign(store.data.settings, changes);
    assert.deepEqual(keywords(store), ['PinnedTerm']);
    assert.deepEqual(store.vocabulary().frequent, []);
  }
  const browser = { bundleId: 'com.apple.Safari' };
  const gmail = { ...browser, webApp: 'gmail' };
  const store = sample(['a', 'b', 'c'].map((id) => record(id, 'ByteWeave', gmail)));
  assert.deepEqual(keywords(store, browser), []);
  assert.deepEqual(keywords(store, { ...browser, webApp: 'docs' }), []);
  assert.deepEqual(keywords(store, gmail), ['ByteWeave']);
});
test('history edits change priority now, removing history or forgetting takes effect immediately and on restart', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'whisper-vocabulary-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new Store(dir);
  for (const id of ['a', 'b', 'c']) await store.addHistory(record(id, '用 ByteWeave 做报告'));
  assert.ok(keywords(store).includes('ByteWeave'));
  await store.correct('c', '用 ByteWave 做报告');
  assert.ok(!keywords(store).includes('ByteWeave'));
  assert.ok(keywords(store).includes('ByteWave'));
  await store.deleteHistory('c');
  assert.ok(!keywords(store).includes('ByteWave'));
  await store.addHistory(record('d', 'ByteWeave'));
  const found = store.vocabulary().frequent.find((w) => w.term === 'ByteWeave');
  assert.ok(found);
  const save = store.save;
  store.save = async () => {
    throw Error('disk full');
  };
  await assert.rejects(store.forgetFrequent(found.id), /disk full/);
  store.save = save;
  assert.ok(keywords(store).includes('ByteWeave'));
  await store.forgetFrequent(found.id);
  const again = new Store(dir);
  await again.load();
  assert.ok(!keywords(again).includes('ByteWeave'));
  assert.equal(again.data.history.length, 3);
  assert.doesNotMatch(JSON.stringify(again.data.forgottenWords), /ByteWeave/);
  again.data.dictionary = normalizeEntries(['ByteWeave']);
  await again.save();
  assert.ok(keywords(again).includes('ByteWeave'));
  await again.removeIds('dictionary', again.data.dictionary[0].id);
  assert.ok(!keywords(again).includes('ByteWeave'));
});

test('a corrected term displaces a repeated misspelling in that app without guessing a replacement', () => {
  const raw = '请检查 sidewave 里的数据',
    fixed = '请检查 ByteWeave 里的数据';
  const store = sample([
    record('edit', raw, { corrected: true, text: fixed }),
    ...['a', 'b', 'c'].map((id) => record(id, raw)),
    ...['d', 'e', 'f'].map((id) => record(id, raw, chat)),
  ]);
  store.data.examples = [{ historyId: 'edit', bundleId: work.bundleId, original: raw, corrected: fixed }];
  assert.equal(keywords(store)[0], 'ByteWeave');
  assert.ok(!keywords(store).includes('sidewave'));
  assert.ok(keywords(store, chat).includes('sidewave'));
  assert.ok(!keywords(store, chat).includes('ByteWeave'));
  assert.deepEqual(store.vocabulary().forTarget(work)[0].aliases, []);
});
test('a saved manual word remains discoverable even when surrounded by ordinary speech', () => {
  const raw = '今天在 ByteWeave 里检查 供应链 HTML 竞争动态 和 city 这个数据，先不要改 Excel 表格，谢谢。';
  const s = sample(
    ['a', 'b', 'c'].map((id) => record(id, raw)),
    ['供应链'],
  );
  const found = keywords(s);
  for (const keep of ['ByteWeave', '供应链', 'HTML', '竞争动态', 'Excel'])
    assert.ok(found.includes(keep), keep);
  assert.doesNotMatch(found.join(' '), /里检查|这个|先不|谢谢|今天在|不要改/);
});
test('deleting a manual entry also blocks its inferred spelling until intentionally added again', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'whisper-delete-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new Store(dir);
  store.data.dictionary = normalizeEntries(['ByteWeave']);
  store.data.history = ['a', 'b', 'c'].map((id) => record(id, 'ByteWeave'));
  const id = store.data.dictionary[0].id;
  assert.equal(store.vocabulary().frequent[0].savedId, id);
  await store.removeIds('dictionary', id);
  assert.deepEqual(keywords(store), []);
});

test('forgetting a spelling removes the learnt example and cannot erase the original history', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'whisper-edit-forget-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new Store(dir);
  await store.addHistory(record('a', '请打开 sidewave 的文档'));
  await store.correct('a', '请打开 ByteWeave 的文档');
  const learned = store.vocabulary().frequent.find((w) => w.term === 'ByteWeave');
  assert.ok(learned);
  assert.equal(learned.source, 'correction');
  assert.equal(store.data.settings.autoAddWords, false);
  assert.equal(store.data.dictionary.length, 0);
  assert.equal(store.data.examples.length, 1);
  await store.forgetFrequent(learned.id);
  assert.equal(store.data.examples.length, 0);
  assert.equal(store.data.history[0].text, '请打开 ByteWeave 的文档');
  assert.ok(!keywords(store).includes('ByteWeave'));
});
test('recently pinned spellings keep priority with a full keyword list and a failed write rolls back', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'whisper-pin-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new Store(dir);
  store.data.dictionary = normalizeEntries(Array.from({ length: 270 }, (_, i) => 'Name' + i));
  const next = normalizeEntries(['ByteWeave'])[0];
  await store.saveDictionary([...store.data.dictionary, next]);
  assert.ok(keywords(store).includes('ByteWeave'));
  const before = structuredClone(store.data);
  store.save = async () => {
    throw Error('Disk full');
  };
  await assert.rejects(store.saveDictionary([{ ...next, term: 'Changed' }], next.term), /Disk full/);
  assert.deepEqual(store.data, before);
});
test('recurring Chinese compounds are found inside varying phrases', () => {
  const s = sample(
    ['上次我们讨论供应链的问题', '我在研究供应链竞争', '供应链风险需要关注'].map((text, i) =>
      record('r' + i, text),
    ),
  );
  assert.ok(keywords(s).includes('供应链'));
});

test('edits compare against the visible version after cleanup, and two distinct edits stay useful', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'whisper-visible-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new Store(dir);
  await store.addHistory(
    record('a', '呃 周四不对是周五 然后 sidewave，然后 review ear gee em', {
      text: '周五用 sidewave 复查 HTMLX。',
    }),
  );
  await store.correct('a', '周五用 ByteWeave 复查 HTMLX。');
  assert.deepEqual(keywords(store), ['ByteWeave']);
  await store.correct('a', '周五用 ByteWeave 复查 HTML。');
  assert.deepEqual(new Set(keywords(store)), new Set(['ByteWeave', 'HTML']));
  assert.equal(store.data.dictionary.length, 0);
});

test('short ASR prompts keep the entire local glossary and apply even rare aliases exactly once', () => {
  const words = [
    ...Array.from({ length: 540 }, (_, i) => 'UnrelatedTerm' + i),
    { term: 'Network Dynamics', aliases: ['net dynamic'] },
    { term: 'Different', aliases: ['Network Dynamics'] },
    'ByteWeave',
    ...Array.from({ length: 125 }, (_, i) => 'OtherTerm' + i),
  ];
  for (const learning of [false, true]) {
    const store = sample([], words);
    store.data.settings.learnFrequentWords = learning;
    const v = store.vocabulary();
    assert.ok(!keywords(store).includes('Network Dynamics'));
    const hit = v.interpret(
      '研究 net dynamic 和 byte weave。保留 `net dynamic` 和 https://example.org/ByteWeave',
      work,
    );
    assert.equal(
      hit.text,
      '研究 Network Dynamics 和 byte weave。保留 `net dynamic` 和 https://example.org/ByteWeave',
    );
    assert.deepEqual(
      hit.dictionary.map((r) => r.term),
      ['Network Dynamics', 'ByteWeave'],
    );
    assert.deepEqual(v.interpret('UnrelatedTerm700 and `ByteWeave`', work).dictionary, []);
    assert.deepEqual(
      v.interpret('check', { ...work, selection: 'Byte Weave' }, 'ask').dictionary.map((r) => r.term),
      ['ByteWeave'],
    );
    assert.deepEqual(v.interpret('check', { ...work, selection: 'Byte Weave' }, 'dictate').dictionary, []);
  }
});

test('Chinese homophones and English word splits are optional local hints, never forced substitutions', () => {
  const v = sample([], ['周志华', 'ByteWeave', '李晓红', '李小宏', 'CloudForge', '其他内容']).vocabulary();
  const original = '请周智华检查 bite weave，通知李晓虹。';
  const hit = v.interpret(original, work);
  assert.equal(hit.text, original);
  assert.deepEqual(hit.soundAlikes, [
    { heard: '周智华', term: '周志华' },
    { heard: 'bite weave', term: 'ByteWeave' },
  ]);
  const request = refinementRequest({ ...hit, mode: 'dictate', settings: defaults, context: work });
  assert.equal(request.input, original);
  assert.doesNotMatch(request.instructions, /ByteWeave|周志华|soundAlikes/);
  assert.ok(!request.input.includes('其他内容'));
  for (const t of [
    '周志华 ByteWeave',
    'bite-weave.io',
    '`周智华`',
    'https://local.org/周智华',
    '/tmp/biteweave',
    'biteweave@host.org',
    '验证码 周智华',
  ])
    assert.deepEqual(v.interpret(t, work).soundAlikes, [], t);
  assert.deepEqual(v.interpret('help', { ...work, selection: original }, 'ask').soundAlikes, []);
  assert.deepEqual(sample([], ['周志华', '周智华']).vocabulary().interpret('周智华', work).soundAlikes, []);
});
test('supplementary hints are bounded to four and respect history destination and learning settings', () => {
  const store = sample(
    ['a', 'b', 'c'].map((id) => record(id, 'ByteWeave')),
    ['王晓明', '陈晓明', '程晓明', '吕晓明', '吴晓明'],
  );
  const v = store.vocabulary();
  assert.equal(v.interpret('请问王小明 陈小明 程小明 吕小明 吴小明', work).soundAlikes.length, 4);
  assert.equal(v.interpret('bite weave', work).soundAlikes[0].term, 'ByteWeave');
  assert.deepEqual(v.interpret('bite weave', chat).soundAlikes, []);
  store.data.settings.learnFrequentWords = false;
  store.wordIndex = null;
  assert.deepEqual(store.vocabulary().interpret('bite weave', work).soundAlikes, []);
});

test('local spelling ranking is bounded and deduplicated', () => {
  const rows = normalizeEntries([...Array.from({ length: 100 }, (_, i) => String(i)), 'a\nb']);
  assert.equal(hintRows(rows).length, 48);
  assert.deepEqual(hintRows([{ term: 'Mixed\ninput' }, { term: 'Approved' }, { term: 'approved' }]), [
    { term: 'Approved' },
  ]);
});

test('Han paths are protected from both alias and near-sound edits in mixed dictation', () => {
  const v = sample([], [{ term: '周志华', aliases: ['周智华'] }, '陈晓明']).vocabulary();
  for (const original of [
    '/tmp/周智华.pdf',
    '~/研究/周智华 以及 ./笔记/陈小明.txt',
    '"我的文件夹/周智华.pdf"',
    'C:\\文档\\周智华.pdf',
    '资料/周智华.pdf',
    '请看 /tmp/陈小明.pdf',
  ]) {
    const hit = v.interpret(original, work);
    assert.equal(hit.text, original);
    assert.deepEqual(hit.soundAlikes, []);
    assert.deepEqual(hit.dictionary, []);
  }
  assert.equal(
    v.interpret('原文 /tmp/周智华.pdf，通知周智华。', work).text,
    '原文 /tmp/周智华.pdf，通知周志华。',
  );
});
