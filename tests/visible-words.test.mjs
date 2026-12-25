import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Store, defaults, refinementRequest } from '../src/core.mjs';

const work = { bundleId: 'org.example.Reader', name: 'Reader' };
const chat = { bundleId: 'org.example.Chat', name: 'Chat' };
const other = { bundleId: 'org.example.Other', name: 'Other' };
const scope = (app = work) => app.bundleId.toLowerCase();
const start = Date.now() - 60 * 60 * 1000;
const event = (view, terms = ['ByteWeave', '周志华', 'HTML'], app = work) => ({
  bundleId: app.bundleId,
  view: String(view),
  terms,
});
const setup = async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'whisper-reading-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new Store(dir);
  await store.load();
  const file = path.join(dir, 'reading-words.json');
  const enable = async (apps = [work, chat]) => {
    Object.assign(store.data.settings, { learnVisibleWords: true, visibleWordApps: apps });
    await store.save();
    await store.reading.sync();
  };
  return { store, file, dir, enable };
};
const hints = (store, app = work) =>
  store
    .vocabulary()
    .forTarget(app)
    .map((w) => w.term);
const learn = async (store, terms, app = work, from = app === chat ? start + 1080000 : start) => {
  for (let i = 0; i < 3; i++) await store.reading.observe(event(i, terms, app), from + i * 360000);
};
test('visible vocabulary is opt-in, app specific and requires three spaced, distinct views', async (t) => {
  const { store, file, enable } = await setup(t);
  assert.equal(store.data.settings.learnVisibleWords, false);
  assert.deepEqual(store.data.settings.visibleWordApps, []);
  await learn(store);
  await assert.rejects(fs.access(file), { code: 'ENOENT' });
  await enable([]);
  await learn(store);
  await assert.rejects(fs.access(file), { code: 'ENOENT' });
  await enable();
  await learn(store, undefined, other);
  await assert.rejects(fs.access(file), { code: 'ENOENT' });
  await store.reading.observe(event(0), start);
  const pending = await fs.readFile(file, 'utf8');
  assert.doesNotMatch(pending, /ByteWeave|周志华|HTML/);
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  await store.reading.observe(event(0), start + 360000);
  await store.reading.observe(event(1), start + 370000);
  await store.reading.observe(event(2), start + 375000);
  assert.deepEqual(hints(store), []);
  await store.reading.observe(event(3), start + 720000);
  assert.deepEqual(new Set(hints(store)), new Set(['ByteWeave', 'HTML', '周志华']));
  assert.deepEqual(hints(store, chat), []);
  assert.deepEqual(hints(store, {}), []);
  const row = store.vocabulary().frequent.find((f) => f.term === 'ByteWeave');
  assert.equal(row.source, 'reading');
  assert.equal(row.count, 3);
  assert.deepEqual(row.apps, ['Reader']);
  assert.deepEqual(store.data.dictionary, []);
  const spoken = '请周智华使用 bite weave';
  const input = store.vocabulary().interpret(spoken, work);
  assert.deepEqual(
    input.soundAlikes.map((pair) => pair.term),
    ['周志华', 'ByteWeave'],
  );
  assert.deepEqual(store.vocabulary().interpret(spoken, chat).soundAlikes, []);
  const outgoing = refinementRequest({ ...input, settings: defaults, context: work, mode: 'dictate' });
  assert.equal(outgoing.input, spoken);
  assert.equal(store.personalize(spoken, work), '请周志华使用 ByteWeave');
  assert.equal(store.personalize(spoken, chat), spoken);
  assert.ok(!JSON.stringify(store.data).includes('ByteWeave'));
});

