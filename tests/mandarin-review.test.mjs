import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { setImmediate as tick } from 'node:timers/promises';
import { reviewEnabled, reviewDictation, startReview } from '../src/mandarin-review.mjs';
import { defaults } from '../src/core.mjs';

const quiet = Buffer.alloc(44 + 32000);
const part = (text, confidence = 0.99) => ({ text, confidence });
const review = (raw, local, options = {}) =>
  reviewDictation({ raw, text: raw, audio: quiet, parts: [part(local)], ...options });

test('on-device review is confined to Mandarin and mixed dictation', () => {
  assert.ok(reviewEnabled(defaults, 'dictate'));
  assert.ok(reviewEnabled({ ...defaults, language: 'zh', mixedLanguage: false }, 'dictate'));
  for (const [mode, patch] of [
    ['ask', {}],
    ['translate', {}],
    ['dictate', { language: 'en' }],
    ['dictate', { mandarinReview: false }],
    ['dictate', { mixedLanguage: false }],
    ['dictate', { mandarinReview: 'true' }],
  ])
    assert.equal(reviewEnabled({ ...defaults, ...patch }, mode), false);
});

test('high confidence connected speech can recover a question and pronoun across cleanup punctuation', () => {
  const local = '两边是一致吗 ？我怎么感觉有点偏差。';
  const expected = '两边是一致吗？我怎么感觉有点偏差。';
  for (const heard of ['一只猫怎么', '一只毛子吗？', '一只吗？', '一只毛怎么']) {
    const raw = '两边是' + heard + '感觉有点偏差。';
    const answer = review(raw, local, { text: raw.replace('毛子', '帽子') });
    if (heard === '一只吗？') assert.equal(answer.text, raw, 'insufficient phonetic agreement');
    else assert.deepEqual(answer, { text: expected, uncertain: false });
  }
  const raw = '文件能同步猫怎么找到更新？';
  assert.equal(review(raw, '文件能同步吗？我怎么找到更新？').text, '文件能同步吗？我怎么找到更新？');
});

test('never invent a question from weak or conflicting evidence or alter protected content', () => {
  const raw = '两边是一只猫怎么感觉有点偏差。';
  const local = '两边是一致吗？我怎么感觉有点偏差。';
  for (const parts of [
    undefined,
    [],
    [part(local, 0.84)],
    [part(local, NaN)],
    [part(local, 1.1)],
    [null],
    [part('两边是不同吗？我怎么感觉有点偏差。')],
    [part('两边是同步吗？我怎么感觉有点偏差。')],
  ]) {
    assert.deepEqual(review(raw, local, { parts }), { text: raw, uncertain: false });
  }
  for (const prefix of ['密码是', 'https://example.org/test ', '两边是一再确认，', '`demo` '])
    assert.equal(review(prefix + raw, local).text, prefix + raw);
  for (const word of ['不一致', '没保存', '两只猫', '一只猫1', 'API', '一只猫10'])
    assert.equal(review(raw.replace('一只猫', word), local).text, raw.replace('一只猫', word));
  const cleaned = '两边的数字不同，请再核对。';
  assert.equal(review(raw, local, { text: cleaned }).text, cleaned);
});

test('a causative must be audible, bounded by matching speech, and already negated', () => {
  const local = '我当时没让你发布文稿。';
  const raw = '我当时没有你发布文稿。';
  assert.equal(review(raw, local, { text: '我当时没有，你发布文稿。' }).text, local);
  assert.equal(review(raw, local, { text: '我当时没有让你发布文稿。' }).text, '我当时没有让你发布文稿。');
  for (const original of [
    '我当时没有，你发布文稿。',
    '我当时请你发布文稿。',
    '我当时没叫你发布文稿。',
    '我当时没有你发送文稿。',
  ])
    assert.equal(review(original, local).text, original);
  assert.equal(
    review(raw, local, { parts: [part('我当时没'), part('让', 0.79), part('你发布文稿。')] }).text,
    raw,
  );
});

test('long connected homophones require independent matching anchors, not just a similar sound', () => {
  const raw = '这批最中央盆你们没有数据。';
  const local = '这批最终样本里面没有数据。';
  assert.equal(review(raw, local, { text: '这批最中央盆，你们没有数据。' }).text, local);
  assert.equal(review(raw, local, { text: '这批产品没有数据。' }).text, '这批产品没有数据。');
  assert.equal(review(raw, local, { parts: [part(local, 0.78)] }).text, raw);
  assert.equal(review(raw, '这批最终样本里面已经发布。').text, raw);
});

