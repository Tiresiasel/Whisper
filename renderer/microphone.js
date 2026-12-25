import { $, t, api, current, prefs, opts, run, toast } from './ui.js';

// Only a user-initiated test opens the local analyser. Discard a late grant after dismissal.
export function microphoneTest() {
  let generation = 0,
    stream,
    context,
    frame = 0,
    select;
  function stop() {
    ++generation;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    stream?.getTracks().forEach((track) => track.stop());
    stream = undefined;
    context?.close().catch(() => {});
    context = undefined;
    if ($('testMic')) {
      $('testMic').textContent = t('Test', '测试');
      $('testMic').setAttribute('aria-pressed', 'false');
      $('micLevel').value = 0;
    }
  }
  async function available() {
    const target = select;
    if (!target?.isConnected) return;
    const devices = (await navigator.mediaDevices?.enumerateDevices().catch(() => [])) || [];
    if (target !== select || !target.isConnected) return;
    const list = [
      ['default', t('Auto-detect', '自动检测')],
      ...devices
        .filter((x) => x.kind === 'audioinput' && x.deviceId && x.deviceId !== 'default' && x.label)
        .map((x) => [x.deviceId, x.label]),
    ];
    if (!list.some(([id]) => id === prefs().micId)) list.push([prefs().micId, t('Unavailable', '不可用')]);
    target.innerHTML = opts(list, prefs().micId);
  }
  async function toggle() {
    if (stream || context) {
      stop();
      return;
    }
    if (current().microphone !== 'granted') {
      await api.permission('microphone');
      return;
    }
    const gen = ++generation;
    const button = $('testMic'),
      meter = $('micLevel');
    button.disabled = true;
    try {
      const id = prefs().micId;
      const source = await navigator.mediaDevices.getUserMedia({
        audio: id === 'default' ? true : { deviceId: { exact: id } },
        video: false,
      });
      if (gen !== generation || !button.isConnected) {
        source.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = source;
      context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      context.createMediaStreamSource(stream).connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      const until = performance.now() + 10000;
      function tick() {
        if (gen !== generation) return;
        if (!meter.isConnected || performance.now() > until) {
          stop();
          return;
        }
        analyser.getFloatTimeDomainData(samples);
        meter.value = Math.min(1, Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length) * 5);
        frame = requestAnimationFrame(tick);
      }
      button.textContent = t('Stop', '停止');
      button.setAttribute('aria-pressed', 'true');
      tick();
    } catch {
      if (gen === generation) {
        stop();
        toast(t('Microphone unavailable', '麦克风不可用'));
      }
    } finally {
      button.disabled = false;
    }
  }
  window.addEventListener('blur', stop);
  navigator.mediaDevices?.addEventListener('devicechange', available);
  return {
    attach() {
      select = $('micId');
      available();
      $('testMic').onclick = () => run(toggle);
    },
    stop,
  };
}
