import test from 'node:test';
import assert from 'node:assert/strict';
import { Store, defaults, normalizeEntries } from '../src/core.mjs';
import { screenIndex } from '../src/screen-context.mjs';
import { wordID } from '../src/vocabulary.mjs';

const notes = { bundleId: 'com.apple.notes' };
const code = { bundleId: 'com.microsoft.vscode' };
function fixture(terms) {
  const store = new Store('/not-used');
  Object.assign(store.data.settings, { screenContext: true, learnFrequentWords: false, retentionDays: -1 });
  const screen = screenIndex(terms);
  const run = (text, context = notes, mode = 'dictate') => store.personalize(text, context, mode, screen);
  return { store, run };
}

test('a single sighting helps this utterance without history, learning, or a second request', () => {
  const { store, run } = fixture(['SAOM', 'GWESP', 'ERGM', 'RSiena', 'Snijders', 'CiteWeave', 'ByteWeave']);
  const input = '看 Sniders 的 s a o m，用 r sienna 检查 gwesp 和 e r g m';
  assert.equal(run(input), '看 Snijders 的 SAOM，用 RSiena 检查 GWESP 和 ERGM');
  assert.equal(run('Snyders 用 site weave 和 bite weave'), 'Snijders 用 CiteWeave 和 ByteWeave');
  assert.equal(run('比较 saom、ergm 和 R Siena'), '比较 SAOM、ERGM 和 RSiena');
  assert.equal(store.personalize(input, notes), input);
  assert.deepEqual(store.vocabulary().frequent, []);
  assert.doesNotMatch(JSON.stringify(store.data), /Snijders|CiteWeave|GWESP/);
});

test('off by default, revoked mid-turn, private speech, ask and translation skip screen corrections', () => {
  assert.equal(defaults.screenContext, false);
  const { store, run } = fixture(['OpenAI']);
  const text = 'Open AI';
  assert.equal(run(text), 'OpenAI');
  for (const mode of ['ask', 'translate']) assert.equal(run(text, notes, mode), text);
  assert.equal(run('password Open AI'), 'password Open AI');
  store.data.settings.screenContext = false;
  assert.equal(run(text), text);
  assert.equal(screenIndex(['OpenAI', 'password']), undefined);
  for (const bad of [null, {}, 'abc', [0], Array(49).fill('OpenAI'), ['a'.repeat(33)]])
    assert.equal(screenIndex(bad), undefined);
});

test('literal aliases, pinned spellings and suppressed words take precedence over the screen', () => {
  const { store, run } = fixture(['OpenAI', 'CiteWeave', 'ByteWeave', 'SAOM']);
  store.data.dictionary = normalizeEntries([
    { term: 'MyAssistant', aliases: ['open ai'] },
    { term: 'Byte', aliases: ['bite'] },
  ]);
  store.data.settings.alwaysWords = ['SiteWeave'];
  store.data.forgottenWords = [wordID('SAOM')];
  assert.equal(run('open ai 和 site weave 和 saom'), 'MyAssistant 和 SiteWeave 和 saom');
  assert.equal(run('bite weave'), 'Byte weave');
  assert.equal(run('cite weave'), 'SiteWeave');
});

test('restore abbreviations already present in personal vocabulary and skip ambiguous screen spellings', () => {
  const { store, run } = fixture([
    'SAOM',
    'ByteWeave',
    'ByteweAve',
    'CiteWeave',
    'SiteWeave',
    'Tom Snijders',
  ]);
  store.data.dictionary = normalizeEntries(['SAOM']);
  assert.equal(run('saom 和 Sniders'), 'SAOM 和 Snijders');
  assert.equal(run('byte weave and sight weave'), 'byte weave and sight weave');
});

