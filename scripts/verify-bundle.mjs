// Run from the repository with node scripts/verify-bundle.mjs path/to/Whisper.app.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { verifyAppleSignature, bundleId } from './mac-sign.mjs';
import { developmentOnly, privateFile } from './release-files.mjs';
import { listPackage, extractFile } from '@electron/asar';

export function verifyBundle(app) {
  const contents = path.join(app, 'Contents');
  const resources = path.join(contents, 'Resources');
  const archive = path.join(resources, 'app.asar');
  const entries = listPackage(archive);
  const allowed = new Set(['/node_modules', '/src', '/package.json', '/renderer', '/resources', '/vendor']);
  const privateFiles = entries.filter(
    (f) =>
      !allowed.has('/' + f.split('/')[1]) ||
      /^\/resources\/(?!branding(?:\/|$)|icons(?:\/|$)|fonts(?:\/|$))/.test(f) ||
      developmentOnly.test(f) || privateFile.test(f),
  );
  assert.equal(privateFiles.length, 0, 'Unexpected package files. Check the allowlist and rebuild.');
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  const version = JSON.parse(extractFile(archive, 'package.json')).version;
  assert.equal(version, pkg.version);
  const plist = (key) =>
    execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :' + key, path.join(contents, 'Info.plist')], {
      encoding: 'utf8',
    }).trim();
  assert.equal(plist('CFBundleShortVersionString'), version);
  assert.equal(plist('CFBundleIdentifier'), bundleId);
  assert.equal(plist('CFBundleExecutable'), 'Whisper');
  assert(
    fs
      .readFileSync('resources/branding/WhisperDesk.icns')
      .equals(fs.readFileSync(path.join(resources, 'electron.icns'))),
    'Unexpected app icon',
  );
  fs.accessSync(path.join(resources, 'WhisperDeskHelper'), fs.constants.X_OK);
  let verified = 0;
  for (const root of ['renderer', 'src', 'resources/branding', 'resources/icons', 'resources/fonts']) {
    for (const name of fs.readdirSync(root, { recursive: true })) {
      const relative = path.join(root, name);
      if (developmentOnly.test('/' + relative)) continue;
      if (path.basename(name).startsWith('.') || !fs.statSync(relative).isFile()) continue;
      assert(
        fs.readFileSync(relative).equals(extractFile(archive, relative)),
        'Outdated asset or code: ' + relative,
      );
      verified++;
    }
  }
  for (const required of [
    'vendor/siwc-local/dist/index.js',
    'vendor/siwc-local/LICENSE',
    'vendor/siwc-local/THIRD_PARTY_NOTICES.md',
    'node_modules/ws/package.json',
    'node_modules/pinyin-pro/dist/index.js',
    'node_modules/pinyin-pro/LICENSE',
  ])
    assert(entries.includes('/' + required), 'Missing ' + required);
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });
  console.log(
    JSON.stringify({ version, verified, signature: 'valid', unexpectedFiles: privateFiles.length }),
  );
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  verifyBundle(process.argv[2]);
  if (process.argv.includes('--verify-apple')) {
    verifyAppleSignature(process.argv[2]);
    console.log('Application and native helper match the pinned Apple identity.');
  }
}
