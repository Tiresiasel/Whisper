import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Store } from '../src/core.mjs';
import { correctedTerm } from '../src/corrections.mjs';

async function temporary(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'whisper-state-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return new Store(dir);
}
function item(id = 'sample') {
  return {
    id,
    mode: 'dictate',
    bundleId: 'app.test',
    text: 'Use git hub today.',
    transcript: 'Use git hub today.',
    createdAt: new Date().toISOString(),
  };
}
test('a key replacement or deletion rolls back the encrypted file and credential source when saving fails', async (t) => {
  const store = await temporary(t);
  await store.load();
  const file = store.keyFile('api');
  const legacy = path.join(store.dir, 'api-key.enc');
  await fs.writeFile(legacy, Buffer.from([209, 31]));
  const ciphertext = Buffer.from([128, 45, 203, 103]);
  const validSave = store.save;
  const failedSave = async () => {
    throw Error('storage unavailable');
  };
  store.save = failedSave;
  await assert.rejects(store.saveEncryptedKey(ciphertext), /storage unavailable/);
  await assert.rejects(fs.access(file));
  assert.equal(store.data.settings.credentialSource, 'auto');
  store.save = validSave;
  await assert.rejects(store.saveEncryptedKey('not encrypted'), /Invalid encrypted/);
  await store.saveEncryptedKey(ciphertext);
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  assert.equal(store.data.settings.credentialSource, 'api');
  store.data.settings.credentialSource = 'fnox';
  await store.save();
  store.save = failedSave;
  for (const operation of [Buffer.from([98, 176, 218]), null]) {
    await assert.rejects(store.saveEncryptedKey(operation), /storage unavailable/);
    assert.deepEqual(await fs.readFile(file), ciphertext);
    assert.equal(store.data.settings.credentialSource, 'fnox');
  }
  assert.deepEqual((await fs.readdir(store.dir)).sort(), ['api-key-openai.enc', 'api-key.enc', 'state.json']);
  store.save = validSave;
  await store.saveEncryptedKey(null);
  await assert.rejects(fs.access(file));
  assert.deepEqual(await fs.readFile(legacy), Buffer.from([209, 31]));
});
test('provider keys use private, separate files and cannot change the active provider', async (t) => {
  const store = await temporary(t);
  await store.load();
  const encrypted = Buffer.from([179, 214, 89, 193]);
  await store.saveEncryptedKey(encrypted);
  await store.saveEncryptedKey(Buffer.from([221, 23]), 'deepseek');
  await store.saveEncryptedKey(Buffer.from([222, 22]), 'gemini');
  await store.saveEncryptedKey(null, 'deepseek');
  await assert.rejects(fs.access(store.keyFile('deepseek')));
  assert.deepEqual(await fs.readFile(store.keyFile('api')), encrypted);
  assert.deepEqual(await fs.readFile(store.keyFile('gemini')), Buffer.from([222, 22]));
  assert.equal((await fs.stat(store.keyFile('gemini'))).mode & 0o777, 0o600);
  for (const bad of ['../state', '__proto__', 'toString', 'chatgpt', ['gemini']])
    await assert.rejects(store.saveEncryptedKey(encrypted, bad), /Unsupported provider/);
  assert.equal(store.data.settings.textProvider, 'api');
  assert.equal(store.data.settings.credentialSource, 'api');
});
test('existing model pins, target language, history and local words survive an upgrade', async (t) => {
  const store = await temporary(t);
  const legacy = {
    version: 1,
    onboarding: 'complete',
    settings: {
      audioModelMode: 'manual',
      audioModel: 'whisper-1',
      textModelMode: 'manual',
      textModel: 'model-x',
      targetLanguage: 'French',
      shortcut: 'Command+Alt+P',
    },
    dictionary: [{ id: 'item-1', term: 'One', original: { auto: 1 } }],
    history: [item()],
  };
  await fs.writeFile(path.join(store.dir, 'state.json'), JSON.stringify(legacy));
  const { settings, history, dictionary } = await store.load();
  assert.equal(settings.textProvider, 'chatgpt');
  assert.equal(settings.textModel, 'model-x');
  assert.equal(settings.shortcut, 'Command+Alt+P');
  assert.equal(settings.audioModel, 'whisper-1');
  assert.equal(settings.audioModelMode, 'manual');
  assert.deepEqual(settings.translationTargets, ['French']);
  assert.deepEqual(dictionary, legacy.dictionary);
  assert.deepEqual(history, legacy.history);
});
test('batch deletion is all or nothing when selection is stale, unsafe or cannot be persisted', async (t) => {
  const store = await temporary(t);
  await store.load();
  for (const id of ['a', 'b', 'c']) await store.addHistory(item(id), Buffer.from('sample'));
  await assert.rejects(store.deleteHistory(['a', 'gone']));
  await assert.rejects(store.deleteHistory([]));
  await assert.rejects(store.removeIds('other', ['a']));
  const save = store.save;
  store.save = async () => {
    throw Error('disk unavailable');
  };
  await assert.rejects(store.deleteHistory(['a', 'c']));
  assert.deepEqual(
    store.data.history.map((i) => i.id),
    ['c', 'b', 'a'],
  );
  assert.equal(await fs.readFile(store.audioPath('a'), 'utf8'), 'sample');
  store.save = save;
  await store.deleteHistory(['c', 'a', 'c']);
  assert.equal(store.data.history.length, 1);
  assert.equal(store.data.history[0].id, 'b');
  await assert.rejects(fs.access(store.audioPath('c')));
  await assert.rejects(fs.access(store.audioPath('a')));
  await fs.access(store.audioPath('b'));
});
test('Never prevents new artifacts and pruning drops associated edits and audio', async (t) => {
  const store = await temporary(t);
  await store.load();
  await store.addHistory(item(), Buffer.from('synthetic'));
  await store.correct('sample', 'Use GitHub today.');
  assert.equal(store.data.examples.length, 1);
  store.data.settings.retentionDays = -1;
  await store.prune();
  await store.addHistory(item('new'), Buffer.from('new'));
  assert.equal(store.data.history.length, 0);
  assert.equal(store.data.examples.length, 0);
  await assert.rejects(fs.access(store.audioPath('new')));
  await assert.rejects(fs.access(store.audioPath('sample')));
});
test('auto-learning is opt-in, limited to a stable single term, deduplicated and independent of example storage', async (t) => {
  const store = await temporary(t);
  await store.load();
  await store.addHistory(item());
  const control = structuredClone(store.data.history);
  const learn = () => store.correct('sample', 'Use GitHub today.', { fromTarget: true });
  assert.equal(await learn(), false);
  assert.deepEqual(store.data.history, control);
  store.data.settings.autoAddWords = true;
  assert.equal(await learn(), true);
  assert.equal(await learn(), false);
  assert.deepEqual(store.data.history, control);
  assert.deepEqual(store.data.examples, []);
  assert.equal(store.data.dictionary.length, 1);
  assert.equal(store.data.dictionary[0].term, 'GitHub');
  assert.equal(store.data.dictionary[0].source, 'auto');
  store.data.settings.learnCorrections = false;
  await store.correct('sample', 'Use GitHub today.');
  assert.equal(store.data.examples.length, 0);
  assert.equal(store.data.history[0].corrected, true);
  const saved = structuredClone(store.data);
  store.save = async () => {
    throw Error('full');
  };
  await assert.rejects(store.correct('sample', 'Use GitLab today.'));
  assert.deepEqual(store.data, saved);
});
test('no partial phrase, unanchored edits, numeric changes or email fragments are learned', () => {
  const check = (a, b) => correctedTerm(a, b, { anchored: true });
  assert.equal(check('昨天去 Get Hub 提交', '昨天去 GitHub 提交'), 'GitHub');
  assert.equal(check('first word.', 'Second word.'), '');
  assert.equal(check('Use the phrase', 'Use the ending'), '');
  assert.equal(check('Pay 120 now.', 'Pay 110 now.'), '');
  assert.equal(check('Use git hub today.', 'Use GitHub and GitLab today.'), '');
  assert.equal(check('Use jane@example.com today.', 'Use alex@example.com today.'), '');
  assert.equal(check('A launch tomorrow.', 'A launch tomorrow. More content.'), '');
});

test('local edits persist with history independently of learning and disappear on deletion', async (t) => {
  const store = await temporary(t);
  await store.load();
  store.data.settings.recordEdits = true;
  store.data.settings.learnCorrections = false;
  await store.addHistory(item());
  const after = '我改成了 GitHub。\n' + '完整正文'.repeat(100);
  for (const text of [after, after, after + '。'])
    await store.correct('sample', text, { fromTarget: true });
  const reopened = new Store(store.dir);
  await reopened.load();
  const entry = reopened.data.history[0];
  assert.equal(entry.text, item().text);
  assert.deepEqual(entry.localEdits.map(e => [e.before, e.after]), [[entry.text, after], [entry.text, after + '。']]);
  assert.equal(reopened.data.examples.length, 0);
  assert.equal(reopened.data.dictionary.length, 0);
  await reopened.correct('sample', '手动修订');
  assert.equal(entry.localEdits.at(-1).source, 'history');
  await reopened.deleteHistory('sample');
  assert.equal((await fs.readFile(path.join(store.dir, 'state.json'), 'utf8')).includes(after.slice(-30)), false);
});
