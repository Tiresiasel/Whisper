import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createInterface } from 'node:readline';
import { defaults } from '../src/core.mjs';
import { startFnox } from '../src/fnox.mjs';
import { openLive, liveModel, turnModel, realtimeEndpoint } from '../src/live-transcription.mjs';

function setup(streamModel = liveModel) {
  let socket;
  const controller = new AbortController();
  class Fake extends EventEmitter {
    constructor(url, options) {
      super();
      assert.equal(url, realtimeEndpoint);
      assert.equal(options.followRedirects, false);
      this.readyState = 1;
      this.bufferedAmount = 0;
      this.sent = [];
      socket = this;
    }
    send(data) {
      this.sent.push(JSON.parse(data));
    }
    close() {
      this.readyState = 3;
    }
    event(type, props) {
      this.emit('message', Buffer.from(JSON.stringify({ type, ...props })));
    }
    ready(model = streamModel) {
      this.event('session.updated', { session: { audio: { input: { transcription: { model } } } } });
    }
  }
  const client = openLive({
    key: 'local-only',
    settings: { ...defaults, streamModel },
    signal: controller.signal,
    dictionary: [{ term: 'GitHub' }],
    Socket: Fake,
  });
  socket.emit('open');
  return { socket, client, controller };
}
const pcm = Buffer.alloc(9600);
test('balanced Mandarin returns only aligned weak ranges on request, keeping the plain transcript available', async () => {
  const logprobs = [
    { token: ' 现在', logprob: -0.2 },
    { token: '听写', logprob: -1.8 },
    { token: ' API', logprob: -2 },
  ];
  for (const scores of [logprobs, undefined, logprobs.slice(0, 2), [{ token: '无关', logprob: -3 }]]) {
    const { client, socket } = setup(turnModel);
    assert.deepEqual(socket.sent[0].session.include, ['item.input_audio_transcription.logprobs']);
    socket.ready();
    client.append(pcm);
    const result = client.finish({ details: true });
    socket.event('input_audio_buffer.committed', { item_id: 'current' });
    socket.event('conversation.item.input_audio_transcription.completed', {
      item_id: 'current',
      transcript: ' 现在听写 API',
      logprobs: scores,
    });
    assert.deepEqual(await result, { text: '现在听写 API', uncertain: scores === logprobs ? [[2, 4]] : [] });
    assert.equal(await client.finish(), '现在听写 API');
  }
});
for (const model of [liveModel, turnModel])
  test('Real-time handshake, one commit and turn correlation with ' + model, async () => {
    const { client, socket } = setup(model);
    const config = socket.sent[0].session.audio.input;
    assert.equal(config.turn_detection, null);
    assert.deepEqual(config.format, { type: 'audio/pcm', rate: 24000 });
    assert.deepEqual(config.transcription.languages, ['zh', 'en']);
    assert.equal('keywords' in config.transcription, false);
    assert.equal(config.transcription.delay, model === liveModel ? 'low' : undefined);
    client.append(pcm);
    const done = client.finish(),
      again = client.finish();
    assert.equal(socket.sent.length, 1);
    socket.ready();
    socket.ready();
    client.append(pcm);
    assert.deepEqual(
      socket.sent.map((m) => m.type),
      [
        'session.update',
        'input_audio_buffer.append',
        ...(model === turnModel ? ['input_audio_buffer.append'] : []),
        'input_audio_buffer.commit',
      ],
    );
    if (model === turnModel)
      assert.deepEqual(Buffer.from(socket.sent[2].audio, 'base64'), Buffer.alloc(9600));
    socket.event('conversation.item.input_audio_transcription.completed', {
      item_id: 'other',
      transcript: 'stale',
    });
    socket.event('conversation.item.input_audio_transcription.completed', {
      item_id: 'one',
      transcript: ' correct ',
    });
    socket.event('input_audio_buffer.committed', { item_id: 'one' });
    assert.deepEqual(await Promise.all([done, again]), ['correct', 'correct']);
    assert.equal(socket.readyState, 3);
  });
