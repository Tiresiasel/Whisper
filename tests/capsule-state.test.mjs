import test from 'node:test';
import assert from 'node:assert/strict';
import { capsuleSurface, capsuleSize, showQuickResult, canChooseLanguage } from '../src/capsule-state.mjs';

test('Automatic paste is silent in all three modes. Preserve an unverified result on Home.', () => {
  for (const mode of ['dictate', 'translate', 'ask']) {
    for (const verified of [true, false]) {
      const s = { phase: 'done', mode, text: 'Result', pasted: true, verified };
      assert.equal(capsuleSurface(s), 'hidden');
      assert.equal(showQuickResult(s), !verified);
    }
  }
});

test('Copy is offered only when there is something to copy and no paste was sent', () => {
  assert.equal(capsuleSurface({ phase: 'done', pasted: false, text: '' }), 'hidden');
  const copy = { phase: 'done', pasted: false, text: 'text' };
  assert.equal(capsuleSurface(copy), 'copy');
  assert.equal(showQuickResult(copy), true);
  assert.deepEqual(capsuleSize(copy), [384, 169]);
  assert.deepEqual(capsuleSize({ ...copy, uncertain: true }), [384, 169]);
  assert.equal(capsuleSurface({ phase: 'cancelled' }), 'hidden');
  assert.equal(capsuleSurface({ phase: 'cancelled', canUndo: true }), 'undo');
});

test('Answers, recovery and errors stay visible without stale alerts', () => {
  for (const phase of ['done', 'error']) {
    const s = { phase, answer: phase === 'done', text: 'Useful content' };
    assert.equal(capsuleSurface(s), 'answer');
    assert.equal(showQuickResult(s), true);
    assert.deepEqual(capsuleSize(s), [396, 256]);
  }
  assert.equal(capsuleSurface({ phase: 'error' }), 'error');
  assert.deepEqual(capsuleSize({ phase: 'error' }), [384, 169]);
  assert.deepEqual(capsuleSize({ phase: 'shortcutGuide' }), [384, 169]);
});

test('Fn pre-roll stays invisible until the last key is released', () => {
  const s = { phase: 'starting', mode: 'translate', pendingGesture: true };
  assert.equal(capsuleSurface(s), 'hidden');
  assert.equal(canChooseLanguage(s), false);
  assert.equal(capsuleSurface({ ...s, pendingGesture: false }), 'progress');
  assert.equal(canChooseLanguage({ ...s, pendingGesture: false }), true);
});

test('The language selector retires on release without moving the baseline', () => {
  for (const phase of ['starting', 'recording', 'stopping', 'transcribing', 'refining']) {
    const s = { phase, mode: 'translate' };
    const live = phase === 'starting' || phase === 'recording';
    assert.equal(canChooseLanguage(s), live);
    assert.deepEqual(capsuleSize(s), [384, 169]);
  }
});