test('restart, forget, app removal, disable and clearing affect only local reading evidence', async (t) => {
  const { store, dir, file, enable } = await setup(t);
  await enable();
  await learn(store);
  await learn(store, ['Viewer'], chat);
  const again = new Store(dir);
  await again.load();
  assert.ok(hints(again).includes('周志华'));
  await again.forgetFrequent(again.vocabulary().frequent.find((x) => x.term === '周志华').id);
  assert.doesNotMatch(await fs.readFile(file, 'utf8'), /周志华/);
  await learn(again, ['周志华'], work, start + 2160000);
  assert.ok(!hints(again).includes('周志华'));
  again.data.settings.visibleWordApps = [chat];
  await again.save();
  await again.reading.sync();
  assert.doesNotMatch(await fs.readFile(file, 'utf8'), /ByteWeave|org\.example\.reader/);
  assert.deepEqual(hints(again, chat), ['Viewer']);
  again.data.settings.learnVisibleWords = false;
  await again.save();
  await again.reading.sync();
  await assert.rejects(fs.access(file), { code: 'ENOENT' });
  assert.deepEqual(hints(again, chat), []);
  await enable();
  await learn(store, ['Viewer'], chat);
  await store.reading.clear();
  assert.deepEqual(hints(store), []);
  await assert.rejects(fs.access(file), { code: 'ENOENT' });
});
test('purge times roll independently, and turning off history or frequent words immediately stops collection', async (t) => {
  for (const flag of [{ retentionDays: -1 }, { learnFrequentWords: false }, { learnVisibleWords: false }]) {
    const { store, file, enable } = await setup(t);
    await enable();
    await learn(store);
    Object.assign(store.data.settings, flag);
    await store.save();
    await store.reading.sync();
    await learn(store, ['Viewer'], chat);
    assert.deepEqual(hints(store), []);
    await assert.rejects(fs.access(file), { code: 'ENOENT' });
  }
  const { store, file, enable } = await setup(t);
  await enable();
  await learn(store);
  const day = 86400000;
  await store.reading.sync(start + 14 * day);
  assert.deepEqual(hints(store), []);
  assert.doesNotMatch(await fs.readFile(file, 'utf8'), /ByteWeave/);
  await store.reading.sync(start + 15 * day);
  await assert.rejects(fs.access(file), { code: 'ENOENT' });
});
test('reject bad app selectors and non-term payloads, cap words and local bytes independently of frequency', async (t) => {
  const { store, file, enable } = await setup(t);
  const blocked = await fs.readFile(new URL('./blocked-bundles.txt', import.meta.url), 'utf8');
  for (const bundleId of [...blocked.trim().split('\n'), 'org.example.id\n']) {
    const app = { bundleId, name: 'Reader' };
    await enable([app]);
    await learn(store, undefined, app);
    assert.deepEqual(hints(store, app), []);
    await assert.rejects(fs.access(file), { code: 'ENOENT' });
  }
  await enable();
  const unsafe = [
    'token',
    'VerifyMe@example.com',
    'Open AI Key',
    'OpenAIKey',
    'password',
    'sk-secret42',
    'ghp_secret',
    'https://example.org',
    '/private/path',
    'OTP',
    '暗号验证码',
    'ABC-123',
    'Bearer',
    'Settings',
    'SECRET',
    'javascript',
    'my full text',
    'Stop\nNow',
    'Aa'.repeat(15),
  ];
  await learn(store, unsafe);
  assert.deepEqual(hints(store), []);
  const synthetic = (i) => 'Kite' + String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26));
  for (let cycle = 0; cycle < 3; cycle++)
    for (let j = 0; j < 20; j++) {
      const terms = Array.from({ length: 24 }, (_, i) => synthetic(24 * j + i));
      await store.reading.observe(event(10 + cycle * 20 + j, terms), start + cycle * 360000 + 1000 * j);
    }
  const disk = await fs.readFile(file);
  assert.ok(disk.length < 192 * 1024);
  assert.ok(JSON.parse(disk).length <= 384);
  assert.equal(hints(store).length, 8);
  assert.equal(store.vocabulary().frequent.length, 384);
  assert.deepEqual(hints(store, chat), []);
});

