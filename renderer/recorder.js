import { encodeWav } from './wav.js';
import { createCapsule, recordingLimitSeconds } from './capsule.js';
const api = window.desk;
export const capsule = createCapsule(api);
let current = null;
const $ = (id) => document.getElementById(id);
function tone(context, hz) {
  const oscillator = context.createOscillator(),
    gain = context.createGain();
  oscillator.frequency.value = hz;
  gain.gain.setValueAtTime(0.035, context.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.08);
  oscillator.connect(gain).connect(context.destination);
  oscillator.start();
  oscillator.stop(context.currentTime + 0.1);
}
async function release(r) {
  r.released = true;
  clearInterval(r.timer);
  r.stream?.getTracks().forEach((t) => t.stop());
  r.stream = null;
  r.disconnectMeter?.();
  r.node?.disconnect();
  r.source?.disconnect();
  if (r.context && r.context.state !== 'closed') {
    r.contextClosing ??= r.context.close();
    await r.contextClosing;
  }
}
async function openMicrophone(r, micId, sampleRate) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: micId === 'default' ? undefined : { exact: micId },
      channelCount: 1,
      sampleRate,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
    video: false,
  });
  // Device access can resolve after cancellation or a failed worklet load.
  if (r.released || current !== r) stream.getTracks().forEach((t) => t.stop());
  else r.stream = stream;
}
async function prepareProcessor(r, sampleRate) {
  r.context = new AudioContext({ sampleRate });
  await r.context.audioWorklet.addModule('pcm-worklet.js');
}
async function start(event) {
  const previous = current;
  const r = {
    id: event.id,
    zh: event.settings.interfaceLanguage === 'zh',
    chunks: [],
    started: Date.now(),
    stopping: false,
  };
  current = r;
  if (previous) await release(previous);
  if (current !== r) return;
  $('elapsed').textContent = '0:00';
  capsule.configure(event.settings);
  capsule.status({ phase: 'starting', mode: event.mode, pendingGesture: event.pendingGesture });
  try {
    // Request the device immediately. Load the collector while the mic opens.
    const sampleRate = event.settings.liveAudio ? 24000 : 16000;
    await Promise.all([openMicrophone(r, event.settings.micId, sampleRate), prepareProcessor(r, sampleRate)]);
    if (current !== r) {
      await release(r);
      return;
    }
    r.node = new AudioWorkletNode(r.context, 'pcm-collector');
    r.source = r.context.createMediaStreamSource(r.stream);
    r.source.connect(r.node);
    try {
      r.disconnectMeter = capsule.connect(r.context, r.source);
    } catch {
      // Metering is optional. Fall back to the PCM chunks without interrupting capture.
    }
    const silent = r.context.createGain();
    silent.gain.value = 0;
    r.node.connect(silent).connect(r.context.destination);
    r.node.port.onmessage = (e) => {
      if (e.data.chunk) {
        r.chunks.push(e.data.chunk);
        if (current === r && !r.stopping) capsule.samples(e.data.chunk);
        if (current === r && event.settings.liveAudio) {
          const pcm = Int16Array.from(e.data.chunk, (sample) =>
            Math.round(Math.max(-1, Math.min(1, sample)) * (sample < 0 ? 32768 : 32767)),
          );
          api.pcm(r.id, new Uint8Array(pcm.buffer));
        }
      }
      if (e.data.done) r.finished?.();
    };
    await r.context.resume();
    if (current !== r) {
      await release(r);
      return;
    }
    api.started(r.id);
    r.started = Date.now();
    r.timer = setInterval(() => {
      if (current !== r || r.stopping) return;
      const seconds = Math.floor((Date.now() - r.started) / 1000);
      capsule.elapsed(seconds);
      if (seconds >= recordingLimitSeconds) {
        clearInterval(r.timer);
        api.stop();
      }
    }, 250);
    for (const track of r.stream.getAudioTracks())
      track.onended = () => {
        if (current === r && !r.stopping)
          api.recordError(r.id, r.zh ? '麦克风已断开，录音结束。' : 'Microphone disconnected.');
      };
    if (r.stopRequested) await stop(r.id);
  } catch (e) {
    await release(r);
    if (current === r) {
      current = null;
      await api.recordError(r.id, e.message);
    }
  }
}
function flush(r) {
  r.flushed ??= new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error(r.zh ? '录音处理超时' : 'Recording timed out.')), 3000);
    r.finished = () => {
      clearTimeout(timer);
      resolve();
    };
    r.node.port.postMessage('stop');
  });
  return r.flushed;
}
async function stop(id) {
  const r = current;
  if (!r || r.id !== id || r.stopping) return;
  if (!r.node) {
    r.stopRequested = true;
    return;
  }
  r.stopping = true;
  try {
    await flush(r);
    const rate = r.context.sampleRate;
    const audio = (r.buffer = encodeWav(r.chunks, rate));
    await release(r);
    if (current !== r) return;
    current = null;
    if (audio.byteLength <= 44) throw Error(r.zh ? '录音为空。' : 'The recording is empty.');
    await api.audio(r.id, audio);
  } catch (e) {
    await release(r);
    if (current === r) current = null;
    await api.recordError(r.id, e.message);
  }
}
api.onEvent(async (event) => {
  if (event.type === 'start') await start(event);
  if (
    event.type === 'startSound' &&
    current?.id === event.id &&
    !current.stopping &&
    current.context?.state === 'running'
  )
    tone(current.context, 660);
  if (event.type === 'stop') await stop(event.id);
  if (event.type === 'cancel' && current?.id === event.id) {
    const old = current;
    current = null;
    let audio;
    try {
      if (event.preserve) old.stream?.getTracks().forEach((track) => track.stop());
      if (event.preserve && old.buffer) audio = old.buffer;
      else if (event.preserve && old.node && old.context?.state !== 'closed') {
        await flush(old);
        audio = encodeWav(old.chunks, old.context.sampleRate);
      }
    } catch {
      // Cancellation must release the microphone even when the final audio flush fails.
      audio = null;
    } finally {
      await release(old);
    }
    if (audio) await api.cancelledAudio(old.id, audio);
  }
  if (event.type === 'status') capsule.status(event.status);
  if (event.type === 'capsuleSettings') capsule.configure(event.settings);
});