test('only change Chinese homophones with name cues or a matching technical compound', () => {
  const { run } = fixture([
    '陈晓明',
    '周志华',
    '随机效应',
    '竞争网络',
    '计算机',
    '工作室',
    '李晓红',
    '李小宏',
  ]);
  assert.equal(run('陈小明教授，请周智华看随机校应和竞挣网络'), '陈晓明教授，请周志华看随机效应和竞争网络');
  for (const text of ['她在工作时说的', '计算鸡蛋', '陈小明', '请李晓虹检查', '请陈小明看陈小明白了没有'])
    assert.equal(run(text), text);
});

test('leave normal words, longer identifiers, code, links, file paths and mail intact', () => {
  const { run } = fixture([
    'SAOM',
    'GWESP',
    'IT',
    'CAN',
    'THE',
    'LOOP',
    'CODE',
    'MODEL',
    'US',
    'price_window',
    'OpenAI',
  ]);
  for (const text of [
    'Can it use the loop and show us the model code?',
    'price window',
    'saom2 use_saom mysaom gwespBot saom_abc',
    'https://saom.org/a 私人/saom.csv saom@example.org ~/saom `open ai`',
    'open\nai',
    'open, ai',
    'a'.repeat(4001) + ' saom',
  ])
    assert.equal(run(text), text);
  assert.equal(run('price window 和 `price window`', code), 'price_window 和 `price window`');
  assert.equal(run('saom 和 `saom`'), 'SAOM 和 `saom`');
});

test('a partial sound match cannot collapse ordinary English into a brand name', () => {
  const { run } = fixture(['OpenAI', 'GitHub', 'ChatGPT', 'ByteWeave']);
  for (const text of ['Open a book', 'open a file', 'open eye', 'get hub', 'Open A. I.'])
    assert.equal(run(text), text);
  assert.equal(run('open a i 和 chat g p t'), 'OpenAI 和 ChatGPT');
});
test('a known product spelling is confined to the original target', () => {
  const { store } = fixture([]);
  const target = { bundleId: 'com.openai.codex', appName: 'Codex' };
  const text = '在 code x 里检查';
  assert.equal(store.personalize(text, target, 'dictate', screenIndex(['SAOM'], target)), '在 Codex 里检查');
  assert.equal(store.personalize(text, notes, 'dictate', screenIndex(['SAOM'], notes)), text);
});

test('only a visible technical compound can bridge a single retroflex sound error', () => {
  const { store, run } = fixture(['文献综述', '陈子明']);
  assert.equal(run('请做文献中述'), '请做文献综述');
  assert.equal(store.personalize('请做文献中述', notes), '请做文献中述');
  assert.equal(run('陈志明教授'), '陈志明教授');
  assert.equal(run('请看文献中数和文件中述'), '请看文献中数和文件中述');
  assert.equal(run('请看 `文献中述`'), '请看 `文献中述`');
});