test('only approved apps can report, and pending observations are invalidated by pause, removal or clearing', async (t) => {
  const { ReadingSession } = await import('../src/reading-session.mjs');
  const { store, enable, file } = await setup(t);
  const calls = [];
  const monitor = new ReadingSession(store, {
    request: async (name, payload) => {
      assert.equal(name, 'readingSources');
      calls.push(payload);
      return { enabled: !!payload.apps.length };
    },
  });
  t.after(() => monitor.stop());
  await monitor.configure();
  assert.equal(calls.length, 0, 'Disabled by default, including native observers');
  assert.throws(() => monitor.validate({ ...defaults, visibleWordApps: [work] }));
  monitor.picked(work);
  monitor.picked(chat);
  monitor.validate({ ...defaults, visibleWordApps: [work, chat] });
  await enable();
  await monitor.configure();
  const first = calls.at(-1).epoch;
  assert.deepEqual(calls.at(-1).apps, [work.bundleId, chat.bundleId]);
  await monitor.setPaused(true);
  assert.deepEqual(calls.at(-1).apps, []);
  await monitor.receive({ ...event('after'), epoch: first });
  await assert.rejects(fs.access(file), { code: 'ENOENT' });
  await monitor.setPaused(false);
  assert.notEqual(first, calls.at(-1).epoch);
  const active = calls.at(-1).epoch;
  await monitor.receive({ ...event('current'), epoch: active });
  await fs.access(file);
  await monitor.clear();
  await monitor.receive({ ...event('old'), epoch: active });
  await assert.rejects(fs.access(file), { code: 'ENOENT' });
  await enable([chat]);
  await monitor.configure();
  await monitor.receive({ ...event('other'), epoch: calls.at(-1).epoch });
  await assert.rejects(fs.access(file), { code: 'ENOENT' });
  assert.throws(() => monitor.validate({ ...defaults, visibleWordApps: [work, chat] }));
});

test('pause suppresses optional hints immediately, and stale reading terms no longer change output', async (t) => {
  const { ReadingSession } = await import('../src/reading-session.mjs');
  const { store, enable } = await setup(t);
  await enable();
  const monitor = new ReadingSession(store, { request: async () => ({ enabled: true }) });
  t.after(() => monitor.stop());
  await monitor.configure();
  await learn(store, ['SiteCraft'], work, start - 6 * 3600000);
  // Stale spellings remain visible but cannot change output.
  assert.deepEqual(hints(store), []);
  assert.equal(store.personalize('site craft', work), 'site craft');
  await learn(store, ['ByteWeave'], chat);
  assert.deepEqual(hints(store, chat), ['ByteWeave']);
  await monitor.setPaused(true);
  assert.deepEqual(hints(store, chat), []);
  assert.deepEqual(store.vocabulary().interpret('bite weave', chat).soundAlikes, []);
  await monitor.setPaused(false);
  assert.deepEqual(hints(store, chat), ['ByteWeave']);
});

test('reading in one app cannot reorder the saved glossary for another app', async (t) => {
  const { store, enable } = await setup(t);
  await enable();
  store.data.dictionary = Array.from({ length: 95 }, (_, i) => ({
    id: 'saved-' + i,
    term: i === 90 ? 'StoryGraph' : 'Manual' + i,
    aliases: [],
  }));
  const before = hints(store, chat);
  await learn(store, ['StoryGraph']);
  assert.ok(hints(store).includes('StoryGraph'));
  assert.deepEqual(hints(store, chat), before);
});
test('unreadable optional reading data does not prevent ordinary dictation from starting', async (t) => {
  const { store, dir, file, enable } = await setup(t);
  await enable();
  await fs.mkdir(file);
  const again = new Store(dir);
  await again.load();
  assert.equal(again.data.settings.learnVisibleWords, false);
  assert.equal(again.data.settings.liveAudio, store.data.settings.liveAudio);
  assert.deepEqual(hints(again), []);
  assert.ok((await fs.stat(file)).isDirectory());
});

test('reading terms need spoken evidence in Ask, and helper exit does not cancel expiry', async (t) => {
  const { ReadingSession } = await import('../src/reading-session.mjs');
  const { store, enable, file } = await setup(t);
  await enable();
  await learn(store, ['ByteWeave'], work, start);
  const monitor = new ReadingSession(store, { request: async () => ({ enabled: true }) });
  t.after(() => monitor.stop());
  await monitor.configure();
  assert.deepEqual(
    store.vocabulary().interpret('检查', { ...work, selection: 'ByteWeave' }, 'ask').dictionary,
    [],
  );
  assert.deepEqual(
    store
      .vocabulary()
      .interpret('检查 ByteWeave', work, 'ask')
      .dictionary.map((r) => r.term),
    ['ByteWeave'],
  );
  monitor.disconnected();
  assert.equal(monitor.status, 'unavailable');
  assert.deepEqual(store.vocabulary().interpret('检查 ByteWeave', work, 'ask').dictionary, []);
  assert.equal(monitor.timer.hasRef(), false);
  assert.ok(monitor.timer._idleTimeout > 0);
  await fs.access(file);
});

