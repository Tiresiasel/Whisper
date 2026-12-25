import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { sign } from '@electron/osx-sign';

// This file stays in the ignored, unpackaged private directory. It contains
// only the fingerprint returned by security, never a key or a password.
const pin = path.resolve('private', 'build', 'apple-signing-id');
const idFile = path.join(path.dirname(pin), 'bundle-id');
export function resolveBundleId(value = 'local.whisperdesk.desktop') {
  const id = value.trim();
  if (id.length > 160 || !/^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+){2,}$/.test(id))
    throw Error('Invalid local bundle identifier.');
  return id;
}
export const bundleId = resolveBundleId(fs.existsSync(idFile) ? fs.readFileSync(idFile, 'utf8') : undefined);
export function hasSigningPin() {
  return fs.existsSync(pin);
}

export function selectIdentity(list, pinned) {
  const valid = new Set();
  for (const line of list.split('\n')) {
    const match = line.match(
      /^\s*\d+\)\s+([0-9a-f]{40})\s+"(?:Apple Development|Developer ID Application): [^"]+"\s*$/i,
    );
    if (match) valid.add(match[1].toUpperCase());
  }
  if (pinned !== undefined) {
    const id = pinned.trim().toUpperCase();
    if (valid.has(id)) return id;
    throw Error('Pinned Apple signing identity unavailable. Check Keychain Access.');
  }
  if (!valid.size) throw Error('No valid Apple application signing identity.');
  if (valid.size !== 1) throw Error('Multiple Apple signing identities. Select one in the local build pin.');
  return [...valid][0];
}

export function signingOptions(app, identity) {
  return {
    app,
    identity,
    platform: 'darwin',
    strictVerify: true,
    preAutoEntitlements: false,
    preEmbedProvisioningProfile: false,
    // Seal data files in their enclosing bundle. Sign each app through its
    // bundle path so its main executable inherits the bundle identifier.
    ignore: (file) =>
      /\/Contents\/MacOS\/[^/]+$/.test(file) ||
      (!(fs.statSync(file).mode & 0o111) && !/\.(?:dylib|node)$/.test(file)),
    optionsForFile(file) {
      const name = path.basename(file);
      const appProcess = file === app || name === 'Whisper Helper (Renderer).app';
      const entitlements = [];
      if (appProcess) entitlements.push('com.apple.security.cs.allow-jit');
      if (appProcess || name === 'Whisper Helper.app')
        entitlements.push('com.apple.security.device.audio-input');
      return {
        hardenedRuntime: true,
        timestamp: 'none',
        entitlements,
        additionalArguments:
          file === path.join(app, 'Contents/Resources/WhisperDeskHelper')
            ? ['--identifier', bundleId + '.native']
            : [],
      };
    },
  };
}

export function verifyAppleSignature(app, identity = fs.readFileSync(pin, 'utf8').trim()) {
  if (!/^[A-F0-9]{40}$/.test(identity)) throw Error('Invalid local signing pin.');
  for (const [file, identifier] of [
    [app, bundleId],
    [path.join(app, 'Contents/Resources/WhisperDeskHelper'), bundleId + '.native'],
  ]) {
    const requirement = `=anchor apple generic and certificate leaf = H"${identity}" and identifier "${identifier}"`;
    const verified = spawnSync('/usr/bin/codesign', ['--verify', '--strict', '-R', requirement, file], {
      stdio: 'pipe',
    });
    if (verified.status !== 0)
      throw Error('Apple signature did not match the signing pin for ' + path.basename(file));
  }
}

export async function signForLocalUse(bundle) {
  const app = path.resolve(bundle);
  const identities = spawnSync('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'], {
    encoding: 'utf8',
  });
  if (identities.status !== 0) throw Error('Could not check local code signing identities.');
  const pinned = hasSigningPin() ? fs.readFileSync(pin, 'utf8') : undefined;
  const identity = selectIdentity(identities.stdout, pinned);
  try {
    await sign(signingOptions(app, identity));
  } catch (error) {
    // Do not print commands containing certificate information.
    const reason = /errSecInternalComponent|User interaction is not allowed|user cancel/i.test(error.message)
      ? 'Check the signing approval in Keychain Access.'
      : 'Check the local bundle and signing certificate.';
    throw Error('Apple code signing failed. ' + reason);
  }
  verifyAppleSignature(app, identity);
  if (pinned === undefined) {
    fs.mkdirSync(path.dirname(pin), { recursive: true, mode: 0o700 });
    fs.writeFileSync(pin, identity + '\n', { flag: 'wx', mode: 0o600 });
  }
  console.log('Local Apple signature verified for Whisper and its native helper.');
}
