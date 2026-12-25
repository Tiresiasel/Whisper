import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewEdits } from '../scripts/review-edits.mjs';
import { wordID } from '../src/vocabulary.mjs';

const app = { bundleId: 'org.example.editor', name: 'Editor' };
const now = Date.UTC(2025, 1, 2),
  start = now - 86400000,
  end = now + 3600000;
const date = (dt = 0) => new Date(now + dt).toISOString();
const edit = (after, source = 'target', before = '请检查 rsiena 模型。') => ({
  before,
  after,
  source,
  observedAt: date(2000),
});
const row = (id, localEdits = [], extra = {}) => ({
  id,
  createdAt: date(),
  mode: 'dictate',
  ...app,
  editCapture: 'readable',
  localEdits,
  ...extra,
});
const review = (history, rows = [], options = {}) =>
  reviewEdits(
    {
      history,
      settings: { learnFrequentWords: true, learnVisibleWords: true, visibleWordApps: [app], ...options },
    },
    rows,
    start,
    end,
  );

test('weekly coverage excludes retries, failures and unselected apps without inferring acceptance', () => {
  const summary = review([
    row(1),
    row(2, [], { editCapture: 'unverified' }),
    row(3, [], { editCapture: 'denied', bundleId: 'org.example.other' }),
    row(4, [], { retryOf: 1 }),
    row(5, [], { error: 'failed' }),
    row(6, [], { mode: 'translate' }),
    row(7, [], { createdAt: date(3600000) }),
  ]);
  assert.equal(summary.dictations, 3);
  assert.equal(summary.outOfScope, 1);
  assert.equal(summary.failed, 1);
  assert.equal(summary.retries, 1);
  assert.deepEqual(summary.capture, { readable: 1, unverified: 1 });
  assert.equal(summary.readableWithoutObservedEdit, 1);
  assert.equal(summary.editedRecordings, 0);
});

test('weekly review uses final snapshots, keeps reversals, counts manual changes separately and returns no text', () => {
  const revised = { ...edit('请检查 RSiena 模型。'), screenOverlap: { added: 1, kept: 2, removed: 0 } };
  const back = edit('请检查 rsiena 模型。');
  const rows = [
    row(1, [edit('请检查 R 模型。'), revised, edit('请检查 rsiena 模型！', 'history')], {
      contextOutcome: 'unused',
    }),
    row(2, [revised, back]),
    row(3, [edit('请检查rsiena模型。')]),
    row(4, [edit('请检查 rsiena 模型。另加一句。')]),
    row(5, [edit('验证码 445566')]),
    row(6, [{ ...revised, observedAt: date(3600000) }]),
  ];
  const report = review(rows);
  assert.equal(report.editedRecordings, 4);
  assert.equal(report.targetSnapshots, 6);
  assert.deepEqual(report.target, { letterCase: 1, reverted: 1, spacing: 1, continuation: 1 });
  assert.deepEqual(report.history, { punctuation: 1 });
  assert.equal(report.distinctChangedTargets, 3);
  assert.deepEqual(report.overlap, { measured: 1, added: 1, kept: 2, removed: 0 });
  assert.equal(report.spelling.consistentRepeatedPairs, 0);
  assert.doesNotMatch(JSON.stringify(report), /rsiena|请检查|445566|org.example|freq-/i);
});

test('only previously qualified same-app evidence and independent consistent changes count', () => {
  const corrected = edit('请检查 RSiena 模型。');
  const history = [row(1, [corrected]), row(2, [corrected])];
  const observation = {
    scope: app.bundleId,
    term: 'RSiena',
    id: wordID('RSiena'),
    times: [now - 1200000, now - 900000, now - 600000],
  };
  const report = review(history, [observation]);
  assert.equal(report.reading.qualifiedBeforeReplacement, 2);
  assert.equal(report.spelling.consistentRepeatedPairs, 1);
  assert.equal(report.spelling.recordingsWithRepeatedPairs, 2);
  assert.equal(review([...history, row(3, [edit('请检查 SIENA 模型。')])]).spelling.conflictingOriginals, 1);
  for (const other of [
    { scope: 'org.example.other' },
    { times: [now - 1200000, now - 600000, now + 1] },
    { times: [now - 3, now - 2, now - 1] },
    { term: undefined },
    { times: [start - 1, now - 900000, now - 500000] },
  ]) {
    assert.equal(review(history, [{ ...observation, ...other }]).reading.qualifiedBeforeReplacement, 0);
  }
  assert.equal(review(history, [observation], { learnVisibleWords: false }).reading.retainedAppTerms, 0);
  assert.equal(
    review(history, [observation], { visibleWordApps: [{ ...app, enabled: false }] }).editedRecordings,
    0,
  );
});

