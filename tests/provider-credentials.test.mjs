import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProviderCredentials } from '../src/provider-credentials.mjs';

const providers = ['api', 'deepseek', 'gemini', 'chatgpt'];
const sample = 'synthetic-only · 示例\nsecond line';

// This helper only recognizes the synthetic fixture and a fixed binary reply.
// The log records valid command names, never the stdin payload or unexpected arguments.
async function helper(t, probeStatus = 0) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'whisper-credential-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const executable = path.join(dir, 'fake helper.cjs');
  const code = `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
const [flag, operation, provider] = args;
const ids = ${JSON.stringify(providers)};
const probe = operation === 'available';
const valid = flag === '--provider-credential' && (probe
  ? args.length === 2
  : args.length === 3 && ['seal', 'open'].includes(operation) && ids.includes(provider));
fs.appendFileSync(__dirname + '/calls', (valid ? args.join(' ') : 'unexpected argv') + '\\n');
if (!valid) process.exit(1);
if (probe) process.exit(${probeStatus});
const plain = Buffer.from(${JSON.stringify(sample)});
const binary = Buffer.from([0xff, 0x00, 0x80, ids.indexOf(provider), 0x0d, 0x0a]);
const chunks = [];
process.stdin.on('data', chunk => chunks.push(chunk));
process.stdin.on('end', () => {
  const sealing = operation === 'seal';
  if (!Buffer.concat(chunks).equals(sealing ? plain : binary)) process.exit(1);
  if (fs.existsSync(__dirname + '/fail')) {
    process.stdout.write('discard this partial output');
    process.exitCode = 1;
    return;
  }
  process.stdout.write(sealing ? binary : plain);
});
`;
  await fs.writeFile(executable, code, { mode: 0o700 });
  return {
    executable,
    fail: () => fs.writeFile(path.join(dir, 'fail'), ''),
    async calls() {
      try {
        return (await fs.readFile(path.join(dir, 'calls'), 'utf8')).trim().split('\n');
      } catch (error) {
        if (error.code === 'ENOENT') return [];
        throw error;
      }
    },
  };
}

const probe = '--provider-credential available';

test('device credentials use binary pipes and only the allowed command and provider in argv', async (t) => {
  const fake = await helper(t);
  const credentials = await createProviderCredentials(fake.executable);
  assert.equal(credentials.sessionOnly, false);
  const calls = [probe];
  for (const provider of providers) {
    const slot = credentials.forProvider(provider);
    assert.equal(slot.id, 'device-v1');
    assert.equal(slot.isAvailable(), true);
    const ciphertext = await slot.encrypt(sample);
    assert.ok(Buffer.isBuffer(ciphertext));
    assert.equal(ciphertext.includes(sample), false);
    assert.equal(await slot.decrypt(ciphertext), sample);
    calls.push('--provider-credential seal ' + provider, '--provider-credential open ' + provider);
  }
  assert.deepEqual(await fake.calls(), calls);
});

test('unknown providers fail before a helper operation', async (t) => {
  const fake = await helper(t);
  const credentials = await createProviderCredentials(fake.executable);
  for (const id of ['', 'other', 'constructor', '__proto__', '../api', ['gemini'], null])
    assert.throws(() => credentials.forProvider(id));
  assert.deepEqual(await fake.calls(), [probe]);
});

test('a failed device probe cannot silently enable session storage', async (t) => {
  const fake = await helper(t, 1);
  await assert.rejects(createProviderCredentials(fake.executable), /Could not access the saved connection/);
  assert.deepEqual(await fake.calls(), [probe]);
});

test('device operation failures reject partial output instead of switching to session storage', async (t) => {
  const fake = await helper(t);
  const credentials = await createProviderCredentials(fake.executable);
  const slot = credentials.forProvider('api');
  const ciphertext = await slot.encrypt(sample);
  await fake.fail();
  const expected = { message: 'Could not access the saved connection.' };
  await assert.rejects(slot.decrypt(ciphertext), expected);
  await assert.rejects(slot.encrypt(sample), expected);
  assert.equal(credentials.sessionOnly, false);
  assert.deepEqual(await fake.calls(), [
    probe,
    '--provider-credential seal api',
    '--provider-credential open api',
    '--provider-credential seal api',
  ]);
});

test('without hardware only the same provider in the same session can read a saved value', async (t) => {
  const fake = await helper(t, 2);
  const session = await createProviderCredentials(fake.executable);
  const restarted = await createProviderCredentials(fake.executable);
  assert.equal(session.sessionOnly, true);
  assert.equal(restarted.sessionOnly, true);
  for (const provider of providers) {
    const slot = session.forProvider(provider);
    assert.equal(slot.id, 'session-v1');
    assert.equal(slot.isAvailable(), true);
    const ciphertext = await slot.encrypt(sample);
    assert.ok(Buffer.isBuffer(ciphertext));
    assert.equal(ciphertext.includes(sample), false);
    assert.equal(await session.forProvider(provider).decrypt(ciphertext), sample);
    for (const other of providers.filter((id) => id !== provider))
      await assert.rejects(session.forProvider(other).decrypt(ciphertext));
    await assert.rejects(restarted.forProvider(provider).decrypt(ciphertext));
  }
  assert.deepEqual(await fake.calls(), [probe, probe]);
});

test('smoke mode neither probes nor accesses any provider', async (t) => {
  const fake = await helper(t);
  const credentials = await createProviderCredentials(fake.executable, { smoke: true });
  for (const id of providers) {
    const slot = credentials.forProvider(id);
    assert.equal(slot.isAvailable(), false);
    await assert.rejects(slot.encrypt(sample));
    await assert.rejects(slot.decrypt(Buffer.from([0, 1, 2])));
  }
  assert.deepEqual(await fake.calls(), []);
});
