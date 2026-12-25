import WebSocket from 'ws';
import { transcriptionHints } from './intelligence.mjs';

import { liveModel, turnModel, streamModel } from './cloud-options.mjs';
export { liveModel, turnModel, streamModel };
export const realtimeEndpoint = 'wss://api.openai.com/v1/realtime?intent=transcription';
export function realtimeSetup(settings) {
  const model = streamModel(settings);
  const { languages, prompt } = transcriptionHints(settings);
  return {
    type: 'session.update',
    session: {
      type: 'transcription',
      ...(model === turnModel && languages.includes('zh')
        ? { include: ['item.input_audio_transcription.logprobs'] }
        : {}),
      audio: {
        input: {
          format: { type: 'audio/pcm', rate: 24000 },
          turn_detection: null,
          transcription: {
            model,
            ...(model === liveModel ? { delay: 'low' } : {}),
            prompt,
            ...(languages.length ? { languages } : {}),
          },
        },
      },
    },
  };
}

// Keep offsets for low-confidence words, never a second text payload. Token
// offsets are meaningful only if the decoded tokens reproduce the transcript.
function uncertainRanges(transcript, scores) {
  if (transcript.length > 1200 || !Array.isArray(scores) || scores.length > 2400) return [];
  const ranges = [];
  let cursor = 0;
  const leading = transcript.length - transcript.trimStart().length;
  for (const score of scores) {
    if (typeof score?.token !== 'string' || !transcript.startsWith(score.token, cursor)) return [];
    const next = cursor + score.token.length;
    if (Number.isFinite(score.logprob) && score.logprob <= -1 && /[\u3400-\u9fff]/u.test(score.token))
      ranges.push([Math.max(0, cursor - leading), next - leading]);
    cursor = next;
  }
  return cursor === transcript.length ? ranges : [];
}

// A single push-to-talk turn, one commit, one final item. No automatic second transcription.
export function openLive({ key, settings, signal, Socket = WebSocket }) {
  if (!key) throw Error('OpenAI API Key required.');
  signal?.throwIfAborted();
  const socket = new Socket(realtimeEndpoint, {
    headers: { Authorization: 'Bearer ' + key },
    followRedirects: false,
    perMessageDeflate: false,
    handshakeTimeout: 15000,
    maxPayload: 2 * 1024 * 1024,
  });
  // Balanced mode benefits from a short acoustic boundary. Send zeros
  // immediately with the commit, without waiting or recording past stop.
  const padTail = streamModel(settings) === turnModel;
  let ended = false,
    ready = false,
    requested = false,
    committed = false,
    total = 0,
    item,
    resolveResult;
  const queue = [],
    pending = new Map();
  // Errors can arrive before a user stops. Capture them as values until finish() is awaited.
  const result = new Promise((resolve) => {
    resolveResult = resolve;
  });
  let timer = setTimeout(() => fail('Realtime connection timed out.'), 20000);
  function settle(value) {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    queue.length = 0;
    pending.clear();
    resolveResult(value);
    if (socket.readyState === 1) socket.close();
    else if (socket.readyState === 0) socket.terminate();
  }
  function fail(message) {
    settle({ error: message });
  }
  function abort() {
    fail('Cancelled.');
  }
  function send(payload) {
    if (ended) return;
    if (socket.bufferedAmount > 4_000_000) return fail('Realtime connection too slow.');
    try {
      socket.send(JSON.stringify(payload));
    } catch {
      fail('Realtime connection closed.');
    }
  }
  function flush() {
    if (!ready || ended) return;
    for (const audio of queue) send({ type: 'input_audio_buffer.append', audio });
    queue.length = 0;
    if (requested && !committed) {
      committed = true;
      const tailBytes = 9600; // 200 ms of mono 24 kHz signed 16-bit PCM.
      if (padTail && total + tailBytes <= 26_100_000)
        send({ type: 'input_audio_buffer.append', audio: Buffer.alloc(tailBytes).toString('base64') });
      send({ type: 'input_audio_buffer.commit' });
    }
  }
  signal?.addEventListener('abort', abort, { once: true });
  socket.on('open', () => send(realtimeSetup(settings)));
  socket.on('error', () => fail('Realtime connection failed.'));
  socket.on('close', () => fail('Realtime connection closed before transcription.'));
  socket.on('message', (raw) => {
    if (ended) return;
    let e;
    try {
      e = JSON.parse(raw.toString());
    } catch {
      return fail('Invalid Realtime response.');
    }
    if (e.type === 'error') return fail('Realtime transcription was rejected. Check your model and credits.');
    if (e.type === 'session.updated' || e.type === 'transcription_session.updated') {
      if (ready) return;
      if (e.session?.audio?.input?.transcription?.model !== streamModel(settings))
        return fail('Incompatible Realtime configuration.');
      if (!requested) clearTimeout(timer);
      ready = true;
      flush();
      return;
    }
    if (!committed || !e.item_id) return;
    if (e.type === 'input_audio_buffer.committed') item = e.item_id;
    if (
      e.type === 'conversation.item.input_audio_transcription.completed' &&
      typeof e.transcript === 'string'
    )
      pending.set(e.item_id, {
        text: e.transcript.trim(),
        uncertain: uncertainRanges(e.transcript, e.logprobs),
      });
    if (e.type === 'conversation.item.input_audio_transcription.failed')
      pending.set(e.item_id, { error: 'Realtime transcription failed.' });
    if (pending.has(item)) settle(pending.get(item));
    if (pending.size > 12) fail('Unexpected Realtime turn count.');
  });
  return {
    append(bytes) {
      if (ended || requested) return;
      const pcm = Buffer.from(bytes);
      if (!pcm.length || pcm.length % 2 || pcm.length > 96000 || total + pcm.length > 26_100_000)
        return fail('Invalid 24 kHz audio buffer.');
      total += pcm.length;
      if (!ready && total > 1_200_000) return fail('Realtime connection too slow.');
      queue.push(pcm.toString('base64'));
      flush();
    },
    async finish({ details = false } = {}) {
      if (!requested && !ended) {
        requested = true;
        if (total < 4800) fail('No speech detected.');
        else {
          clearTimeout(timer);
          timer = setTimeout(() => fail('Realtime transcription timed out.'), 60000);
          flush();
        }
      }
      const value = await result;
      if (value.error) throw Error(value.error);
      return details ? value : value.text;
    },
    cancel: abort,
  };
}