const assistant = { bundleId: 'com.openai.codex', appName: 'ChatGPT' };
test('a visible full name resolves both occurrences of a Mandarin rendering, without a typed hint', () => {
  const { run, store } = fixture(['Navid Taylor', 'Janina', 'Janina Smith', 'Joelle', 'PhD']);
  assert.equal(run('应该是南卫的吧，还是发给南卫的？', assistant), '应该是 Navid 的吧，还是发给 Navid 的？');
  assert.equal(run('应该是南味的吧，还是发给南味的。'), '应该是 Navid 的吧，还是发给 Navid 的。');
  assert.equal(run('我说 NAV 的肯定是指这个人呀。'), '我说 Navid 的肯定是指这个人呀。');
  assert.equal(run('我说 Neved 指的就是这个人。'), '我说 Navid 指的就是这个人。');
  assert.equal(run('应该是navid的吧，还是发给南卫的？'), '应该是 Navid 的吧，还是发给 Navid 的？');
  assert.equal(run('联系 NAVid 和 janina。'), '联系 Navid 和 Janina。');
  assert.equal(run('请发给纳维德，别发给 Janina。'), '请发给 Navid，别发给 Janina。');
  assert.equal(run('发给南维。'), '发给 Navid。');
  assert.equal(run('给南卫写邮件。'), '给 Navid 写邮件。');
  assert.equal(run('发送给南卫。'), '发送给 Navid。');
  assert.equal(run('南卫已经回复我了。'), 'Navid 已经回复我了。');
  assert.equal(run('南卫昨天给我发了邮件。'), 'Navid 昨天给我发了邮件。');
  assert.equal(store.personalize('发给南卫。', assistant), '发给南卫。');
  assert.doesNotMatch(JSON.stringify(store.data), /Navid|Taylor|Janina|南卫/);
});
test('name resolution uses sound, person cues and a unique visible spelling, never a global alias', () => {
  const { run, store } = fixture(['Navid', 'Lisa Summers', 'David James', 'Luca', 'May', 'Will', 'Director']);
  assert.equal(run('帮我联系丽莎。'), '帮我联系 Lisa。');
  assert.equal(run('发给大卫和卢卡。'), '发给 David 和 Luca。');
  assert.equal(run('发给南卫。'), '发给 Navid。');
  for (const input of [
    '帮我发给那位教授。',
    '发给哪位？',
    '不要难为他。',
    '南纬三十度。',
    '南卫的意思是什么？',
    '写成南卫了。',
    '这个字被写成了南卫。',
    '南卫生间。',
    '没有联系难为情的人。',
    '问一下那位的电话。',
    '财务数据里的 NAV 是净资产。',
    '导航用 NAV。',
    '发给 NAV 文件夹。',
    '发给 `南卫`。',
    '发给 navid@example.org。',
    '发给 ~/navid。',
    '发给 https://example.com/navid。',
    'may i contact will tomorrow?',
    'Will it rain in may?',
    '发给南卫，然后检查南卫生间。',
  ])
    assert.equal(run(input), input);
  for (const other of ['Navin', 'Navi', 'Naveed']) {
    const ambiguous = fixture(['Navid Smith', other + ' Johnson']);
    assert.equal(ambiguous.run('还是发给南卫吧？'), '还是发给南卫吧？');
    assert.equal(ambiguous.run('我说 NAV 指的是这个人。'), '我说 NAV 指的是这个人。');
  }
  assert.equal(fixture(['NAV', 'Navid']).run('发给 NAV。'), '发给 NAV。');
  assert.equal(fixture(['南卫', 'Navid']).run('发给南卫。'), '发给南卫。');
  store.data.settings.style = '不要空格';
  assert.equal(run('联系南卫。'), '联系Navid。');
  store.data.dictionary = normalizeEntries([{ term: 'Nanwei', aliases: ['南卫'] }]);
  store.wordIndex = null;
  assert.equal(run('发给南卫。'), '发给Nanwei。');
  store.data.dictionary = [];
  store.wordIndex = null;
  store.data.forgottenWords = [wordID('Navid')];
  assert.equal(run('发给南卫。'), '发给南卫。');
});

test('a reorganized sentence cannot silently substitute a different recipient', () => {
  const { store } = fixture([]);
  const index = screenIndex(['Navid Taylor', 'Lisa Green']);
  const raw = '我想问一下，还是发给南卫吗？';
  const feedback = {};
  const run = (text, source = raw) =>
    store.personalize(text, assistant, 'dictate', index, { raw: source, feedback });
  assert.equal(run('要发给李老师吗？'), '我想问一下，还是发给 Navid 吗？');
  assert.equal(feedback.applied, true);
  assert.equal(run('还是发给南卫吗？'), '还是发给 Navid 吗？');
  assert.equal(run('发给丽莎。', '发给南卫，不对，发给丽莎。'), '发给 Lisa。');
  assert.equal(run('改成发给丽莎。', '发给南卫，改成发给丽莎。'), '改成发给 Lisa。');
  store.data.settings.screenContext = false;
  assert.equal(run('还是发给南卫吗？'), '还是发给南卫吗？');
});
