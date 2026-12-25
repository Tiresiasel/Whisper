import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
// The worker only needs recognition options, never selected apps or writing preferences.
import { audioSettings } from './cloud-options.mjs';
const home = os.homedir();
const locations = [path.join(home, '.local/bin/fnox'), '/opt/homebrew/bin/fnox', '/usr/local/bin/fnox'];
const env = () => ({
  HOME: home,
  PATH: [path.join(home, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].join(':'),
  LANG: 'en_US.UTF-8',
  NO_COLOR: '1',
  ELECTRON_RUN_AS_NODE: '1',
  ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
});
export async function findFnox() {
  // Run from HOME, never the directory that happened to launch Whisper.
  for (const program of locations) {
    try {
      await fs.access(program, fs.constants.X_OK);
      const { stdout } = await promisify(execFile)(program, ['list', '--sources'], {
        cwd: home,
        env: env(),
        timeout: 6000,
      });
      if (/(?:^|\n)\s*OPENAI_API_KEY\s/.test(stdout)) return program;
    } catch {}
  }
  return '';
}
export function startFnox(program, { executable = process.execPath, spawnImpl = spawn } = {}) {
  if (!locations.includes(program)) throw Error('fnox is unavailable.');
  const worker = fileURLToPath(new URL('./provider-worker.mjs', import.meta.url));
  const child = spawnImpl(program, ['exec', '--only', 'OPENAI_API_KEY', '--', executable, worker], {
    cwd: home,
    env: env(),
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const lines = createInterface({ input: child.stdout });
  let done = false,
    activated = false,
    readyOK,
    readyFail;
  const pending = new Map();
  const ready = new Promise((resolve, reject) => {
    readyOK = resolve;
    readyFail = reject;
  });
  const timer = setTimeout(close, 15000);
  function close() {
    if (done) return;
    done = true;
    clearTimeout(timer);
    const error = Error('Could not connect to fnox. Check OPENAI_API_KEY.');
    if (!activated) readyFail(error);
    for (const p of pending.values()) p.end(error);
    pending.clear();
    child.stdin.end();
    lines.close();
    if (child.exitCode === null) child.kill();
  }
  function send(data) {
    if (done) return;
    child.stdin.write(JSON.stringify(data) + '\n', (e) => {
      if (e) close();
    });
  }
  child.on('exit', close);
  child.on('error', close);
  child.stdin.on('error', close);
  lines.on('line', (line) => {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.ready) {
      activated = true;
      clearTimeout(timer);
      readyOK(client);
      return;
    }
    const task = pending.get(msg.id);
    if (task) task.end(msg.error ? Error(msg.error) : null, msg.value);
  });
  function request(op, data, signal, id = randomUUID()) {
    return new Promise((resolve, reject) => {
      if (done) return reject(Error('fnox is disconnected.'));
      const abort = () => {
        send({ op: 'abort', id });
        end(signal.reason || Error('Cancelled.'));
      };
      const timeout = setTimeout(() => {
        send({ op: 'abort', id });
        end(Error('OpenAI request timed out.'));
      }, 190000);
      function end(error, value) {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', abort);
        pending.delete(id);
        error ? reject(error) : resolve(value);
      }
      pending.set(id, { end });
      if (signal?.aborted) return abort();
      signal?.addEventListener('abort', abort, { once: true });
      send({ id, op, data });
    });
  }
  const client = {
    get dead() {
      return done;
    },
    close,
    check(settings, check) {
      return request('check', { settings, check });
    },
    transcribe({ audio, settings, signal }) {
      return request(
        'transcribe',
        { audio: audio.toString('base64'), settings: audioSettings(settings) },
        signal,
      );
    },
    refine({ model, request: input, quality, mode, signal, maxOutputTokens }) {
      return request('refine', { model, request: input, quality, mode, maxOutputTokens }, signal);
    },
    prepareText() {
      const channelId = randomUUID();
      let used = false;
      send({ op: 'prepare', id: channelId });
      return {
        submit({ model, request: input, quality, mode, signal, maxOutputTokens }) {
          if (used) return Promise.reject(Error('Text request already submitted.'));
          used = true;
          return request(
            'refine',
            { model, request: input, quality, mode, maxOutputTokens, channelId },
            signal,
          );
        },
        close() {
          if (!used) send({ op: 'release', id: channelId });
          used = true;
        },
      };
    },
    openLive({ settings, signal }) {
      signal?.throwIfAborted();
      const id = randomUUID();
      let cancelled = false;
      const cancel = () => {
        if (!cancelled) send({ id, op: 'abort' });
        cancelled = true;
        signal?.removeEventListener('abort', cancel);
      };
      signal?.addEventListener('abort', cancel, { once: true });
      send({ id, op: 'live', data: { settings: audioSettings(settings) } });
      return {
        append(bytes) {
          if (!cancelled) send({ id, op: 'append', data: { audio: Buffer.from(bytes).toString('base64') } });
        },
        async finish({ details = false } = {}) {
          if (cancelled) throw Error('Cancelled.');
          try {
            return await request('finish', { details: details === true }, signal, id);
          } finally {
            signal?.removeEventListener('abort', cancel);
          }
        },
        cancel,
      };
    },
  };
  return ready;
}
