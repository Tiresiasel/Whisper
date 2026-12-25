import { clamp, mix, smooth, response, profilesAt } from './waveform.mjs';
import { RELEASE_MS, COMMIT_MS, UNDO_MS } from './motion.mjs';
const waiting = new Set(['stop', 'transcribe', 'refine', 'commit', 'retry']);

// Logical sizes in macOS points, independent of device scale. The pixels outside
// these caustics are untouched. No screenshot, page fill or wallpaper is used.
export const WIDTH = 384,
  HEIGHT = 105,
  FLOOR = 90,
  DOT_GAP = 13;
const cool = [
  [88, 157, 244],
  [122, 183, 255],
  [184, 211, 255],
  [215, 211, 255],
  [215, 182, 242],
  [255, 211, 186],
  [255, 211, 184],
];
const blueInk = [
  [29, 98, 191],
  [39, 132, 227],
  [40, 120, 232],
  [104, 82, 204],
  [136, 89, 198],
  [209, 117, 95],
  [216, 121, 77],
];
const loc = [0, 0.22, 0.4, 0.5, 0.6, 0.76, 1];
const white = [253, 253, 255];
const color = (c, a) => 'rgba(' + c.map(Math.round).join(',') + ',' + clamp(a) + ')';
const lighten = (c, f) => c.map((v, i) => mix(v, white[i], f));
function beam(ctx, start, w, palette, alpha, whiten = 0) {
  const g = ctx.createLinearGradient(start, 0, start + w, 0);
  for (let i = 0; i < loc.length; i++)
    g.addColorStop(loc[i], color(lighten(palette[i], whiten), alpha[i] ?? alpha));
  return g;
}
function glint(ctx, x, y, rx, ry, c, a) {
  if (rx < 0.01 || ry < 0.01 || a < 0.002) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(rx, ry);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  g.addColorStop(0, color(c, a));
  g.addColorStop(0.36, color(c, a * 0.54));
  g.addColorStop(1, color(c, 0));
  ctx.fillStyle = g;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}
