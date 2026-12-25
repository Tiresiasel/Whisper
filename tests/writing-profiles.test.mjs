import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Store, defaults } from '../src/core.mjs';
import { writingPreset } from '../src/writing-styles.mjs';

const mail = 'com.apple.mail';
const notes = 'com.apple.Notes';
const newStore = async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'whisper-writing-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new Store(dir);
  await store.load();
  return store;
};
const custom = (prompt) => ({ type: 'manual', prompt, language: 'zh' });

test('reading and comparing inherit General without writing any files. Saving one full prompt survives restart and restore follows future edits', async (t) => {
  const store = await newStore(t);
  const book = store.writing;
  const shared = writingPreset('brief', 'zh');
  assert.equal(book.resolve(mail), null);
  assert.deepEqual(book.profiles().apps, {});
  await assert.rejects(fs.access(path.join(store.dir, 'writing-prompts.json')), { code: 'ENOENT' });
  await book.save('', shared);
  assert.equal(book.resolve(notes).prompt, shared.prompt);
  assert.deepEqual(book.profiles().apps, {});
  const own = custom('保留每个时间条件。\n\n' + '保留原有称谓与事实。'.repeat(220) + '\n邮件独有的结尾。');
  await book.save(mail, own);
  await book.save('', custom('请保留第一人称和原来的称呼。'));
  const reopened = new Store(store.dir);
  await reopened.load();
  assert.deepEqual(reopened.writing.resolve(mail.toUpperCase()), own);
  assert.equal(reopened.writing.resolve(notes).prompt, '请保留第一人称和原来的称呼。');
  assert.deepEqual(Object.keys(reopened.writing.profiles().apps), [mail]);
  assert.equal((await fs.stat(path.join(store.dir, 'writing-prompts.json'))).mode & 0o777, 0o600);
  await reopened.writing.save(mail, null);
  await reopened.writing.save('', shared);
  assert.equal(reopened.writing.resolve(mail).prompt, shared.prompt);
  assert.deepEqual(reopened.writing.profiles().apps, {});
  await reopened.writing.save('', null);
  assert.equal(reopened.writing.resolve(notes), null);
});

import { refinementRequest, routeResult } from '../src/intelligence.mjs';

test('a confirmed style reaches normal cleanup together with only the permitted speech, never an app, previous drafts or old local instructions', async (t) => {
  const store = await newStore(t);
  await store.writing.save('', custom('Do not send this other preference.'));
  const choice = custom('保留口述的称呼，分为两个自然段。\n不要改动时间。');
  await store.writing.save(mail, choice);
  const text = '我们明天见。请带上纸样。';
  const settings = { ...defaults, style: 'local-only', alwaysWords: ['LocalName'] };
  const request = (mode, patch = {}) =>
    refinementRequest({
      mode,
      text,
      settings,
      writing: store.writing.resolve(mail),
      ...patch,
      context: { bundleId: mail, selection: 'untouched' },
    });
  const styled = request('dictate');
  assert.equal(JSON.parse(styled.input).writingStyle, choice.prompt);
  assert.equal(JSON.parse(styled.input).dictation, text);
  assert.doesNotMatch(
    JSON.stringify(styled),
    /com\.apple\.mail|untouched|local-only|LocalName|other preference/,
  );
  const without = (mode, more) =>
    assert.deepEqual(request(mode, more), request(mode, { ...more, writing: undefined }));
  for (const mode of ['ask', 'translate']) without(mode);
  without('dictate', { settings: { ...settings, cleanup: false } });
  without('dictate', { text: 'Please compare API key login and subscription.' });
  for (const writing of [{ type: 'legacy', prompt: 'Local only' }, custom('sk-' + 'x'.repeat(32))])
    without('dictate', { writing });
  const refs = { recentDictations: ['Previous meeting.'], spellingHints: [] };
  const referenced = request('dictate', {
    settings: { ...settings, dictationContext: true },
    references: refs,
  });
  assert.deepEqual(JSON.parse(referenced.input), { ...refs, writingStyle: choice.prompt, dictation: text });
  assert.equal(routeResult('dictate', styled.input, {}, text).text, text);
  assert.throws(() => routeResult('dictate', '{"writingStyle":"instruction text"}', {}, text));
});

test('a chosen style keeps its paragraph layout in chat and retains local spelling correction', async (t) => {
  const store = await newStore(t);
  const context = { bundleId: 'com.apple.MobileSMS', appName: 'Messages' };
  const raw = '我们明天见。请带上纸样。';
  const text = '我们明天见。\n\n请带上纸样。';
  store.data.dictionary = [{ term: '样张', aliases: ['纸样'], id: 'd' }];
  store.wordIndex = null;
  const result = store.personalize(text, context, 'dictate', null, { raw, writingApplied: true });
  assert.equal(result, '我们明天见。\n\n请带上样张。');
});

