import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { response, profilesAt, filterLevels, measure } from '../renderer/tide/waveform.mjs';
import { geometry, recognitionDots } from '../renderer/tide/draw.mjs';
import { createTimeline } from '../renderer/tide/motion.mjs';
import { recorderRegions } from '../src/recorder-regions.mjs';

const mic = { level: 0.85, trail: 0.6, trail2: 0.3 };
const silent = { level: 0, trail: 0, trail2: 0 };
const heights = (s, m, xs) =>
  profilesAt(response(s, m), s.mode).map((f) => xs.map((x) => Number(f(x).toFixed(6))));

test('Selected cosine profiles retain the two lab contours at opening, attack and decay', () => {
  const xs = [-0.65, -0.32, 0, 0.2, 0.52];
  assert.deepEqual(heights({ phase: 'live', mode: 'ask', age: 240 }, silent, xs), [
    [1.11333, 10.96259, 11.53227, 6.791107, 4.095963],
    [0.77115, 4.728408, 5.478794, 1.897264, 4.719965],
  ]);
  assert.deepEqual(
    heights({ phase: 'live', mode: 'translate', age: 2165 }, { level: 0.8, trail: 0.35, trail2: 0.12 }, xs),
    [
      [3.955589, 8.818415, 12.383415, 6.216291, 3.204709],
      [1.246213, 3.536904, 4.080886, 7.75777, 5.371432],
    ],
  );
  assert.deepEqual(
    heights({ phase: 'live', mode: 'dictate', age: 4000 }, { level: 0.24, trail: 0.7, trail2: 0.95 }, xs),
    [
      [6.835599, 7.05588, 6.923258, 4.443069, 2.941799],
      [3.21895, 4.230014, 3.48851, 4.397686, 3.310546],
    ],
  );
});
test('RMS follows real audio with faster attack than decay and two delayed responses', () => {
  const meter = { ...silent };
  assert.equal(measure(new Float32Array(1024)), 0);
  assert.equal(measure([1, -1]), 1);
  assert.ok(measure([0.02, -0.02]) > measure([0.004, -0.004]));
  filterLevels(meter, 1, 40);
  const peak = meter.level;
  assert.ok(peak > 0.6 && peak > meter.trail && meter.trail > meter.trail2 && meter.trail2 > 0);
  filterLevels(meter, 0, 40);
  assert.ok(meter.level < peak && meter.level > peak * 0.75);
  for (let i = 0; i < 250; i++) filterLevels(meter, 0, 16);
  assert.ok(meter.trail2 < 1e-6);
});
test('Confirmed Fn starts once, keeps the last waveform, then merges before drawing inward', () => {
  const clock = createTimeline();
  clock.set({ phase: 'starting', mode: 'dictate', pendingGesture: true }, 10);
  clock.set({ phase: 'starting', mode: 'ask', pendingGesture: true }, 80);
  assert.equal(clock.frame(90).phase, 'hidden');
  clock.set({ phase: 'starting', mode: 'ask' }, 120);
  clock.set({ phase: 'recording', mode: 'ask' }, 480);
  assert.equal(clock.frame(500).age, 380);
  const last = clock.frame(1600);
  clock.set({ phase: 'stopping', mode: 'ask' }, 1600);
  const release = clock.frame(1600);
  assert.deepEqual(heights(last, mic, [-0.3, 0, 0.3]), heights(release, mic, [-0.3, 0, 0.3]));
  clock.set({ phase: 'transcribing', mode: 'ask' }, 1615);
  assert.equal(clock.frame(1760).age, 1480);
  const full = geometry(last, mic).span;
  for (const time of [1900, 1950, 2010]) {
    assert.equal(geometry(clock.frame(time), mic).span, full);
    assert.deepEqual(heights(clock.frame(time), mic, [-0.4, 0, 0.4]), [
      [0, 0, 0],
      [0, 0, 0],
    ]);
  }
  let previous = full;
  for (let t = 2011; t < 2500; t += 11) {
    const s = clock.frame(t),
      span = geometry(s, mic).span;
    assert.ok(span < previous && span > 0.43);
    assert.deepEqual(recognitionDots(s, mic), []);
    previous = span;
  }
  const recognized = clock.frame(2650);
  assert.equal(geometry(recognized, mic).span, 0.43);
  assert.deepEqual(
    recognitionDots(recognized, mic).map((p) => p.dx),
    [-9, 0, 9],
  );
  clock.set({ phase: 'refining', mode: 'ask' }, 2690);
  assert.deepEqual(recognitionDots(clock.frame(2750), mic), []);
  assert.equal(geometry(clock.frame(2750), mic).span, 0.43);
});
test('Fast responses, interruption and retry never resurrect an earlier animation', () => {
  const c = createTimeline();
  c.set({ phase: 'recording' }, 0);
  c.set({ phase: 'transcribing' }, 120);
  c.set({ phase: 'refining' }, 184);
  assert.equal(c.frame(400).phase, 'stop');
  assert.equal(c.frame(1020).phase, 'refine');
  c.set({ phase: 'refining', finalizing: true }, 1100);
  assert.equal(c.frame(1100).phase, 'commit');
  assert.equal(geometry(c.frame(1510), mic).span, 0);
  c.set({ phase: 'recording' }, 1600);
  c.set({ phase: 'stopping' }, 1700);
  c.set({ phase: 'done', pasted: true, text: 'Result' }, 1750);
  assert.equal(c.frame(3100).phase, 'hidden');
  c.set({ phase: 'recording' }, 3200);
  c.set({ phase: 'transcribing' }, 3300);
  c.set({ phase: 'cancelled', canUndo: false }, 3500);
  c.set({ phase: 'cancelled', canUndo: true }, 3700);
  assert.equal(c.frame(3900).undoTime, 400);
  c.set({ phase: 'stopping' }, 4100);
  assert.equal(c.frame(4110).phase, 'transcribe');
  c.set({ phase: 'error', text: 'original' }, 4140);
  assert.equal(c.frame(4150).phase, 'answer');
  c.set({ phase: 'recording', mode: 'translate' }, 4170);
  assert.equal(c.frame(4300).phase, 'live');
  assert.equal(c.frame(4300).age, 130);
});
test('Reduced motion skips the pull and holds steady lights', () => {
  const c = createTimeline();
  c.set({ phase: 'recording' }, 0);
  c.set({ phase: 'transcribing' }, 300);
  const still = { ...silent, reduced: true };
  assert.equal(c.frame(310, true).phase, 'transcribe');
  assert.deepEqual(recognitionDots(c.frame(310, true), still), recognitionDots(c.frame(2210, true), still));
  assert.ok(Math.abs(geometry(c.frame(310, true), still).span - 0.43) < 1e-12);
});
test('Only controls intercept desktop clicks, including on negative screen coordinates', () => {
  const window = new EventEmitter();
  let visible = false,
    ignore = null,
    x = -815,
    y = 758;
  Object.assign(window, {
    getPosition: () => [-1000, 700],
    isDestroyed: () => false,
    isVisible: () => visible,
    setIgnoreMouseEvents: (value) => {
      ignore = value;
    },
  });
  const layout = recorderRegions(window, { getCursorScreenPoint: () => ({ x, y }) });
  const regions = [
    [123, 70, 33, 33],
    [228, 70, 33, 33],
  ];
  try {
    layout({ regions });
    visible = true;
    window.emit('show');
    assert.equal(ignore, true);
    x = -870;
    y = 790;
    layout({ regions });
    assert.equal(ignore, false);
    x = -810;
    y = 854;
    layout({ regions, dragging: true });
    assert.equal(ignore, false);
    layout({ regions, dragging: false });
    assert.equal(ignore, true);
    x = -766;
    y = 790;
    layout({ regions });
    assert.equal(ignore, false);
    layout({ regions: [] });
    assert.equal(ignore, true);
    layout({ regions: [[NaN, 0, 1, 2]] });
    assert.equal(ignore, true);
    layout({ regions });
    visible = false;
    window.emit('hide');
    assert.equal(ignore, true);
  } finally {
    window.emit('closed');
  }
});