test('short substitutions require matching cloud uncertainty, and a dropped syllable requires two weak tokens', () => {
  const local = '这些是要清理的问题。';
  const raw = '这些是要签名的问题。';
  assert.equal(review(raw, local).text, raw);
  assert.equal(review(raw, local, { weakRanges: [[0, 1]] }).text, raw);
  assert.equal(review(raw, local, { weakRanges: [[4, 5]] }).text, local);
  const lost = '这些是要签的问题。';
  assert.equal(review(lost, local, { weakRanges: [[4, 5]] }).text, lost);
  assert.equal(
    review(lost, local, {
      weakRanges: [
        [4, 5],
        [5, 8],
      ],
    }).text,
    local,
  );
  for (const s of [
    '这些是要删除的问题。',
    '这些是要七名的问题。',
    '这些是要AI的问题。',
    '这些是要签名的文件。',
  ])
    assert.equal(review(s, local, { weakRanges: [[4, 6]] }).text, s);
});

test('copy-only needs a very short loud cutoff, poor head and overall evidence, and no agreeing Hanzi pair', () => {
  const audio = Buffer.alloc(44 + 32000);
  for (let i = audio.length - 640; i < audio.length; i += 2) audio.writeInt16LE(4900, i);
  const raw = '这是对的。',
    local = '另一句话';
  const opts = { audio, parts: [part(local, 0.24)] };
  assert.deepEqual(review(raw, local, opts), { text: raw, uncertain: true });
  for (const patch of [
    { audio: quiet },
    { audio: Buffer.concat([Buffer.alloc(33000), audio]) },
    { parts: [part(local, 0.55)] },
    { parts: [part('是对的', 0.23)] },
    { raw: 'OK 可以' },
    { raw: '2012年' },
    { parts: [part('另一句', 0.12), part('话说得对吧', 0.98)] },
  ])
    assert.equal(review(raw, local, { ...opts, ...patch }).uncertain, false);
});

function fakeReview() {
  const controller = new AbortController(),
    calls = [];
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    exitCode: null,
    kill() {
      this.killed = true;
    },
  });
  const launch = (audio = quiet) =>
    startReview({
      executable: '/test/Helper',
      audio,
      signal: controller.signal,
      spawnImpl(...args) {
        calls.push(args);
        return child;
      },
    });
  const respond = (s, code = 0) => {
    child.stdout.write(s);
    child.exitCode = code;
    child.emit('close', code);
  };
  return { controller, child, calls, respond, launch };
}
test('worker starts after commit, receives only headerless PCM, and is consumed once', async () => {
  const { launch, child, calls, respond } = fakeReview();
  const r = launch();
  assert.equal(calls.length, 0);
  await tick();
  assert.deepEqual(calls[0].slice(0, 2), ['/test/Helper', ['--review-zh']]);
  assert.deepEqual(Object.keys(calls[0][2].env), ['HOME', 'LANG', 'TMPDIR']);
  assert.deepEqual(child.stdin.read(), quiet.subarray(44));
  const parts = [part('合成示例')];
  respond(JSON.stringify(parts));
  assert.deepEqual(r.take(), parts);
  assert.equal(r.take(), undefined);
});
test('short or oversized input, cancellation, late responses and helper failures never hold up dictation', async () => {
  for (const n of [9, 3201, 30 * 32000 + 2])
    assert.equal(fakeReview().launch(Buffer.alloc(44 + n)), undefined);
  for (const failure of ['early', 'abort', 'late', 'error', 'bad', 'oversize', 'exited']) {
    const { controller, launch, child, calls, respond } = fakeReview();
    const r = launch();
    if (failure === 'early') controller.abort();
    await tick();
    if (failure === 'early') assert.equal(calls.length, 0);
    if (failure === 'abort') controller.abort();
    if (failure === 'error') child.emit('error', Error('missing'));
    if (failure === 'late') assert.equal(r.take(), undefined);
    if (failure === 'oversize') child.stdout.write(' '.repeat(48001));
    if (failure !== 'early') respond(failure === 'bad' ? '[' : '[]', failure === 'exited' ? 1 : 0);
    assert.equal(r.take(), undefined);
    if (['abort', 'late', 'error', 'oversize'].includes(failure)) assert.ok(child.killed);
  }
});

test('reordering cannot erase an independently supported question or reverse a negative instruction', () => {
  const raw = '两边是一只猫怎么感觉有点偏差。我当时没有你发布文稿。';
  const local = '两边是一致吗？我怎么感觉有点偏差。我当时没让你发布文稿。';
  const altered = '两边有偏差。我当时没有看到你发布的文稿。';
  assert.equal(review(raw, local, { text: altered, organized: true }).text, local);
  assert.equal(review(raw, local, { text: altered, organized: false }).text, altered);
  assert.equal(
    review(raw, local, { text: altered, organized: true, parts: [part(local, 0.78)] }).text,
    altered,
  );
  const faithful = '两边一致吗？我怎么觉得有点差异？我当时没有让你发布文稿。';
  assert.equal(review(raw, local, { text: faithful, organized: true }).text, faithful);
});
