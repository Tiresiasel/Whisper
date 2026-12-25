import test from 'node:test';
import assert from 'node:assert/strict';
import { createFnGestures } from '../src/fn-gesture.mjs';

function keyboard() {
  const log = [],
    timeouts = new Set();
  let now = 0,
    live = false;
  const gestures = createFnGestures({
    busy: () => live,
    start: (press) => log.push('local ' + press.mode),
    select: (press) => log.push('switch ' + press.mode),
    accept: (press) => {
      live = true;
      log.push('stream ' + press.mode);
    },
    discard: () => log.push('discard'),
    finish: () => {
      live = false;
      log.push('finish');
    },
    guide: (show) => log.push(show ? 'show' : 'hide'),
    schedule(callback, ms) {
      const item = { at: now + ms, callback };
      timeouts.add(item);
      return () => timeouts.delete(item);
    },
  });
  return {
    log,
    gestures,
    send(edge, mode = 'dictate', at = now) {
      gestures.handle({ edge, mode, at });
    },
    advance(ms) {
      now += ms;
      for (const item of [...timeouts])
        if (item.at <= now) {
          timeouts.delete(item);
          item.callback();
        }
    },
  };
}
test('Fn opens a local buffer on key-down and commits once only when the chord is fully released', () => {
  const k = keyboard();
  k.send('begin');
  k.advance(75);
  assert.deepEqual(k.log, ['local dictate']);
  k.send('select', 'ask');
  k.advance(514);
  assert.deepEqual(k.log, ['local dictate', 'switch ask']);
  k.send('release', 'ask');
  k.advance(100);
  k.send('begin');
  k.send('select', 'ask');
  k.send('release', 'ask');
  assert.deepEqual(k.log, ['local dictate', 'switch ask', 'stream ask', 'finish']);
});
test('a hold from first Fn down shows guidance and no upload even if Shift or Space came later', () => {
  for (const mode of ['dictate', 'translate', 'ask']) {
    const k = keyboard();
    k.send('begin');
    k.advance(350);
    if (mode !== 'dictate') k.send('select', mode);
    k.advance(249);
    assert.ok(!k.log.includes('show'));
    k.advance(1);
    assert.deepEqual(k.log.slice(-2), ['discard', 'show']);
    k.send('release', mode);
    k.advance(500);
    assert.equal(k.log.at(-1), 'hide');
    assert.ok(!k.log.some((x) => x.startsWith('stream')));
  }
});
test('aborted and invalid combinations never become recordings or stop the next session', () => {
  const k = keyboard();
  k.send('begin');
  k.send('discard');
  k.send('release');
  k.advance(900);
  k.send('begin', 'translate');
  k.send('reset');
  k.advance(1000);
  k.send('begin');
  k.advance(45);
  k.send('release');
  k.advance(65);
  k.send('begin');
  k.send('release');
  k.advance(300);
  k.send('begin');
  k.send('release');
  assert.deepEqual(k.log, [
    'local dictate',
    'discard',
    'local translate',
    'discard',
    'local dictate',
    'stream dictate',
    'finish',
  ]);
});
test('event timestamps reject a long press even if a blocked event loop missed the timer', () => {
  const k = keyboard();
  k.send('begin', 'dictate', 852);
  k.send('release', 'dictate', 1452);
  assert.deepEqual(k.log, ['local dictate', 'discard']);
});