test('formatting directions are computed on the last target version only', () => {
  const report = review([
    row(1, [edit('甲\n乙', 'target', '甲乙'), edit('甲\n\n乙', 'target', '甲乙')]),
    row(2, [edit('甲乙', 'target', '甲\n乙')]),
    row(3, [edit('甲乙', 'target', '甲乙。')]),
    row(4, [edit('甲 乙', 'target', '甲乙')]),
    row(5, [edit('甲乙。', 'target', '甲乙')]),
    row(6, [edit('乙', 'target', '甲乙')]),
  ]);
  assert.equal(report.multipleTargetSnapshots, 1);
  assert.deepEqual(report.formatting, {
    moreLines: 1,
    fewerLines: 1,
    removedEndMark: 1,
    moreSpacing: 1,
    addedEndMark: 1,
  });
});

test('nightly replay requires two earlier observations, preserves later misses and stops after conflicts', () => {
  const at = (day) => new Date(2026, 5, day, 11).getTime();
  const make = (id, day, term = 'RSiena', observed = day) =>
    row(id, [{ ...edit(`请检查 ${term} 模型。`), observedAt: new Date(at(observed) + 1000).toISOString() }], {
      createdAt: new Date(at(day)).toISOString(),
    });
  const run = (history) =>
    reviewEdits({ history, settings: { visibleWordApps: [app] } }, [], at(1), at(8)).spelling;
  const first = [make(1, 1), make(2, 1), make(3, 1)];
  assert.equal(run(first).crossDayPairs, 0);
  assert.equal(run(first).laterDayAgreement, 0);
  const successful = [...first, make(4, 2)];
  assert.equal(run(successful).crossDayPairs, 1);
  assert.equal(run(successful).laterDayAgreement, 1);
  const conflict = [...successful, make(5, 3, 'SIENA'), make(6, 4)].reverse();
  assert.deepEqual(run(conflict), {
    candidates: 6,
    consistentRepeatedPairs: 0,
    conflictingOriginals: 1,
    recordingsWithRepeatedPairs: 0,
    crossDayPairs: 0,
    laterDayAgreement: 1,
    laterDayConflict: 1,
  });
  assert.equal(run([make(1, 1), make(2, 1, 'RSiena', 2), make(3, 2)]).laterDayAgreement, 0);
});

test('the CLI waits for the review period, reads without writes and never echoes a malformed file', async (t) => {
  const { spawnSync } = await import('node:child_process');
  const os = await import('node:os'),
    path = await import('node:path'),
    fs = await import('node:fs/promises');
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'whisper-review-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const dir = path.join(home, 'Library/Application Support/WhisperDesk');
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, 'state.json');
  const call = () =>
    spawnSync(process.execPath, ['scripts/review-edits.mjs'], { env: { HOME: home }, encoding: 'utf8' });
  const state = {
    settings: { readingReviewUntil: Date.now() + 86400000, visibleWordApps: [app] },
    history: [],
  };
  await fs.writeFile(file, JSON.stringify(state));
  const waiting = call();
  assert.equal(waiting.status, 0);
  assert.match(waiting.stdout, /No completed/);
  state.settings.readingReviewUntil = Date.now() - 1;
  await fs.writeFile(file, JSON.stringify(state));
  const ready = call();
  assert.equal(ready.status, 0);
  assert.equal(JSON.parse(ready.stdout).dictations, 0);
  assert.equal(await fs.readFile(file, 'utf8'), JSON.stringify(state));
  assert.deepEqual(await fs.readdir(dir), ['state.json']);
  await fs.writeFile(file, 'SYNTHETIC_NEVER_LOG');
  const failed = call();
  assert.equal(failed.status, 1);
  assert.doesNotMatch(failed.stderr + failed.stdout, /SYNTHETIC_NEVER_LOG/);
});
