// This private subprocess is the only code that receives key material from fnox.
// Its protocol has a fixed list of operations. No arbitrary URL, header, script or filename is accepted.
import { createInterface } from 'node:readline';
import { transcribe } from './core.mjs';
import { refineWithAPI } from './intelligence.mjs';
import { prepareText } from './responses-channel.mjs';
import { openLive } from './live-transcription.mjs';
import { refreshAudioModels } from './audio-models.mjs';

import { isOpenAIKey } from './cloud-options.mjs';
const key = process.env.OPENAI_API_KEY?.trim();
delete process.env.OPENAI_API_KEY;
if (!isOpenAIKey(key)) process.exit(3);
const jobs = new Map(),
  streams = new Map(),
  channels = new Map();
const send = (data) => process.stdout.write(JSON.stringify(data).replaceAll(key, '[redacted]') + '\n');
async function handle(message) {
  const { id, op, data = {} } = message;
  if (typeof id !== 'string' || id.length > 50) return;
  if (op === 'prepare') {
    for (const channel of channels.values()) channel.close();
    channels.clear();
    channels.set(id, prepareText(key));
    return;
  }
  if (op === 'release') {
    channels.get(id)?.close();
    channels.delete(id);
    return;
  }
  if (op === 'abort') {
    jobs.get(id)?.abort();
    streams.get(id)?.cancel();
    streams.delete(id);
    return;
  }
  if (op === 'append') {
    streams.get(id)?.append(Buffer.from(data.audio, 'base64'));
    return;
  }
  const controller = new AbortController();
  jobs.set(id, controller);
  try {
    const options = { key, signal: controller.signal, settings: data.settings };
    let value;
    switch (op) {
      case 'check': {
        const store = {
          data: { settings: { ...data.settings }, audioModelCheck: data.check },
          save: async () => {},
        };
        value = await refreshAudioModels({ store, key });
        break;
      }
      case 'transcribe':
        value = await transcribe({ ...options, audio: Buffer.from(data.audio, 'base64') });
        break;
      case 'refine': {
        const channel = channels.get(data.channelId);
        channels.delete(data.channelId);
        const args = {
          signal: controller.signal,
          model: data.model,
          request: data.request,
          quality: data.quality,
          mode: data.mode,
          maxOutputTokens: data.maxOutputTokens,
        };
        value = channel ? await channel.submit(args) : await refineWithAPI({ ...args, key });
        break;
      }
      case 'live':
        streams.set(id, openLive(options));
        return;
      case 'finish': {
        const stream = streams.get(id);
        if (!stream) throw Error('No active transcription.');
        try {
          value = await stream.finish({ details: data.details === true });
        } finally {
          streams.delete(id);
        }
        break;
      }
      default:
        throw Error('Unknown operation.');
    }
    send({ id, value });
  } catch (e) {
    send({
      id,
      error: String(e.message || 'OpenAI request failed.')
        .split(key)
        .join('[redacted]')
        .slice(0, 220),
    });
  } finally {
    jobs.delete(id);
  }
}
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on('line', (line) => {
  try {
    const message = JSON.parse(line);
    void handle(message).catch(() => process.exit(1));
  } catch {
    process.exit(1);
  }
});
lines.on('close', () => {
  for (const channel of channels.values()) channel.close();
  for (const item of jobs.values()) item.abort();
  for (const stream of streams.values()) stream.cancel();
  process.exit(0);
});
send({ ready: true });