test('a failed or pending accessibility check keeps old reading evidence out of local output, while retaining expiry', async (t) => {
  const { ReadingSession } = await import('../src/reading-session.mjs');
  const { store, enable } = await setup(t);
  await enable();
  await learn(store, ['ByteWeave']);
  let release;
  const monitor = new ReadingSession(store, {
    request: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  });
  t.after(() => monitor.stop());
  const pending = monitor.configure();
  assert.deepEqual(hints(store), []);
  release({ enabled: false });
  await pending;
  assert.deepEqual(hints(store), []);
  assert.ok(monitor.timer);
  monitor.native = {
    request: async () => {
      throw Error('offline');
    },
  };
  await assert.rejects(monitor.configure());
  assert.deepEqual(hints(store), []);
  assert.ok(monitor.timer);
  monitor.native = { request: async () => ({ enabled: true }) };
  await monitor.configure();
  assert.deepEqual(hints(store), ['ByteWeave']);
});

test('a cached local spelling stops at the two-hour reading boundary even without a store mutation', async (t) => {
  const { store, enable } = await setup(t);
  await enable();
  const now = Date.now();
  const time = t.mock.method(Date, 'now', () => now);
  await learn(store, ['ByteWeave'], work, now - 7200000 - 720000 + 1000);
  const warmed = store.vocabulary();
  assert.equal(store.personalize('byte weave', work), 'ByteWeave');
  time.mock.mockImplementation(() => now + 5000);
  assert.deepEqual(hints(store), []);
  assert.deepEqual(warmed.interpret('byte weave', work).dictionary, []);
  assert.equal(store.personalize('byte weave', work), 'byte weave');
  assert.equal(store.personalize('bite weave', work), 'bite weave');
});

test('per-application permissions independently gate screen and reading, survive restart, and keep paused counts', async (t) => {
  const { mayRead, activeSources, validSources } = await import('../src/visible-words.mjs');
  const { ReadingSession } = await import('../src/reading-session.mjs');
  const { store, enable, dir, file } = await setup(t);
  assert.equal(mayRead(defaults, { reader: work.bundleId }), false);
  assert.equal(validSources([{ ...work, enabled: 0 }]), false);
  await enable();
  await learn(store, ['ByteWeave']);
  const monitor = new ReadingSession(store, { request: async () => ({ enabled: true }) });
  t.after(() => monitor.stop());
  await monitor.configure();
  const oldEpoch = monitor.epoch;
  const settings = store.data.settings;
  settings.visibleWordApps = [{ ...work, enabled: false }, chat];
  monitor.validate(settings);
  await store.save();
  await monitor.configure();
  assert.deepEqual(monitor.access().readers, [chat.bundleId]);
  assert.deepEqual(activeSources(settings), [chat]);
  assert.equal(mayRead(settings, { reader: chat.bundleId.toLowerCase() }), true);
  assert.equal(mayRead(settings, { reader: work.bundleId }), false);
  assert.equal(mayRead(settings, {}), false);
  const snapshot = await fs.readFile(file, 'utf8');
  for (const epoch of [oldEpoch, monitor.epoch])
    await monitor.receive({ ...event('late-' + epoch, ['LaterWord']), epoch });
  assert.equal(await fs.readFile(file, 'utf8'), snapshot);
  assert.deepEqual(hints(store), []);
  const reopened = new Store(dir);
  await reopened.load();
  assert.equal(reopened.data.settings.visibleWordApps[0].enabled, false);
  assert.deepEqual(hints(reopened), []);
  assert.equal(reopened.reading.rows.size, 1);
  reopened.data.settings.visibleWordApps = [work, chat];
  await reopened.save();
  assert.deepEqual(hints(reopened), ['ByteWeave']);
  reopened.data.settings.learnVisibleWords = false;
  assert.equal(mayRead(reopened.data.settings, { reader: work.bundleId }), true);
  assert.deepEqual(activeSources(reopened.data.settings), []);
});
test('the observation window records reading evidence without activating it and rejects later samples', async (t) => {
  const { store, enable, file } = await setup(t);
  await enable();
  store.data.settings.readingReviewUntil = start + 1200000;
  await learn(store, ['ByteWeave']);
  const data = await fs.readFile(file, 'utf8');
  assert.match(data, /ByteWeave/);
  assert.deepEqual(store.reading.qualified(start + 800000), []);
  assert.equal(store.personalize('bite weave', work), 'bite weave');
  await store.reading.observe(event(4, ['ByteWeave']), start + 1200000);
  assert.equal(await fs.readFile(file, 'utf8'), data);
});
