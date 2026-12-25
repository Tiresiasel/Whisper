// Tide, in logical display points. Only audio levels enter this renderer.
// Centres stay fixed. Each ridge rises and relaxes on its own envelope.
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const mix = (a, b, t) => a + (b - a) * t;
export function smooth(v) {
  const t = clamp(v);
  return t * t * (3 - 2 * t);
}
const bell = (x, w = 1) => Math.exp((-0.5 * x * x) / (w * w));
const sites = [
  [-0.68, -0.3, 0.012, 0.35],
  [-0.485, -0.147, 0.189, 0.525],
];
// Excitation times are intentionally nonsequential. The middle launches first,
// its shoulders bloom in tandem, and the centre lifts again between their crests.
const entrances = [
  [0.52, 0.27, 0.176, 0.308],
  [0.68, 0.38, 0.78, 0.39],
];
const power = [
  [0.47, 0.87, 1.03, 0.8],
  [0.78, 0.92, 0.87, 0.68],
];
const spread = [
  [0.124, 0.14, 0.15, 0.148],
  [0.128, 0.175, 0.127, 0.146],
];
const lag = [
  [180, 45, 0, 100],
  [195, 140, 20, 125],
];
const bias = [
  [3.8, 0.24, 1.62, 4.8],
  [1.14, 5.61, 0.22, 4.53],
];
const stiffness = [
  [1.33, 1.02, 1.46, 1.19],
  [1.29, 0.86, 1.43, 1.15],
];
const TAU = Math.PI * 2;

export const selectedWave = Object.freeze({
  shape: 'cosine',
  count: 4,
  height: 50,
  width: 100,
  sharpness: 101,
  valley: 2,
  spacing: 100,
  offset: 0,
  secondary: 100,
  speed: 85,
  variation: 100,
  delay: 100,
  interaction: 50,
  opening: 100,
  bounce: 100,
  sensitivity: 100,
});

// The meter is separate from the recorder's PCM and WAV pipelines.
export function measure(samples) {
  if (!samples?.length) return 0;
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  const db = 10 * Math.log10(sum / samples.length + 1e-10);
  return clamp((db + 57) / 40) ** 1.35;
}

export function filterLevels(m, now, dt) {
  m.level = mix(m.level, now, 1 - Math.exp(-dt / (now > m.level ? 42 : 185)));
  m.trail += (m.level - m.trail) * (1 - Math.exp(-dt / 97));
  m.trail2 += (m.trail - m.trail2) * (1 - Math.exp(-dt / 147));
}

export function response(s, m) {
  const age = s.age / 1000;
  const fade = s.phase === 'stop' ? 1 - smooth(s.local / 300) : 1;
  const { level, trail: echo, trail2: second } = m;
  const attack = clamp((level - second) * 1.9);
  const gain = clamp(0.52 * level + 0.32 * echo + 0.16 * second) ** 0.67;
  const kick = smooth(age / 0.158) * (1 - smooth((age - 0.7) / 0.74));
  return {
    strength: 0.75,
    age,
    fade,
    attack,
    hot: clamp(Math.max(kick, gain) * fade),
    sample: (delay) =>
      delay < 100 ? mix(level, echo, delay / 100) : mix(echo, second, clamp((delay - 100) / 140)),
  };
}

function nodes(j, r, mode) {
  const c = selectedWave,
    age = r.age,
    count = c.count;
  const modeSeed = mode === 'ask' ? 0.44 : mode === 'translate' ? 0.9 : 0;
  const weights = sites[j].map((_, i) => {
    const phi = bias[j][i] + modeSeed;
    const dt = age - entrances[j][i];
    const pressure = clamp(r.sample((lag[j][i] * c.delay) / 100)) ** 0.67;
    const impulse =
      bell(dt, 0.084 + 0.027 * j) +
      ((0.38 * c.bounce) / 100) * bell(dt - 0.335 - 0.072 * Math.cos(phi), 0.106);
    const lift = (impulse * smooth(age / 0.161) * c.opening) / 100;
    const p = (TAU * stiffness[j][i] * age * c.speed) / 100 + phi;
    const resonator =
      0.48 + ((0.32 * Math.sin(p) + 0.2 * Math.sin(p * 1.71 + phi * 2.39)) * c.variation) / 100;
    const voice =
      (Math.max(0, pressure * (0.23 + resonator * 0.98) + 0.14 * r.attack * (Math.cos(phi) * 0.5 + 0.5)) *
        c.sensitivity) /
      100;
    const drive = Math.min(1.11, Math.max(lift, voice) + 0.14 * Math.min(lift, voice));
    return { drive, phi, p };
  });
  return weights.map(({ drive, phi, p }, i) => {
    const near = (weights[i - 1]?.drive || 0) + (weights[i + 1]?.drive || 0);
    const far = weights[count - 1 - i].drive;
    const raw =
      power[j][i] *
      (0.62 + 41 * r.strength * (0.9 * drive + ((0.056 * near + 0.035 * far) * c.interaction) / 100));
    const h = r.fade * raw * (1 - 0.2 * smooth((raw - 10) / 18));
    const width =
      spread[j][i] * (1.04 - 0.23 * drive + (0.072 * Math.cos(p * 0.84 + phi) * c.variation) / 100);
    return {
      x: (sites[j][i] * c.spacing) / 100 + (j ? c.offset / 100 : 0),
      h: ((h * c.height) / 100) * (j ? c.secondary / 100 : 1),
      width: (width * c.width) / 100,
    };
  });
}

const halfZ = Math.sqrt(2 * Math.LN2);
function sheetField(j, r, mode) {
  const c = selectedWave,
    points = nodes(j, r, mode);
  const low =
    ((r.fade *
      (0.4 + 2.7 * r.hot) *
      (0.73 + 0.27 * Math.sin(((r.age * c.speed) / 100) * (3.9 + j) + j * 2)) *
      c.height) /
      100) *
    (j ? c.secondary / 100 : 1);
  return function height(x) {
    // Cosine bells have compact support. Combine their squares before taking
    // the root to preserve valleys without clipping the tops.
    let sum = 0;
    for (const node of points) {
      const u = (Math.abs((x - node.x) / node.width) / halfZ) ** (100 / c.sharpness);
      if (u >= 2) continue;
      const v = node.h * Math.cos(Math.PI * 0.25 * u) ** 2;
      sum += v * v;
    }
    return (Math.sqrt(sum) + low * bell(x, 0.53)) * smooth((1 - Math.abs(x)) / 0.28);
  };
}
export function profilesAt(r, mode) {
  return [sheetField(0, r, mode), sheetField(1, r, mode)];
}
