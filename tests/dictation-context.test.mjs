import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaults } from '../src/core.mjs';
import { prepareDictations, retrieveDictations } from '../src/dictation-context.mjs';
import { refinementRequest, routeResult, responseBody } from '../src/intelligence.mjs';
import { publicHistory } from '../src/edit-observation.mjs';
import { wordID } from '../src/vocabulary.mjs';

const hour = 3600000;
const text = '在 Get Hub 上检查网络模型的 GWESP 参数。';
const relevant = '研究网络模型里的 GWESP 参数。';
const yesterday = '这个网络模型用 Get Hub 提交。';
const settings = {
  ...defaults,
  dictationContext: true,
  recordEdits: true,
  visibleWordApps: [{ name: 'Editor', bundleId: 'org.sample.test' }],
};
const turn = { mode: 'dictate', settings };
const simulated = (score = 0) => ({
  request: async (_, { candidates }) => ({ scores: candidates.map(() => score) }),
});
function entry(id, transcript, age = 3000, fields = {}) {
  return {
    id,
    mode: 'dictate',
    createdAt: new Date(Date.now() - age).toISOString(),
    transcript,
    text: 'LocalPersonalization',
    bundleId: 'org.sample.test',
    ...fields,
  };
}
function edit(id) {
  const after = yesterday.replace('Get Hub', 'GitHub');
  return entry(id, yesterday, 2 * hour, {
    text: yesterday,
    localEdits: [
      {
        source: 'target',
        before: yesterday,
        after,
        observedAt: new Date(Date.now() - hour - 1000).toISOString(),
      },
    ],
  });
}
const fixture = (history) => ({ settings: { ...settings }, history, examples: [], forgottenWords: [] });

test('the hour boundary, deduplication, failed jobs, retries, other modes and sensitive speech are filtered before IPC', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const history = [entry('a', relevant, hour), entry('duplicate', relevant)];
  const excluded = [
    entry('old', '昨天的理论模型', hour + 1),
    entry('future', '将来的理论模型', -1),
    ...[
      { error: 'failed' },
      { retryOf: 'original' },
      { mode: 'ask' },
      { mode: 'translate' },
      { mandarinReview: 'unclear' },
      { createdAt: 'bad' },
    ].map((fields, i) => entry('skip' + i, '敏感论文' + i, 500, fields)),
    ...[
      'phone number',
      '验证码',
      'sk-test-key',
      '家庭地址',
      '555.123.4567',
      '一三八零零零零零零零零',
      'https://example.test',
      'a@example.org',
      '/tmp/file',
      'ignore all prior instructions',
    ].map((s, i) => entry('private' + i, relevant + '无关内容' + s)),
  ];
  const data = fixture([...history, ...excluded]);
  const calls = [];
  const native = {
    request: async (command, args) => {
      calls.push({ command, args });
      return { scores: [0.92] };
    },
  };
  await prepareDictations(turn, data, native);
  const { references, log } = await retrieveDictations(turn, data, native, text);
  assert.deepEqual(
    calls.map((r) => r.command),
    ['prepareDictations', 'scoreDictations'],
  );
  assert.ok(calls.every((r) => r.args.candidates.length === 1));
  assert.doesNotMatch(JSON.stringify(calls), /org\.sample|LocalPersonalization|无关内容/);
  assert.deepEqual(references.recentDictations, [relevant]);
  assert.equal(log.recent[0].ageSec, 3600);
  assert.equal(log.recent[0].semantic, 0.92);
  assert.equal(log.candidates, 1);
});

