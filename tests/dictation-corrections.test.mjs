import test from 'node:test';
import assert from 'node:assert/strict';
import { matchCorrections } from '../src/dictation-corrections.mjs';
import { Store } from '../src/core.mjs';
import { wordID } from '../src/vocabulary.mjs';

const now = Date.parse('2026-12-25T10:00:00Z'),
  hour = 3600000;
const bundleId = 'org.sample.draft',
  app = { name: 'Draft', bundleId };
const query = '在 Get Hub 上测试模型',
  before = '这个模型用 Get Hub 提交',
  after = '这个模型用 GitHub 提交';
const sample = (id, original = before, corrected = after, extra = {}) => ({
  id,
  mode: 'dictate',
  bundleId,
  transcript: original,
  text: original,
  createdAt: new Date(now - 2 * hour).toISOString(),
  localEdits: [
    {
      source: 'target',
      before: original,
      after: corrected,
      observedAt: new Date(now - 2 * hour + 2000).toISOString(),
    },
  ],
  ...extra,
});
const settings = {
  learnCorrections: true,
  recordEdits: true,
  retentionDays: 7,
  visibleWordApps: [app],
};
const match = (text, history, extra = {}) => matchCorrections(text, { history, settings, ...extra }, now);

test('one spelling edit can help in context, independent edits increase its rank beyond the hour', () => {
  const first = sample('a');
  const [single] = match(query, [first]);
  assert.deepEqual(single, { id: 'a', heard: 'Get Hub', term: 'GitHub', count: 1, score: 0.7 });
  assert.ok(match('Get Hub by the station', [first])[0].score < 0.65);
  assert.equal(match(query, [first, first])[0].count, 1);
  const [repeat] = match(query, [first, sample('b')]);
  assert.equal(repeat.count, 2);
  assert.ok(repeat.score > single.score);
  assert.deepEqual(match('晚饭想吃什么', [first, sample('b')]), []);
  assert.deepEqual(match('Get Hubway', [first]), []);
  assert.deepEqual(
    match('Get Hub 或 GitHub', [first, sample('b', before, after.replace('GitHub', 'GitLab'))]),
    [],
  );
});

test('real target snapshots, manual revisions and reversals count once per recording', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const store = new Store('/unused');
  store.save = async () => {};
  Object.assign(store.data.settings, settings);
  const item = sample('a', before, after, { localEdits: [] });
  store.data.history.push(item);
  const target = { fromTarget: true };
  await store.correct(item.id, 'partial', target);
  await store.correct(item.id, after, target);
  assert.equal(matchCorrections(query, store.data, Date.now())[0].count, 1);
  await store.correct(item.id, before, target);
  assert.deepEqual(matchCorrections(query, store.data, Date.now()), []);
  await store.correct(item.id, after, target);
  await store.correct(item.id, 'partial');
  await store.correct(item.id, after);
  store.data.settings.recordEdits = false;
  assert.equal(matchCorrections(query, store.data, Date.now())[0].count, 1);
  await store.correct(item.id, before);
  assert.deepEqual(matchCorrections(query, store.data, Date.now()), []);
  await store.correct(item.id, after);
  store.data.history = [];
  assert.deepEqual(matchCorrections(query, store.data, Date.now()), []);
});

test('matching uses current permissions, retention and the original speech', () => {
  const first = sample('a');
  for (const patch of [
    { learnCorrections: false },
    { recordEdits: false },
    { retentionDays: -1 },
    { visibleWordApps: [] },
    { visibleWordApps: [{ ...app, enabled: false }] },
  ])
    assert.deepEqual(match(query, [first], { settings: { ...settings, ...patch } }), []);
  for (const patch of [
    { transcript: '原始语音中没有这个英文词' },
    { mode: 'ask' },
    { mode: 'translate' },
    { retryOf: 'x' },
    { error: 'failed' },
    { mandarinReview: 'unclear' },
    { createdAt: new Date(now - 8 * 24 * hour).toISOString() },
    { createdAt: 'invalid' },
    { localEdits: [{ ...first.localEdits[0], observedAt: new Date(now + hour).toISOString() }] },
    { localEdits: [{ ...first.localEdits[0], before: 'unrelated' }] },
  ])
    assert.deepEqual(match(query, [{ ...first, ...patch }]), []);
  for (const value of ['GitHub', 'get hub'])
    assert.deepEqual(match(query, [first], { forgottenWords: [wordID(value)] }), []);
});

test('Chinese phonetic variants require more evidence and conflicting names withdraw the hint', () => {
  const a = sample('a', '请林小舟确认论文', '请林晓舟确认论文');
  const b = { ...a, id: 'b' };
  const text = '请把论文发给林小周';
  const [single] = match(text, [a]),
    [repeat] = match(text, [a, b]);
  assert.equal(single.heard, '林小周');
  assert.equal(single.term, '林晓舟');
  assert.ok(single.score < 0.65 && repeat.score >= 0.65);
  const other = sample('c', a.text, '请林晓周确认论文');
  assert.deepEqual(match(text, [a, b, other]), []);
  assert.deepEqual(match('请把论文发给林小舟以及林晓周', [a, b, other]), []);
});

test('mixed-language acronyms and repeated transliterations survive, isolated rewrites do not', () => {
  const acronym = sample('one', '试试 SAOM 和 g w e s p。', '试试 SAOM 和 GWESP。');
  const x = sample('two', '打开艾克森进行研究', '打开 Axiom 进行研究');
  const text = '研究艾克森里的 g w e s p 和 SAOM';
  assert.deepEqual(match(text, [x]), []);
  const rows = match(text, [x, { ...x, id: 'three' }, acronym]);
  assert.deepEqual(
    rows.map((r) => r.term),
    ['Axiom', 'GWESP'],
  );
  assert.ok(rows[0].score > rows[1].score);
});

test('a repeated English typo is conditional on subject matter', () => {
  const a = sample('a', 'The model dialog is blocked.', 'The modal dialog is blocked.');
  const history = [a, { ...a, id: 'b' }];
  assert.ok(match('Estimate the statistical model.', history)[0].score < 0.65);
  assert.ok(match('Open the model dialog.', history)[0].score >= 0.65);
});

test('repeated short Chinese edits still need disambiguation when the topic changes', () => {
  const records = Array.from({ length: 5 }, (_, i) => sample(String(i), '核对餐数模型', '核对参数模型'));
  assert.ok(match('食堂的餐数', records)[0].score < 0.65);
  assert.ok(match('模型里的餐数', records)[0].score >= 0.65);
  assert.ok(match('模型里的餐树', records)[0].score >= 0.65);
  assert.deepEqual(match('模型里的参数', records), []);
});

test('sensitive content, protected spans, sentence rewrites and factual changes supply no evidence', () => {
  for (const text of ['password ' + query, '请看 `Get Hub`', 'https://example.com/Get Hubway'])
    assert.deepEqual(match(text, [sample('a')]), []);
  for (const [a, b] of [
    ['预约周一下午', '预约周五下午'],
    ['开会五次', '开会十次'],
    ['pay 120 now', 'pay 100 now'],
    ['approve payment', 'reject payment'],
    ['明天可以提交', '明天不要提交'],
    ['从头做个实验', '变成讨论文献'],
    ['请打开 ' + before, '请打开 ' + before + ' 的报告'],
    ['send to git@example.org', 'send to GitHub@example.org'],
    ['see https://example.org ' + before, 'see https://example.org ' + after],
    ['password ' + before, 'password ' + after],
  ])
    assert.deepEqual(match(a, [sample('a', a, b), sample('b', a, b)]), [], a);
});
