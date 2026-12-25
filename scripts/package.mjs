import { packager } from '@electron/packager';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { signForLocalUse, hasSigningPin, bundleId } from './mac-sign.mjs';
import { developmentOnly, privateFile } from './release-files.mjs';
import { verifyBundle } from './verify-bundle.mjs';
const version = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
const release = process.argv.includes('--release');
const appleSign = process.argv.includes('--apple-sign') || (release && hasSigningPin());
const destination = path.join('dist', 'Whisper-' + version);
if (release && fs.existsSync(destination))
  throw Error('Release already exists. Keep it or choose a new version.');
fs.mkdirSync('dist', { recursive: true });
// Publish the versioned folder only after the bundle and the compressed archive both pass.
const out = release ? fs.mkdtempSync(path.join('dist', '.whisper-')) : 'dist';
let electronZipDir;
const cache = path.join(os.homedir(), 'Library/Caches/electron');
for (const folder of fs.existsSync(cache) ? fs.readdirSync(cache) : []) {
  const dir = path.join(cache, folder);
  if (fs.existsSync(path.join(dir, `electron-v44.7.0-darwin-${process.arch}.zip`))) {
    electronZipDir = dir;
    break;
  }
}
const apps = await packager({
  dir: '.',
  electronZipDir,
  icon: 'resources/branding/WhisperDesk.icns',
  out,
  overwrite: !release,
  platform: 'darwin',
  arch: process.arch,
  name: 'Whisper',
  appBundleId: bundleId,
  appVersion: version,
  asar: true,
  prune: true,
  extraResource: ['build/WhisperDeskHelper'],
  ignore: [
    // Mirror verifyBundle's runtime roots before copying any files. New
    // project folders, research notes and local profiles stay out by default.
    /^\/(?!(?:node_modules|src|renderer|resources|vendor)(?:\/|$)|package\.json$)[^/]/,
    /^\/resources\/(?!(?:branding|icons|fonts)(?:\/|$))[^/]/,
    privateFile,
    developmentOnly,
    /^\/vendor\/siwc-local\/(?:test|src|tsconfig\.json)(?:\/|$)/,
  ],
  extendInfo: {
    NSMicrophoneUsageDescription:
      'Whisper records your voice only when you start dictation, and sends the recording to OpenAI for transcription.',
    NSHumanReadableCopyright:
      'Personal local application. Includes OpenAI Sign in with ChatGPT SDK under its included license.',
  },
});
for (const directory of apps) {
  const app = path.join(directory, 'Whisper.app');
  if (appleSign) await signForLocalUse(app);
  else execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
  verifyBundle(app);
  if (release) {
    const zip = path.resolve(out, `Whisper-${version}-macOS-${process.arch}.zip`);
    execFileSync('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, zip], {
      stdio: 'inherit',
    });
    execFileSync('/usr/bin/unzip', ['-tq', zip], { stdio: 'inherit' });
    if (apps.length !== 1) throw Error('Expected one macOS app.');
    fs.renameSync(out, destination);
    console.log(path.resolve(destination, path.basename(zip)));
    console.log(path.resolve(destination, path.basename(directory), 'Whisper.app'));
  } else console.log(path.resolve(app));
}