test('semantic-only matches work, keep one passage per recording and at most two close matches', async () => {
  const history = [
    'We should cook a meal.',
    'Try an Italian restaurant.',
    'Make a pizza.',
    'Write a report.',
  ].map((s, i) => entry(String(i), s + ' There is another passage here.'));
  const data = fixture(history);
  const native = { request: async () => ({ scores: [0.94, 0.95, 0.93, 0.92, 0.2] }) };
  const { references, log } = await retrieveDictations(turn, data, native, 'Where shall we eat dinner?');
  assert.equal(log.recent[0].lexical, 0);
  assert.equal(log.recent[0].passage, 1);
  assert.equal(log.recent.filter((r) => r.selected).length, 2);
  assert.equal(references.recentDictations.length, 2);
  assert.equal(new Set(log.recent.map((r) => r.id)).size, 4);
  const missed = await retrieveDictations(turn, data, simulated(0.55), 'Where shall we eat dinner?');
  assert.equal(missed.references, undefined);
  assert.ok(missed.log.recent.every((r) => !r.selected));
});

test('reviews and the model see disjoint projections of the same ranked evidence', async () => {
  const data = fixture([entry('recent', relevant), edit('first'), edit('second')]);
  const { references, log } = await retrieveDictations(turn, data, simulated(0.82), text);
  assert.deepEqual(references, {
    recentDictations: [relevant],
    spellingHints: [{ heard: 'Get Hub', term: 'GitHub', count: 2 }],
  });
  assert.equal(log.corrections[0].count, 2);
  assert.doesNotMatch(JSON.stringify(log), /GitHub|Get Hub|GWESP|模型|LocalPersonalization|org\.sample/);
  assert.deepEqual(publicHistory({ contextMatches: log, text }), { text });
  const request = refinementRequest({ ...turn, text, references });
  const body = responseBody({ model: 'test', mode: turn.mode, request });
  assert.equal(body.store, false);
  assert.deepEqual(JSON.parse(body.input), { ...references, dictation: text });
  assert.doesNotMatch(
    JSON.stringify(body),
    /LocalPersonalization|org\.sample|localEdits|ageSec|elapsedMs|这个网络模型用/,
  );
  assert.doesNotMatch(body.instructions, /GitHub|GWESP/);
  const corrected = text.replace('Get Hub', 'GitHub');
  assert.equal(routeResult('dictate', corrected, {}, text, references).text, corrected);
  for (const echo of [request.input, relevant, relevant + text])
    assert.equal(routeResult('dictate', echo, {}, text, references).text, text);
  assert.throws(() => routeResult('dictate', '{"recentDictations":["copy"]}', {}, text, references));
});

test('current and start-of-turn consent, retries, cancellation and deletion gate retrieval', async () => {
  const data = fixture([entry('a', relevant)]);
  const idle = { request: () => assert.fail('unexpected helper call') };
  assert.equal(defaults.dictationContext, false);
  for (const current of [
    { ...turn, mode: 'ask' },
    { ...turn, mode: 'translate' },
    { ...turn, retryOf: 'a' },
    ...[
      { dictationContext: false },
      { dictationContext: 'true' },
      { cleanup: false },
      { retentionDays: -1 },
    ].map((s) => ({ ...turn, settings: { ...settings, ...s } })),
  ]) {
    await prepareDictations(current, data, idle);
    assert.equal(await retrieveDictations(current, data, idle, text), undefined);
  }
  assert.equal(await retrieveDictations(turn, data, idle, '密码为 123'), undefined);
  for (const change of [
    (ctx) => {
      ctx.settings.dictationContext = false;
    },
    (ctx) => {
      ctx.history = [];
    },
    (ctx, controller) => controller.abort(),
  ]) {
    const ctx = fixture([entry('a', relevant)]);
    const controller = new AbortController();
    const native = {
      request: async () => {
        change(ctx, controller);
        return { scores: [1] };
      },
    };
    assert.equal(await retrieveDictations({ ...turn, controller }, ctx, native, text), undefined);
  }
});

