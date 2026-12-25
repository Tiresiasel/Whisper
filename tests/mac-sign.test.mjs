import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectIdentity, signingOptions, bundleId as configuredId } from '../scripts/mac-sign.mjs';

const a = 'A'.repeat(40),
  b = 'B'.repeat(40);
const valid = `  1) ${a} "Apple Development: Example (Example)"
  2) ${b} "Developer ID Application: Example (Example)"`;
test('Local Apple signing pins a single valid application identity and never falls back to ad hoc', () => {
  assert.equal(selectIdentity(valid.split('\n')[0]), a);
  assert.equal(selectIdentity(valid, b.toLowerCase()), b);
  assert.throws(() => selectIdentity(valid), /multiple/i);
  assert.throws(() => selectIdentity(valid.split('\n')[0], b), /pinned/i);
  assert.throws(() => selectIdentity(valid, 'broken'), /pinned/i);
  assert.throws(() => selectIdentity(''), /no valid/i);
  assert.throws(() => selectIdentity(`1) ${a} "Developer ID Installer: Example"`), /no valid/i);
  assert.throws(() => selectIdentity(`1) ${a} "Third-party Apple Development: Example"`), /no valid/i);
});

test('Local build uses minimal entitlements and a stable native helper identifier', () => {
  const app = '/example/Whisper.app';
  const opts = signingOptions(app, a);
  assert.equal(opts.preAutoEntitlements, false);
  assert.equal(opts.preEmbedProvisioningProfile, false);
  const main = opts.optionsForFile(app);
  assert.deepEqual(main.entitlements, [
    'com.apple.security.cs.allow-jit',
    'com.apple.security.device.audio-input',
  ]);
  assert.equal(main.timestamp, 'none');
  const helper = opts.optionsForFile(app + '/Contents/Resources/WhisperDeskHelper');
  assert.deepEqual(helper.additionalArguments, ['--identifier', configuredId + '.native']);
  assert.deepEqual(helper.entitlements, []);
  assert.deepEqual(
    opts.optionsForFile(app + '/Contents/Frameworks/Electron Framework.framework').entitlements,
    [],
  );
});

test('bundle identity is portable and legacy identifiers stay outside source control', async () => {
  const { resolveBundleId, bundleId } = await import('../scripts/mac-sign.mjs');
  assert.equal(resolveBundleId(), 'local.whisperdesk.desktop');
  assert.equal(resolveBundleId('org.sample.speech\n'), 'org.sample.speech');
  for (const value of ['bad app', 'org./abc', 'org.secret;id', ''])
    assert.throws(() => resolveBundleId(value));
  assert.equal(
    signingOptions('/tmp/demo.app', a).optionsForFile('/tmp/demo.app/Contents/Resources/WhisperDeskHelper')
      .additionalArguments[1],
    bundleId + '.native',
  );
});
