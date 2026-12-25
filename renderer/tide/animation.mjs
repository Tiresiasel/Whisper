import { paint } from './draw.mjs';
import { measure, filterLevels } from './waveform.mjs';
import { COMMIT_MS, UNDO_MS, createTimeline } from './motion.mjs';

export function createAnimation(canvas, present) {
  const timeline = createTimeline();
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  const meter = { level: 0, trail: 0, trail2: 0, reduced: reduce.matches };
  let sampleLevel = 0,
    analyser = null,
    buffer,
    previous = 0,
    raf = 0,
    countdown;
  let lastScene = '',
    lastCount = -1;

  function reset() {
    meter.level = meter.trail = meter.trail2 = sampleLevel = previous = 0;
  }

  function refresh(force = false) {
    cancelAnimationFrame(raf);
    clearTimeout(countdown);
    // An IPC event can arrive between the compositor timestamp and this callback.
    const now = performance.now();
    meter.reduced = reduce.matches;
    const s = timeline.frame(now, meter.reduced);
    if (s.speak && !meter.reduced) {
      if (analyser) {
        analyser.getFloatTimeDomainData(buffer);
        sampleLevel = measure(buffer);
      }
      filterLevels(meter, sampleLevel, previous ? Math.min(64, now - previous) : 16);
      previous = now;
    }
    const count = Math.ceil(Math.max(0, UNDO_MS - s.undoTime) / 1000);
    const scene = s.phase === 'stop' && s.local >= 200 ? 'gather' : s.phase;
    if (force === true || scene !== lastScene || (s.phase === 'undo' && count !== lastCount)) {
      lastScene = scene;
      lastCount = count;
      present(scene, count);
    }
    canvas.hidden = s.phase === 'hidden';
    if (canvas.hidden) return;
    paint(canvas, s, meter, dark.matches ? 'light' : 'dark', window.devicePixelRatio || 1);
    // Release the compositor completely between interactions. A reduced-motion
    // countdown only needs to wake at whole seconds.
    const undo = s.phase === 'undo' && count > 0;
    if (
      !meter.reduced &&
      (s.speak ||
        s.phase === 'stop' ||
        s.phase === 'transcribe' ||
        undo ||
        s.local < (s.phase === 'commit' ? COMMIT_MS : 235))
    )
      raf = requestAnimationFrame(refresh);
    else if (undo) countdown = setTimeout(refresh, 1000 - (s.undoTime % 1000));
  }

  reduce.addEventListener('change', refresh);
  dark.addEventListener('change', refresh);
  window.addEventListener('resize', refresh);
  return {
    reset,
    status(next) {
      const now = performance.now();
      timeline.set(next, now);
      const frame = timeline.frame(now, reduce.matches);
      if (frame.speak ? lastScene !== 'live' : frame.phase !== 'stop') reset();
      refresh(true);
    },
    // Tap the existing source in parallel. Its output is never connected to
    // speakers and never goes back into the audio sent to the recognizer.
    connect(context, source) {
      if (!context.createAnalyser) return;
      const node = context.createAnalyser();
      node.fftSize = 1024;
      source.connect(node);
      analyser = node;
      buffer = new Float32Array(node.fftSize);
      return () => {
        if (analyser === node) {
          analyser = null;
          buffer = null;
        }
      };
    },
    samples(chunk) {
      if (!analyser && lastScene === 'live') sampleLevel = measure(chunk);
    },
  };
}