const still = { span: 0, alpha: 0, height: 0 };
const resting = { span: 0.52, alpha: 0.68, height: 0.08 };
const answer = { span: 0.91, alpha: 0.9, height: 0.24 };
function form(phase, volume) {
  if (phase === 'live') return { span: 0.95 + volume * 0.05, alpha: 1, height: 0.035 + volume };
  if (waiting.has(phase)) return { span: 0.43, alpha: 0.86, height: 0 };
  if (phase === 'answer') return answer;
  if (phase === 'idle') return { ...resting, span: 0.66 };
  if (phase === 'guide') return { ...resting, span: 0.82 };
  if (phase === 'undo') return { ...resting, span: 0.62 };
  if (phase === 'hidden') return still;
  return resting;
}
export function geometry(s, m) {
  const paused = m.reduced;
  const volume = clamp(m.level * 0.63 + m.trail * 0.37);
  const v = paused ? 0.18 : volume;
  const current = form(s.phase, v);
  const from = form(s.prev, v);
  const frame = s.local;
  const blend = paused ? 1 : smooth(frame / (s.phase === 'stop' ? RELEASE_MS : s.speak ? 155 : 235));
  const out = {};
  for (const k of ['alpha', 'height', 'span']) out[k] = mix(from[k], current[k], blend);
  if (s.phase === 'stop' && !paused) {
    // Settle vertically, hold one full line, then draw its ends inward.
    out.span = mix(from.span, 0.43, smooth((frame - 410) / 490));
    out.alpha = 1 - 0.14 * smooth((frame - 410) / 490);
    out.height = 0;
  }
  if (s.phase === 'commit' && !paused) {
    out.span = 0.43 * (1 - smooth(frame / COMMIT_MS));
    out.alpha = 0.86 * (1 - smooth(frame / COMMIT_MS));
  }
  if (s.prev === 'commit' && !paused) {
    out.span = current.span * blend;
    out.alpha = current.alpha * blend;
  }
  if (s.phase === 'undo') out.span *= 1 - 0.79 * smooth(s.undoTime / UNDO_MS);
  out.lift1 = out.height * 21;
  out.lift2 = out.height * 20.2;
  out.x1 = -0.22;
  out.x2 = 0.22;
  out.hot = clamp(0.68 * out.height + 0.28 * (m.trail * 0.72 + m.level * 0.28));
  return out;
}
// The lights appear above the settled line only after both ends have drawn in.
export function recognitionDots(s, m) {
  if (s.phase !== 'transcribe') return [];
  const alpha = m.reduced ? 1 : smooth(s.local / 120);
  if (alpha <= 0) return [];
  return [-1, 0, 1].map((i) => {
    const k = m.reduced ? 0.68 : 0.2 + 0.8 * (0.5 + 0.5 * Math.cos(s.t * 0.0065 - 2.19 * i)) ** 2.6;
    return { dx: i * 9, radius: 1.09 + 0.38 * k, light: k * alpha };
  });
}
function curve(cx, h, rad, start, half, base) {
  const line = new Path2D();
  const at = (u) => Math.max(0, Math.cos((clamp((u - cx) / rad, -1, 1) * Math.PI) / 2)) ** 3.3;
  for (let j = 0; j <= 116; j++) {
    const u = j / 58 - 1;
    const x = start + half * (1 + u),
      y = base - h * at(u);
    if (!j) line.moveTo(x, y);
    else line.lineTo(x, y);
  }
  const fill = new Path2D(line);
  fill.lineTo(start + half * 2, base);
  fill.lineTo(start, base);
  fill.closePath();
  return { line, fill, at };
}
function stroke(ctx, path, width, style, alpha = 1) {
  ctx.globalAlpha = alpha;
  ctx.lineWidth = width;
  ctx.strokeStyle = style;
  ctx.stroke(path);
  ctx.globalAlpha = 1;
}
function contour(field, x0, half, base) {
  const line = new Path2D(),
    points = [];
  const n = 168;
  for (let i = 0; i <= n; i++) {
    const u = (i * 2) / n - 1,
      h = field(u),
      x = x0 + half * (1 + u),
      y = base - h;
    if (i === 0) line.moveTo(x, y);
    else line.lineTo(x, y);
    points.push(h);
  }
  const fill = new Path2D(line);
  fill.lineTo(x0 + 2 * half, base);
  fill.lineTo(x0, base);
  fill.closePath();
  return { line, fill, points, n };
}
const lit = [
  [
    [46, 148, 255],
    [72, 165, 255],
    [111, 196, 255],
    [157, 181, 255],
    [198, 162, 255],
    [254, 196, 207],
    [255, 203, 178],
  ],
  [
    [97, 160, 250],
    [94, 163, 253],
    [127, 168, 255],
    [195, 182, 255],
    [237, 178, 246],
    [255, 187, 152],
    [255, 212, 170],
  ],
];
function waves(ctx, q, s, m, dark, half, x, base, palette) {
  const v = response(s, m),
    size = half * 2,
    start = x - half;
  const sheets = profilesAt(v, s.mode).map((f) => contour(f, start, half, base));
  const a = q.alpha,
    bright = v.hot;
  // Only light attached to the sound. There is no background layer.
  for (const j of [1, 0]) {
    const sheet = sheets[j],
      color = dark ? palette : lit[j];
    const coverage = [0.97, 0.93][j];
    const edge = beam(ctx, start, size, color, [0, 0.66, 0.98, 1, 0.98, 0.71, 0], dark ? 0.01 : 0.43);
    const inner = beam(ctx, start, size, color, [0, 0.55, 0.87, 0.96, 0.85, 0.58, 0], dark ? 0 : 0.055);
    const opacity = a * coverage * (0.46 + 0.54 * bright);
    // Transparent volume with a pool of light just behind each local maximum.

    for (let k = 2; k < sheet.n - 1; k++) {
      const h = sheet.points[k];
      if (h > sheet.points[k - 1] && h >= sheet.points[k + 1] && h > 4) {
        const cx = start + (size * k) / sheet.n;
        glint(
          ctx,
          cx,
          base - h * 0.67,
          half * 0.31,
          Math.max(6, h * 0.71),
          color[Math.round((k * 6) / sheet.n)],
          opacity * (dark ? 0.065 : 0.102) * smooth((h - 4) / 10),
        );
      }
    }
    ctx.save();
    ctx.clip(sheet.fill);
    ctx.globalAlpha = opacity * (dark ? 0.141 : 0.178);
    ctx.fillStyle = inner;
    ctx.fillRect(start, base - 68, size, 68);
    ctx.globalAlpha = 1;
    for (const [width, w] of [
      [27, 0.041],
      [14, 0.068],
      [7, 0.09],
      [3.3, 0.105],
      [1.5, 0.18],
    ])
      stroke(ctx, sheet.line, width, inner, opacity * w);
    ctx.restore();
    for (const [width, w] of [
      [8, 0.046],
      [3, 0.1],
      [1.45, 0.13],
      [0.7, 0.78],
    ]) {
      stroke(ctx, sheet.line, width, width > 1 ? inner : edge, opacity * w);
    }
  }
  // Highlights are born at actual intersections and die off as the sheets part.
  const [A, B] = sheets;
  let last = 0;
  for (let k = 1; k < A.n; k++) {
    const diff = A.points[k] - B.points[k];
    if (diff * last < 0 && A.points[k] > 3) {
      const f = last / (last - diff),
        height = mix(A.points[k - 1], A.points[k], f);
      const cx = start + (size * (k - 1 + f)) / A.n;
      const a0 = a * smooth(height / 13) * smooth(Math.abs(diff - last) * 0.95);
      glint(ctx, cx, base - height, 12, 3.2, dark ? palette[3] : [202, 216, 255], 0.23 * a0);
      glint(ctx, cx, base - height, 3.2, 1.32, dark ? palette[3] : white, 0.46 * a0);
    }
    last = diff;
  }
}