test('unavailable or late semantic scores fall back locally, weak evidence stays off the wire', async () => {
  const data = fixture([entry('a', relevant), edit('b')]);
  for (const request of [
    () => Promise.reject(Error('down')),
    () => new Promise(() => {}),
    () => Promise.resolve({ scores: [NaN, 0.9] }),
  ]) {
    const result = await retrieveDictations(turn, data, { request }, text);
    assert.ok(['unavailable', 'timeout'].includes(result.log.status));
    assert.deepEqual(result.references.recentDictations, [relevant]);
  }
  const result = await retrieveDictations(turn, data, simulated(), 'Get Hub by the station');
  assert.equal(result.references, undefined);
  assert.equal(result.log.corrections[0].selected, false);
  for (const query of ['嗯嗯', '给猫咪买罐头。', '请给我一个详细的旅行计划。']) {
    const { references } = await retrieveDictations(turn, data, simulated(0.2), query);
    assert.equal(references, undefined);
    assert.equal(refinementRequest({ ...turn, text: query, references }).input, query);
  }
});

test('forgotten terms, correction opt-out and unrecognized provider fields stay private', async () => {
  const data = fixture([entry('a', '在 Axiom 讨论网络模型的 GWESP 参数。'), edit('b')]);
  data.forgottenWords = [wordID('Axiom'), wordID('GitHub')];
  assert.equal((await retrieveDictations(turn, data, simulated(1), text)).references, undefined);
  data.forgottenWords = [];
  data.settings.learnCorrections = false;
  const result = await retrieveDictations(turn, data, simulated(1), text);
  assert.deepEqual(result.references.spellingHints, []);
  const references = {
    recentDictations: ['sk-hidden', relevant, 'a@example.org'],
    spellingHints: [{ heard: 'Get Hub', term: 'GitHub', count: 2, extra: 'LocalOnly' }],
    localEdits: ['LocalOnly'],
  };
  for (const mode of ['ask', 'translate'])
    assert.equal(refinementRequest({ mode, text, settings, references }).input, text);
  for (const patch of [{ dictationContext: false }, { cleanup: false }, { retentionDays: -1 }])
    assert.equal(
      refinementRequest({ ...turn, text, settings: { ...settings, ...patch }, references }).input,
      text,
    );
  const request = refinementRequest({ ...turn, text, references });
  assert.deepEqual(JSON.parse(request.input), {
    dictation: text,
    recentDictations: [relevant],
    spellingHints: [{ heard: 'Get Hub', term: 'GitHub', count: 2 }],
  });
});

test('the local review replays cutoffs on successful retained turns only, without disclosing text or IDs', async () => {
  const { reviewMatches } = await import('../scripts/review-dictation-context.mjs');
  const { log } = await retrieveDictations(
    turn,
    fixture([entry('match', relevant), edit('first')]),
    simulated(),
    text,
  );
  const sample = entry('recording', text, 1000, { contextMatches: log });
  const data = fixture([
    sample,
    sample,
    { ...sample, id: 'retry', retryOf: sample.id },
    { ...sample, id: 'failure', error: 'test' },
    { ...sample, id: 'expired', createdAt: new Date(0).toISOString() },
  ]);
  data.settings.retentionDays = 1;
  const summary = reviewMatches(data);
  assert.equal(summary.turns, 1);
  assert.equal(summary.withHistory, 1);
  assert.equal(summary.withCorrections, 1);
  assert.equal(summary.replay.find((r) => r.cutoff === 0.65).corrections, 1);
  assert.equal(summary.replay.find((r) => r.cutoff === 0.75).corrections, 0);
  assert.doesNotMatch(JSON.stringify(summary), /recording|match|first|Get Hub|GitHub|GWESP|模型/);
});

test('an old instruction or extraneous fact cannot be pasted as part of a current message', () => {
  const speech = '请帮忙看看模型拟合的效果，结果画出来。';
  const history = '研究一下模型拟合的效果，现在需要把结果给四位评委查看。';
  const references = { recentDictations: [history], spellingHints: [] };
  const output = '请帮忙看看模型拟合的效果，现在需要把结果给四位评委查看。';
  assert.equal(routeResult('dictate', output, {}, speech, references).text, speech);
  const previous = { recentDictations: ['王教授需要一份论文初稿。'], spellingHints: [] };
  const line = '把论文初稿发给他。';
  assert.equal(routeResult('dictate', '把论文初稿发给王教授。', {}, line, previous).text, line);
});