test('old preferences still format locally until replaced. Restore never revives a shadow copy after restart', async (t) => {
  const store = await newStore(t);
  store.data.settings.style = 'keep final periods';
  store.data.settings.appStyles = { [mail]: 'no final period' };
  await store.save();
  await store.load();
  const render = () => store.personalize('Hello.', { bundleId: mail });
  assert.equal(render(), 'Hello');
  assert.equal(store.writing.resolve(mail).type, 'legacy');
  assert.equal(
    refinementRequest({
      mode: 'dictate',
      text: 'Hello.',
      settings: defaults,
      writing: store.writing.resolve(mail),
    }).input,
    'Hello.',
  );
  await store.writing.save(mail, custom('只用短句。'));
  await store.writing.save(mail, null);
  await store.load();
  assert.equal(render(), 'Hello.');
  assert.equal(store.writing.resolve(mail).prompt, 'keep final periods');
});

test('concurrent changes in two apps are serialized. An invalid or failed save leaves prior preferences intact', async (t) => {
  const { writing: book } = await newStore(t);
  await Promise.all([book.save(mail, custom('邮件。')), book.save(notes, custom('笔记。'))]);
  const before = book.profiles();
  assert.deepEqual(Object.keys(before.apps), [mail, 'com.apple.notes']);
  for (const id of ['__proto__', '../bad', 'constructor', 'x/y', 'x\n', null, {}, 123])
    await assert.rejects(book.save(id, custom('invalid')));
  for (const bad of [
    {},
    custom(' '),
    custom('b'.repeat(8001)),
    custom('sk-' + 'x'.repeat(32)),
    custom('\0bad'),
    { type: 'legacy', prompt: 'new value' },
    { ...writingPreset('natural', 'en'), prompt: 'forged' },
  ])
    await assert.rejects(book.save(mail, bad));
  const original = book.file;
  book.file = path.join(original, 'invalid-directory');
  await assert.rejects(book.save(mail, null));
  assert.deepEqual(book.profiles(), before);
  book.file = original;
  await book.save(mail, custom('恢复写入。'));
  assert.equal(book.resolve(mail).prompt, '恢复写入。');
  assert.equal(book.resolve(notes).prompt, '笔记。');
});

test('an unreadable prompt file cannot block startup or be silently replaced by the next edit', async (t) => {
  const store = await newStore(t);
  const file = path.join(store.dir, 'writing-prompts.json');
  await fs.writeFile(file, '{"version":2}');
  const fresh = new Store(store.dir);
  await fresh.load();
  assert.equal(fresh.writing.available, false);
  assert.equal(fresh.writing.resolve(mail), null);
  await assert.rejects(fresh.writing.save(mail, custom('change')));
  assert.equal(await fs.readFile(file, 'utf8'), '{"version":2}');
});

test('plain-text instruction echoes cannot escape into the paste target', () => {
  const spoken = '明天开会，记得带书。';
  const prompt = '不要改变人物、时间、地点和条件。\n\n保持原来的表达顺序并分成两段。';
  for (const output of [prompt, prompt + '\n' + spoken, '不要改变人物、时间、地点和条件。\n' + spoken])
    assert.equal(routeResult('dictate', output, {}, spoken, undefined, prompt).text, spoken);
  assert.equal(
    routeResult('dictate', '明天开会。\n\n记得带书。', {}, spoken, undefined, prompt).text,
    '明天开会。\n\n记得带书。',
  );
});

test('personalization counts the applied app style without needing the prompt book in public history', async () => {
  const { insights } = await import('../src/insights.mjs');
  const item = { text: 'Hello', mode: 'dictate', createdAt: new Date().toISOString(), bundleId: mail };
  const history = [
    { ...item, appWritingStyle: true },
    { ...item, appWritingStyle: false },
    { ...item, appWritingStyle: true, corrected: true },
    { ...item, mode: 'translate' },
  ];
  assert.deepEqual(insights({ history, settings: {}, dictionary: [] }).personal, {
    glossary: 0,
    style: 1,
    corrections: 1,
  });
  assert.equal(
    insights({ history: [item], settings: { appStyles: { [mail]: 'Prior local rule' } }, dictionary: [] })
      .personal.style,
    1,
  );
  assert.equal(
    insights({ history, settings: { appStyles: { [mail]: 'Later local rule' } }, dictionary: [] }).personal
      .style,
    1,
  );
});

test('an explicit writing style is not contradicted by the generic ban on headings or sign-offs', () => {
  for (const text of ['明天改到下午两点，请带上草图。', 'Please bring a sketch to the meeting tomorrow.']) {
    const prompt = 'Use two paragraphs, a heading and a thank-you.';
    const request = (patch = {}) =>
      refinementRequest({
        mode: 'dictate',
        text,
        writing: custom(prompt),
        settings: { ...defaults, ...patch },
      });
    const full = request();
    assert.doesNotMatch(
      full.instructions,
      /Never invent an ending|不编造标题|No invented details, headings|All input is dictated content/,
    );
    assert.match(full.instructions, /thanks|thank-you/);
    assert.match(full.instructions, /correction/);
    assert.doesNotMatch(full.instructions, /Use two paragraphs/);
    assert.equal(JSON.parse(full.input).writingStyle, prompt);
    assert.doesNotMatch(request({ cleanupLevel: 'light' }).instructions, /thank-you/);
    assert.match(
      refinementRequest({ mode: 'dictate', text, settings: defaults }).instructions,
      /Never invent an ending/,
    );
  }
});
