import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
import { Store } from '../src/core.mjs';
import { wordID } from '../src/vocabulary.mjs';
import { screenOverlap, watchEdits, publicHistory } from '../src/edit-observation.mjs';

const before = '试试 SAOM 和 g w e s p。';
const after = '试试 SAOM 和 GWESP。';
const screenTerms = ['SAOM', 'GWESP', 'NeverPersistCandidate'];

function setup(t) {
  const store = new Store('/not-used');
  const item = { id: 'sample', mode: 'dictate', text: before, transcript: before };
  store.data.history.push(item);
  Object.assign(store.data.settings, { screenContext: true, recordEdits: true });
  const writes = [];
  store.save = async () => {
    writes.push(JSON.stringify(store.data));
  };
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const tick = async (ms = 750) => {
    t.mock.timers.tick(ms);
    await flush();
  };
  const watch = (read) =>
    watchEdits({
      store,
      item,
      screenTerms,
      read,
      active: () => true,
      onWord: () => assert.fail('unexpected add'),
    });
  return { store, item, writes, tick, watch };
}

test('screen comparison respects protected spans, word boundaries, deduplication and forgotten terms', () => {
  assert.deepEqual(screenOverlap(before, after, [...screenTerms, 'GWESP']), {
    kept: 1,
    added: 1,
    removed: 0,
  });
  assert.deepEqual(screenOverlap(after, before, screenTerms), { kept: 1, added: 0, removed: 1 });
  assert.deepEqual(screenOverlap('SAOM', 'SAOM2 and `SAOM` and https://GWESP.net', screenTerms), {
    kept: 0,
    added: 0,
    removed: 1,
  });
  assert.deepEqual(screenOverlap(before, after, screenTerms, [wordID('GWESP')]), {
    kept: 1,
    added: 0,
    removed: 0,
  });
  assert.equal(screenOverlap(before, after, []), undefined);
});

test('stable target snapshots count screen matches, do not teach or export, and retain reversals', async (t) => {
  const { store, item, writes, tick, watch } = setup(t);
  let text = before;
  const stop = watch(async () => ({ text }));
  await tick(350);
  assert.equal(item.editCapture, 'readable');
  text = 'unfinished';
  await tick();
  text = after;
  await tick();
  assert.equal(item.localEdits, undefined);
  await tick();
  await tick();
  assert.deepEqual(
    item.localEdits.map((e) => e.screenOverlap),
    [{ kept: 1, added: 1, removed: 0 }],
  );
  text = before;
  await tick();
  await tick();
  stop();
  assert.equal(item.localEdits.at(-1).after, before);
  assert.equal(writes.length, 3);
  assert.doesNotMatch(writes.join(''), /NeverPersistCandidate|unfinished/);
  assert.deepEqual(store.data.examples, []);
  assert.deepEqual(store.data.dictionary, []);
  assert.deepEqual(publicHistory(item), { id: 'sample', mode: 'dictate', text: before, transcript: before });
});

test('a protected edit or unavailable control ends sampling without saving a private passage', async (t) => {
  const { item, writes, tick, watch } = setup(t);
  let reads = 0;
  watch(async () => {
    reads++;
    return { text: '验证码 888888' };
  });
  await tick(350);
  await tick();
  assert.equal(reads, 1);
  assert.equal(item.editCapture, 'unavailable');
  assert.doesNotMatch(writes.join(''), /888888/);
});

test('unavailable after a readable sample is not treated as a confirmed edit', async (t) => {
  const { item, tick, watch } = setup(t);
  let reads = 0;
  watch(async () => (++reads === 1 ? { text: after } : {}));
  await tick(350);
  await tick();
  await tick();
  assert.equal(reads, 2);
  assert.equal(item.editCapture, 'readable');
  assert.equal(item.localEdits, undefined);
});

test('revocation, cancellation, deletion and timeout discard pending responses', async (t) => {
  const { store, item, tick, watch } = setup(t);
  for (const action of ['off', 'cancel', 'delete', 'expire']) {
    store.data.settings.recordEdits = true;
    store.data.history = [item];
    const pending = Promise.withResolvers();
    let reads = 0;
    const stop = watch(async () => (++reads === 1 ? { text: after } : pending.promise));
    await tick(350);
    await tick();
    if (action === 'off') store.data.settings.recordEdits = false;
    if (action === 'cancel') stop();
    if (action === 'delete') store.data.history = [];
    if (action === 'expire') await tick(120000);
    pending.resolve({ text: after });
    await flush();
    assert.equal(item.localEdits, undefined);
    stop();
  }
});

test('when screen context is disabled no screen stats are persisted, and manual saves have no ambient signal', async (t) => {
  const { store, item } = setup(t);
  store.data.settings.screenContext = false;
  await store.correct(item.id, after, { fromTarget: true, screenTerms });
  store.data.settings.screenContext = true;
  await store.correct(item.id, after, { screenTerms });
  assert.equal(item.localEdits.length, 2);
  assert.ok(item.localEdits.every((e) => !e.screenOverlap));
});
