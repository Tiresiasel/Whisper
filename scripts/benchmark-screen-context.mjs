// Short mixed-language dictation, a full batch of synthetic candidates,
// identical on/off formatting work. No user profile, network or microphone.
import assert from 'node:assert/strict';
import { Store } from '../src/core.mjs';
import { screenIndex } from '../src/screen-context.mjs';
import { warmPhonetics } from '../src/phonetics.mjs';
const store = new Store('/never-used');
const target = { bundleId: 'com.apple.notes' };
store.data.settings.screenContext = true;
const terms = [
  'GWESP',
  'SAOM',
  'RSiena',
  '陈晓明',
  '竞争网络',
  'CiteWeave',
  ...Array.from(
    { length: 42 },
    (_, i) => 'MockTerm' + String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)),
  ),
];
const input = '请陈小明教授检查 r sienna 的 s a o m 和 gwesp，再核对一下竞争网络。';
warmPhonetics();
const ready = screenIndex(terms);
assert.equal(
  store.personalize(input, target, 'dictate', ready),
  '请陈晓明教授检查 RSiena 的 SAOM 和 GWESP，再核对一下竞争网络。',
);
function sample(fn) {
  const start = performance.now();
  fn();
  return performance.now() - start;
}
const samples = { prepare: [], off: [], on: [] };
for (let i = -50; i < 500; i++) {
  const prep = sample(() => screenIndex(terms));
  const off = sample(() => store.personalize(input, target));
  const on = sample(() => store.personalize(input, target, 'dictate', ready));
  if (i >= 0) {
    samples.prepare.push(prep);
    samples.off.push(off);
    samples.on.push(on);
  }
}
for (const [label, times] of Object.entries(samples)) {
  times.sort((a, b) => a - b);
  console.log(label, 'median', times[250].toFixed(3), 'ms, p95', times[474].toFixed(3), 'ms');
}

const recipients = screenIndex([...terms.slice(0, 46), 'Lisa Green', 'David Scott']);
const person = '应该是丽莎的吧，还是发给丽莎的？';
const personalizeName = () =>
  store.personalize(person, target, 'dictate', recipients, {
    raw: '应该是丽莎的吧，还是发给丽莎的。',
    feedback: {},
  });
assert.equal(personalizeName(), '应该是 Lisa 的吧，还是发给 Lisa 的？');
const timings = Array.from({ length: 550 }, () => sample(personalizeName))
  .slice(50)
  .sort((a, b) => a - b);
console.log('person', 'median', timings[250].toFixed(3), 'ms, p95', timings[474].toFixed(3), 'ms');
