// Explicit macOS integration check. Requires the test process to already have
// Accessibility access. Run npm run build:native before starting this test.
import { spawn, execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { Native } from '../src/native.mjs';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'whisper-ax-'));
const bundle = path.join(root, 'Reading.app');
const mac = path.join(bundle, 'Contents', 'MacOS'),
  demo = path.join(mac, 'ReadingWindow');
const events = [],
  id = 'local.whisper.SyntheticFixture';
let fixture, native, done;
try {
  await fs.mkdir(mac, { recursive: true });
  await fs.writeFile(
    path.join(mac, '..', 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleName</key><string>Synthetic Reader</string><key>CFBundleExecutable</key><string>ReadingWindow</string><key>CFBundleIdentifier</key><string>${id}</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>`,
  );
  execFileSync(
    'swiftc',
    [
      'native/VisibleWords.swift',
      'native/ContextTerms.swift',
      'native/WebDestination.swift',
      'tests/ReadingWindow.swift',
      '-module-cache-path',
      path.join(root, 'cache'),
      '-o',
      demo,
    ],
    { stdio: 'inherit' },
  );
  execFileSync('codesign', ['--force', '--sign', '-', bundle]);
  native = new Native(process.argv[2] || 'build/WhisperDeskHelper', (event) => {
    if (event.event === 'visibleWords') events.push(event);
  });
  const access = await native.request('accessibilityStatus');
  assert.ok(access.trusted, 'Test helper has no Accessibility access');
  const configure = (apps, epoch) => native.request('readingSources', { apps, epoch });
  assert.equal((await configure([], '0')).enabled, false);
  await native.request('watchWritingTarget');
  fixture = spawn(demo, [], { stdio: ['pipe', 'ignore', 'ignore'] });
  done = once(fixture, 'exit');
  const check = (scenario) => execFileSync(demo, [String(fixture.pid), scenario], { stdio: 'inherit' });
  await delay(1250);
  assert.equal(events.length, 0);
  const target = await native.request('writingTarget');
  assert.ok(target.bundleId === id, 'Writing editor must follow the synthetic foreground app');
  assert.ok(target.name);
  assert.deepEqual(Object.keys(target).sort(), ['bundleId', 'name']);
  console.log('PASS last active application identity without window contents');
  check('read');
  assert.equal((await configure([id], 'A')).enabled, true);
  await delay(300);
  assert.equal((await configure([], 'B')).enabled, false);
  await delay(1500);
  assert.equal(events.length, 0);
  const focusedFixture = async () => (await native.request('context', { capture: false })).pid === fixture.pid;
  assert.ok(await focusedFixture(), 'Fixture lost focus before enabling its reader');
  assert.equal((await configure([id], 'C')).enabled, true);
  for (let i = 0; i < 60 && !events.length; i++) await delay(60);
  assert.ok(await focusedFixture(), 'Fixture lost focus before the 1.3s sample');
  assert.equal(events.length, 1, 'Expected a sample from the foreground fixture alone');
  assert.equal(events[0].epoch, 'C');
  assert.equal(events[0].bundleId, id);
  assert.deepEqual(
    new Set(events[0].terms),
    new Set(['Alice Chen', 'ByteWeave', 'HTML', '周志华', '供应链']),
  );
  assert.deepEqual(Object.keys(events[0]).sort(), ['bundleId', 'epoch', 'event', 'terms', 'view']);
  assert.equal((await configure([], 'D')).enabled, false);
  const scenario = async (name) => {
    fixture.stdin.write(name + '\n');
    await delay(240);
  };
  const snapshot = async (captureTerms = true) => {
    const context = await native.request('context', { readers: [id], capture: true, captureTerms });
    assert.equal(context.pid, fixture.pid, 'Synthetic window lost focus');
    assert.equal(context.bundleId, id);
    return { pid: context.pid, targetToken: context.targetToken };
  };
  const terms = async (target) => (await native.request('contextTerms', target)).terms;
  await scenario('editing');
  check('editing');
  assert.deepEqual(await terms(await snapshot(false)), []);
  const oldTarget = await snapshot();
  const current = await snapshot();
  assert.deepEqual(await terms(oldTarget), []);
  const start = performance.now();
  const candidates = await terms(current);
  console.log('One-shot AX read in ms', Math.round(performance.now() - start));
  assert.deepEqual(
    new Set(candidates),
    new Set(['RSiena', 'GWESP', 'price_window', 'Alice Chen', 'ByteWeave', 'HTML', '周志华', '供应链']),
  );
  assert.deepEqual(await terms(current), []);
  const baseline = [],
    snapshots = [],
    times = [],
    interleaved = [];
  for (let i = 0; i < 8; i++) {
    const without = performance.now();
    await snapshot(false);
    baseline.push(performance.now() - without);
    const before = performance.now();
    const target = await snapshot();
    const launched = performance.now();
    snapshots.push(launched - before);
    const response = terms(target);
    // A fresh test helper never mutes audio. This IPC roundtrip checks that
    // a second command isn't queued behind AX traversal or tokenization.
    await native.request('restoreMute');
    interleaved.push(performance.now() - launched);
    assert.deepEqual(new Set(await response), new Set(candidates));
    times.push(performance.now() - launched);
  }
  const ms = (samples) => samples.map((value) => value.toFixed(1)).join(', ');
  console.log(
    'Snapshot (off) ms',
    ms(baseline),
    '\nSnapshot (on) ms',
    ms(snapshots),
    '\nBackground AX ms',
    ms(times),
    '\nConcurrent IPC ms',
    ms(interleaved),
  );
  const beforeMove = await snapshot();
  await scenario('moved');
  assert.deepEqual(await terms(beforeMove), []);
  await scenario('protected');
  assert.deepEqual(await terms(await snapshot()), []);
  await scenario('sensitive');
  check('sensitive');
  assert.deepEqual(await terms(await snapshot()), []);
  assert.equal(events.length, 1);
  console.log('PASS: passive reading, one-shot cursor and static terms, stale targets and sensitive labels');
} finally {
  native?.close();
  if (fixture?.exitCode === null) {
    fixture.stdin.end();
    await done;
  }
  await fs.rm(root, { recursive: true, force: true });
}
