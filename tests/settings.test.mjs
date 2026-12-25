import test from 'node:test';
import assert from 'node:assert/strict';
import { shortcutFromEvent, lightweightModel } from '../src/settings.mjs';
import { defaults, refinementRequest } from '../src/core.mjs';
test('shortcut capture uses physical keys for Option layouts and supports Mac modifiers', () => {
  assert.equal(shortcutFromEvent({ code: 'KeyJ', key: '∆', altKey: true, metaKey: true }), 'Alt+Command+J');
  assert.equal(
    shortcutFromEvent({ code: 'Space', key: ' ', ctrlKey: true, altKey: true }),
    'Control+Alt+Space',
  );
  assert.equal(shortcutFromEvent({ code: 'ShiftLeft', key: 'Shift', shiftKey: true }), '');
  assert.equal(shortcutFromEvent({ code: 'KeyA', key: 'A', shiftKey: true }), '');
  assert.equal(shortcutFromEvent({ code: 'Escape', key: 'Escape' }), null);
  assert.equal(shortcutFromEvent({ code: 'F8', key: 'F8' }), 'F8');
});
test('lightweight default selects an account model and never fabricates a slug', () => {
  assert.equal(lightweightModel([{ slug: 'gpt-6-astra' }, { slug: 'gpt-6-luna' }]), 'gpt-6-luna');
  assert.equal(lightweightModel([{ slug: 'account-only' }]), 'account-only');
  assert.equal(lightweightModel([]), '');
});
test('bilingual translation requests ordered complete versions without changing dictation', () => {
  const args = {
    mode: 'translate',
    text: '你好',
    context: {},
    settings: { ...defaults, targetLanguage: 'English', translationOutput: 'bilingual' },
    dictionary: [],
    examples: [],
  };
  const bilingual = refinementRequest(args).instructions;
  assert.match(bilingual, /English and Chinese \(Simplified\)/);
  assert.match(bilingual, /two complete versions in that order/);
  assert.doesNotMatch(refinementRequest({ ...args, mode: 'dictate' }).instructions, /two complete versions/);
  assert.doesNotMatch(
    refinementRequest({ ...args, settings: defaults }).instructions,
    /two complete versions/,
  );
});
