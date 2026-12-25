import assert from 'node:assert/strict';
import test from 'node:test';

// Exercise the actual recorder event handler without a device or permission prompt.
const element = () => ({
  firstElementChild: {},
  setAttribute() {},
  getAttribute() {},
  hidden: true,
  append() {},
  replaceChildren() {},
  getContext: () => null,
});
const started = [],
  errors = [];
let dispatch, mic, processor, track, context;
globalThis.document = {
  body: { dataset: {} },
  documentElement: {},
  createElement: element,
  addEventListener() {},
  querySelectorAll: () => [],
  getElementById: element,
};
globalThis.ResizeObserver = class {
  observe() {}
};
globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => {};
globalThis.window = {
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  addEventListener() {},
  desk: {
    onEvent: (handler) => (dispatch = handler),
    started: (id) => started.push(id),
    recordError: (id) => errors.push(id),
  },
};
globalThis.navigator.mediaDevices = {
  getUserMedia({ audio }) {
    mic.rate = audio.sampleRate;
    return mic.promise;
  },
};
globalThis.AudioContext = class {
  constructor({ sampleRate }) {
    context = this;
    this.sampleRate = sampleRate;
    this.audioWorklet = {
      addModule(path) {
        processor.path = path;
        return processor.promise;
      },
    };
  }
  createMediaStreamSource() {
    return { connect() {}, disconnect() {} };
  }
  createGain() {
    return { gain: {}, connect() {} };
  }
  async resume() {}
  async close() {
    this.state = 'closed';
  }
};
globalThis.AudioWorkletNode = class {
  port = {};
  connect(destination) {
    return destination;
  }
  disconnect() {}
};
await import('../renderer/recorder.js');

function begin(id, liveAudio = true) {
  started.length = errors.length = 0;
  mic = Promise.withResolvers();
  processor = Promise.withResolvers();
  track = {
    stops: 0,
    stop() {
      this.stops++;
    },
  };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  mic.grant = () => mic.resolve(stream);
  return dispatch({ type: 'start', id, mode: 'dictate', settings: { liveAudio, micId: 'default' } });
}

test('microphone and worklet start together and both must be ready before capture', async () => {
  for (const live of [true, false]) {
    const pending = begin('valid', live);
    try {
      assert.equal(mic.rate, live ? 24000 : 16000);
      assert.equal(processor.path, 'pcm-worklet.js');
      assert.equal(context.sampleRate, mic.rate);
      processor.resolve();
      await Promise.resolve();
      assert.deepEqual(started, []);
      mic.grant();
      await pending;
      assert.deepEqual(started, ['valid']);
    } finally {
      await dispatch({ type: 'cancel', id: 'valid' });
    }
    assert.equal(context.state, 'closed');
    assert.equal(track.stops, 1);
  }
});
test('cancel during startup releases the context and a later microphone grant', async () => {
  const pending = begin('cancel');
  await dispatch({ type: 'cancel', id: 'cancel' });
  assert.equal(context.state, 'closed');
  mic.grant();
  processor.reject(Error('closed'));
  await pending;
  assert.equal(track.stops, 1);
  assert.deepEqual(started, []);
  assert.deepEqual(errors, []);
});
test('worklet failure releases an open or late microphone', async () => {
  for (const late of [true, false]) {
    const pending = begin('worklet');
    if (!late) mic.grant();
    processor.reject(Error('module failed'));
    await pending;
    if (late) mic.grant();
    await Promise.resolve();
    assert.equal(track.stops, 1);
    assert.equal(context.state, 'closed');
    assert.deepEqual(errors, ['worklet']);
    assert.deepEqual(started, []);
  }
});
test('denied microphone closes the pending processor without a second error', async () => {
  const pending = begin('denied');
  mic.reject(Error('permission denied'));
  await pending;
  assert.equal(context.state, 'closed');
  processor.reject(Error('closed'));
  assert.deepEqual(errors, ['denied']);
  assert.deepEqual(started, []);
});