test('cancellation before and after commit rejects promptly and ignores audio arriving late', async () => {
  for (const started of [false, true]) {
    const { controller, socket, client } = setup();
    if (started) socket.ready();
    client.append(pcm);
    const done = client.finish();
    controller.abort();
    socket.ready();
    client.append(pcm);
    await assert.rejects(done, /Cancelled/);
    assert.equal(socket.sent.length, started ? 3 : 1);
    assert.equal(socket.readyState, 3);
  }
});
test('Realtime rejects bad configuration, short and invalid buffers, failed turns and slow connections', async () => {
  for (const [problem, message] of [
    ['model', /Incompatible/],
    ['short', /No speech/],
    ['failed', /transcription failed/],
    ['odd', /Invalid/],
    ['slow', /too slow/],
    ['malformed', /Invalid/],
    ['error', /rejected/],
  ]) {
    const { socket, client } = setup();
    socket.ready(problem === 'model' ? 'wrong' : liveModel);
    if (problem === 'slow') socket.bufferedAmount = 4000001;
    client.append(problem === 'short' ? Buffer.alloc(100) : problem === 'odd' ? Buffer.alloc(33) : pcm);
    const result = client.finish();
    if (problem === 'failed') {
      socket.event('input_audio_buffer.committed', { item_id: 'one' });
      socket.event('conversation.item.input_audio_transcription.failed', { item_id: 'one' });
    }
    if (problem === 'malformed') socket.emit('message', 'not json');
    if (problem === 'error') socket.event('error', { error: { message: 'hidden' } });
    await assert.rejects(result, message);
    assert.equal(socket.readyState, 3);
  }
});
test('fnox worker only receives a named key through the manager, separates simultaneous responses, propagates cancellation', async () => {
  const commands = [];
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    exitCode: null,
    kill() {
      this.exitCode = 1;
    },
  });
  const lines = createInterface({ input: child.stdin });
  lines.on('line', (line) => commands.push(JSON.parse(line)));
  const clientReady = startFnox('/opt/homebrew/bin/fnox', {
    executable: '/test/Whisper',
    spawnImpl: (program, args, options) => {
      assert.deepEqual(args.slice(0, 5), ['exec', '--only', 'OPENAI_API_KEY', '--', '/test/Whisper']);
      assert.match(args[5], /provider-worker\.mjs$/);
      assert.equal(options.env.OPENAI_API_KEY, undefined);
      return child;
    },
  });
  const reply = (obj) => child.stdout.write(JSON.stringify(obj) + '\n');
  reply({ ready: true });
  const client = await clientReady;
  const first = client.check({}, {}),
    second = client.refine({ model: 'model', request: {} });
  reply({ id: commands[1].id, value: { text: 'OK' } });
  reply({ id: commands[0].id, value: { available: [] } });
  assert.deepEqual(await Promise.all([first, second]), [{ available: [] }, { text: 'OK' }]);
  const controller = new AbortController(),
    request = client.transcribe({
      signal: controller.signal,
      audio: pcm,
      settings: {
        ...defaults,
        style: 'DoNotSend',
        personalContext: 'DoNotSend',
        appStyles: { a: 'DoNotSend' },
      },
      dictionary: [{ term: 'DoNotSend' }],
    });
  assert.doesNotMatch(JSON.stringify(commands), /DoNotSend|dictionary|personalContext/);
  controller.abort();
  await assert.rejects(request);
  assert.equal(commands.at(-1).op, 'abort');
  const pending = client.check({}, {});
  client.close();
  await assert.rejects(pending);
  assert.equal(client.dead, true);
  lines.close();
});

import { prepareText, responsesSocket } from '../src/responses-channel.mjs';
const input = {
  request: { instructions: 'Correct it', input: 'a test.' },
  model: 'gpt-6.2-sol',
  mode: 'dictate',
  quality: 'ultra',
  maxOutputTokens: 100,
};
function prepared(ready = 1) {
  let socket;
  const http = [];
  class Fake extends EventEmitter {
    constructor(url, opts) {
      super();
      assert.equal(url, responsesSocket);
      assert.equal(opts.followRedirects, false);
      this.readyState = ready;
      socket = this;
      this.sent = [];
    }
    send(data) {
      this.sent.push(JSON.parse(data));
    }
    close() {
      this.readyState = 3;
    }
    terminate() {
      this.close();
    }
    message(type, response) {
      this.emit('message', JSON.stringify({ type, response }));
    }
  }
  const channel = prepareText('test-only', {
    Socket: Fake,
    http: async (payload) => {
      http.push(payload);
      return { text: 'HTTP' };
    },
  });
  return { socket, http, channel };
}
test('a preconnected text channel sends nothing during recording, accepts one complete answer, never resubmits', async () => {
  const { socket, http, channel } = prepared();
  assert.deepEqual(socket.sent, []);
  const result = channel.submit(input);
  assert.equal(socket.sent.length, 1);
  const body = socket.sent[0];
  assert.equal(body.type, 'response.create');
  assert.equal(body.store, false);
  assert.equal(body.input[0].content, input.request.input);
  assert.equal(body.max_output_tokens, 100);
  socket.message('response.output_text.delta', { text: 'partial' });
  socket.message('response.completed', {
    status: 'completed',
    output: [{ role: 'assistant', type: 'message', content: [{ type: 'output_text', text: 'Correct.' }] }],
  });
  const response = await result;
  assert.equal(response.text, 'Correct.');
  assert.equal(response.transport, 'websocket');
  await assert.rejects(channel.submit(input), /already submitted/);
  assert.equal(http.length, 0);
  assert.equal(socket.readyState, 3);
});
test('HTTP is allowed before the first send only. Interrupted, incomplete and canceled requests are not retried', async () => {
  const cold = prepared(0);
  assert.equal((await cold.channel.submit(input)).text, 'HTTP');
  assert.equal(cold.http.length, 1);
  assert.equal(cold.socket.sent.length, 0);
  assert.equal(cold.socket.readyState, 3);
  for (const fail of ['close', 'cancel', 'response.failed', 'response.incomplete', 'response.cancelled']) {
    const { socket, http, channel } = prepared();
    const controller = new AbortController();
    const pending = channel.submit({ ...input, signal: controller.signal });
    if (fail === 'close') socket.emit('close');
    else if (fail === 'cancel') controller.abort();
    else socket.message(fail, { status: 'incomplete' });
    await assert.rejects(pending);
    assert.equal(http.length, 0);
    assert.equal(socket.sent.length, 1);
  }
});
test('canceling an unsubmitted text channel sends no request', async () => {
  const { socket, http, channel } = prepared();
  channel.close();
  await assert.rejects(channel.submit(input));
  assert.equal(socket.sent.length, 0);
  assert.equal(http.length, 0);
  assert.equal(socket.readyState, 3);
});