export function paint(canvas, s, m, ink, dpr = 2) {
  const logicalHeight = HEIGHT;
  const w = Math.round(WIDTH * dpr),
    h = Math.round(logicalHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) return;
  ctx.setTransform(w / WIDTH, 0, 0, h / logicalHeight, 0, 0);
  ctx.clearRect(0, 0, WIDTH, logicalHeight);
  const q = geometry(s, m),
    dark = ink === 'dark';
  const half = 181 * q.span,
    x = WIDTH / 2,
    start = x - half,
    base = FLOOR;
  const palette = dark ? blueInk : cool;
  let a = q.alpha;
  if (half > 0.5 && a > 0.003) {
    ctx.save();
    ctx.globalCompositeOperation = dark ? 'source-over' : 'lighter';
    const v = clamp(q.hot);
    const edgeLow = beam(
      ctx,
      start,
      half * 2,
      palette,
      [0, 0.12, 0.47, 0.72, 0.52, 0.17, 0],
      dark ? 0.05 : 0.48,
    );
    const edge = beam(ctx, start, half * 2, palette, [0, 0.46, 0.88, 1, 0.89, 0.55, 0], dark ? 0.02 : 0.53);
    const floor = new Path2D();
    floor.moveTo(start, base);
    floor.lineTo(start + 2 * half, base);
    // An extremely thin floor remains visible in quiet moments.
    if (!s.speak || q.hot < 0.07) stroke(ctx, floor, 2.5, edgeLow, a * 0.045);
    const stop = s.phase === 'stop';
    const merge = stop && !m.reduced ? smooth((s.local - 170) / 130) : 1;
    const rule = waiting.has(s.phase);
    const silver = beam(
      ctx,
      start,
      half * 2,
      palette,
      [0, 0.24, 0.64, 0.9, 0.64, 0.24, 0],
      dark ? 0.16 : 0.84,
    );
    stroke(
      ctx,
      floor,
      rule ? 0.86 : 0.64,
      rule ? silver : edge,
      a * (rule ? 0.86 * merge : s.speak ? 0.12 : 0.6),
    );
    if (!m.reduced && (s.speak || (stop && merge < 1))) {
      waves(ctx, stop ? { ...q, alpha: q.alpha * (1 - merge) } : q, s, m, dark, half, x, base, palette);
    } else if (q.height > 0.004 && !rule) {
      const left = curve(q.x1, q.lift1, 0.77, start, half, base);
      const right = curve(q.x2, q.lift2, 0.77, start, half, base);
      const interior = beam(ctx, start, half * 2, palette, [0, 0.26, 0.52, 0.54, 0.5, 0.31, 0], 0);
      glint(
        ctx,
        x - half * 0.23,
        base - 3.8 * v,
        half * 0.6,
        6 + v * 19,
        palette[1],
        a * (0.038 + v * 0.135),
      );
      glint(
        ctx,
        x + half * 0.22,
        base - 3.8 * v,
        half * 0.56,
        6 + v * 17,
        palette[4],
        a * (0.032 + v * 0.13),
      );
      glint(ctx, x + half * 0.43, base - 3 * v, half * 0.32, 5 + v * 10, palette[5], a * 0.09 * v);
      for (const [i, sheet] of [left, right].entries()) {
        const bias = i ? 1 : -1;
        ctx.save();
        ctx.clip(sheet.fill);
        ctx.globalAlpha = a * (0.24 + v * 0.22);
        ctx.fillStyle = interior;
        ctx.fillRect(start, base - 31, 2 * half, 31);
        ctx.globalAlpha = 1;
        glint(
          ctx,
          x + bias * half * 0.28,
          base + 1,
          half * 0.46,
          2 + v * 14,
          palette[i ? 5 : 1],
          a * (0.1 + 0.22 * v),
        );
        // The inner sheen is progressively thinner at the actual moving edge.
        for (const [width, alpha] of [
          [14, 0.075],
          [8, 0.09],
          [4, 0.15],
          [1.8, 0.21],
        ]) {
          stroke(ctx, sheet.line, width, interior, a * alpha);
        }
        ctx.restore();
        for (const [size, weight] of [
          [6, 0.06],
          [2.4, 0.16],
          [0.72, 0.8],
        ])
          stroke(ctx, sheet.line, size, size < 1 ? edge : edgeLow, a * weight * clamp(q.height * 5));
      }
      // Locate the real intersection; a small highlight travels along it, not on a timer.
      let lo = q.x1,
        hi = q.x2;
      for (let j = 0; j < 9; j++) {
        const u = (lo + hi) / 2;
        if (q.lift1 * left.at(u) > q.lift2 * right.at(u)) lo = u;
        else hi = u;
      }
      const xx = x + half * lo,
        yy = base - q.lift1 * left.at(lo);
      glint(ctx, xx, yy, half * 0.155, 2 + v * 4, dark ? palette[3] : [223, 235, 255], a * (0.06 + 0.22 * v));
      glint(ctx, xx, yy, 5 + v * 5, 1.2, dark ? palette[3] : white, 0.47 * a * v);
    }
    ctx.restore();
  }
  if (s.phase === 'transcribe') {
    const col = dark ? [41, 60, 105] : [247, 250, 255];
    const ay = base - DOT_GAP;
    ctx.save();
    for (const { dx, radius, light } of recognitionDots(s, m)) {
      const ax = x + dx;
      glint(ctx, ax, ay, 7, 7, dark ? [80, 120, 210] : [165, 196, 255], 0.48 * light);
      ctx.fillStyle = color(col, light);
      ctx.beginPath();
      ctx.arc(ax, ay, radius, 0, 2 * Math.PI);
      ctx.fill();
    }
    ctx.restore();
  }
  return q;
}
