// Synthetic inputs only. Run with node scripts/benchmark-vocabulary.mjs.
import { performance } from 'node:perf_hooks';
import assert from 'node:assert/strict';
import { Store, normalizeEntries } from '../src/core.mjs';
const context = { bundleId: 'local.synthetic.reader' };
const sentence = '请周智华核对 bite weave 和 net dynamic，明天不要发布。';
const timed = (task, n = 1) => {
  const samples = [];
  for (let i = 0; i < n; i++) {
    const start = performance.now();
    task();
    samples.push(performance.now() - start);
  }
  return Number(samples.sort((a, b) => a - b)[Math.floor(n / 2)].toFixed(3));
};
for (const [size, han] of [
  [214, false],
  [50000, false],
  [50000, true],
]) {
  const store = new Store('/unused');
  const word = (i) =>
    han ? '术语' + String.fromCharCode(0x4e00 + Math.floor(i / 256), 0x5c00 + (i % 256)) : 'ExampleTerm' + i;
  store.data.dictionary = normalizeEntries([
    ...Array.from({ length: size - 3 }, (_, i) => word(i)),
    '周志华',
    'ByteWeave',
    { term: 'Network Dynamics', aliases: ['net dynamic'] },
  ]);
  store.data.history = Array.from({ length: 200 }, (_, i) => ({
    id: 'r' + i,
    ...context,
    mode: 'dictate',
    transcript:
      '今天在 ByteWeave 里检查 供应链 HTML 竞争动态 和 city 这个数据，先不要改 Excel 表格，谢谢。 OpenAI Prism. '.repeat(
        10,
      ) +
      'ExampleTerm' +
      (i + 10),
  }));
  let v;
  const buildMs = timed(() => (v = store.vocabulary()));
  const rank = () => v.forTarget(context);
  const firstMs = timed(rank);
  const warmMs = timed(rank, 40);
  const query = () => v.interpret(sentence, context);
  const postMs = timed(query, 40);
  const localOutputMs = timed(() => store.personalize(sentence, context), 40);
  const hit = query();
  assert.match(hit.text, /Network Dynamics/);
  assert.ok(hit.soundAlikes.some((x) => x.term === '周志华'));
  assert.ok(hit.soundAlikes.some((x) => x.term === 'ByteWeave'));
  const list = rank();
  assert.ok(list.length <= 48);
  store.data.history = [{ ...store.data.history[0], id: 'latest' }, ...store.data.history];
  store.wordIndex = null;
  const refreshMs = timed(() => store.vocabulary().forTarget(context));
  console.log(
    JSON.stringify({
      size,
      han,
      buildMs,
      firstMs,
      warmMs,
      postMs,
      localOutputMs,
      refreshMs,
      localCandidates: list.length,
    }),
  );
}
