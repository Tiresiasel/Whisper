import { execFile } from 'node:child_process';
import { randomBytes, webcrypto } from 'node:crypto';
import { textProviders } from './text-providers.mjs';

const unavailable = () => Error('Could not access the saved connection.');

// Only the trusted main process calls this helper. Do not forward its output,
// child-process errors or the calling process's credential environment to IPC.
function invoke(executable, operation, provider, input) {
  return new Promise((resolve, reject) => {
    const args = ['--provider-credential', operation];
    if (provider) args.push(provider);
    const { HOME, LANG, TMPDIR } = process.env;
    const options = { encoding: 'buffer', maxBuffer: 3 * 1024 * 1024, timeout: 8000, env: { HOME, LANG, TMPDIR } };
    const child = execFile(executable, args, options, (error, output) => {
      if (operation === 'available' && error?.code === 2) return resolve(false);
      if (error || (operation !== 'available' && !output.length)) return reject(unavailable());
      resolve(operation === 'available' ? true : output);
    });
    child.stdin.on('error', () => reject(unavailable()));
    child.stdin.end(input);
  });
}

// Macs without hardware protection keep API keys in memory. The subscription
// SDK writes only encrypted session data, with a non-exportable key lost at exit.
function temporary() {
  const { subtle } = webcrypto;
  const secret = subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return {
    id: 'session-v1',
    isAvailable: () => true,
    async encrypt(plaintext) {
      const iv = randomBytes(12);
      const value = await subtle.encrypt({ name: 'AES-GCM', iv }, await secret, Buffer.from(plaintext));
      return Buffer.concat([iv, Buffer.from(value)]);
    },
    async decrypt(data) {
      const payload = Buffer.from(data);
      const value = await subtle.decrypt({ name: 'AES-GCM', iv: payload.subarray(0, 12) },
        await secret, payload.subarray(12));
      return Buffer.from(value).toString('utf8');
    },
  };
}

export async function createProviderCredentials(executable, { smoke = false } = {}) {
  const sessionOnly = !smoke && !(await invoke(executable, 'available'));
  const sessions = new Map();
  function forProvider(id) {
    if (typeof id !== 'string' || !['api', 'chatgpt', ...Object.keys(textProviders)].includes(id))
      throw Error('Unsupported provider.');
    if (sessionOnly) {
      if (!sessions.has(id)) sessions.set(id, temporary());
      return sessions.get(id);
    }
    return {
      id: 'device-v1',
      isAvailable: () => !smoke,
      async encrypt(plaintext) {
        if (smoke) throw unavailable();
        return invoke(executable, 'seal', id, Buffer.from(plaintext));
      },
      async decrypt(bytes) {
        if (smoke) throw unavailable();
        const data = await invoke(executable, 'open', id, Buffer.from(bytes));
        return data.toString('utf8');
      },
    };
  }
  return { sessionOnly, forProvider };
}
