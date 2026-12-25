// The second decoder runs offline, in a separate native process so that it
// cannot hold up the shortcut listener or a paste. It never sees the target.
import { spawn } from 'node:child_process';
import { looksPrivate, plainWords } from './lexicon.mjs';
import { syllables } from './phonetics.mjs';

export function reviewEnabled(settings, mode) {
  return (
    mode === 'dictate' &&
    settings.mandarinReview === true &&
    (settings.language ? settings.language === 'zh' : settings.mixedLanguage === true)
  );
}

// The caller has already validated the WAV. Never await this task. Reading
// the snapshot consumes it, even if the local analyzer is still starting up.
export function startReview({ executable, audio, signal, spawnImpl = spawn }) {
  const pcm = audio.subarray(44);
  if (signal.aborted || pcm.length < 3200 || pcm.length > 30 * 32000 || pcm.length % 2) return;
  let child,
    deadline,
    result,
    ended = false;
  const dispose = () => {
    ended = true;
    result = undefined;
    signal.removeEventListener('abort', dispose);
    clearTimeout(deadline);
    if (child && child.exitCode === null && !child.killed) child.kill();
  };
  // Queue after the normal ASR commit. Only the recording travels down the pipe.
  setImmediate(() => {
    if (ended || signal.aborted) return;
    try {
      const { HOME, LANG, TMPDIR } = process.env;
      child = spawnImpl(executable, ['--review-zh'], {
        stdio: ['pipe', 'pipe', 'ignore'],
        env: { HOME, LANG, TMPDIR },
      });
      let json = '';
      signal.addEventListener('abort', dispose, { once: true });
      deadline = setTimeout(dispose, 2500);
      child.on('error', dispose);
      child.stdin.on('error', dispose);
      child.stdout.on('error', dispose);
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (data) => {
        if (ended) return;
        json += data;
        if (json.length > 48000) dispose();
      });
      child.once('close', (code) => {
        clearTimeout(deadline);
        if (ended || code !== 0 || !json) return;
        try {
          result = JSON.parse(json);
        } catch {
          /* Ignore an incomplete local response. */
        }
      });
      child.stdin.end(pcm);
    } catch {
      dispose();
    }
  });
  return {
    take() {
      const snapshot = result;
      dispose();
      return snapshot;
    },
    dispose,
  };
}

const han = /^[\u3400-\u9fff]+$/u;
const strip = (text) => text.replace(/[\s，、。！？,!?；;]/gu, '');
const mean = (items) => items.reduce((a, b) => a + b, 0) / items.length;

function localSpeech(parts) {
  if (!Array.isArray(parts) || !parts.length || parts.length > 800) return;
  let text = '';
  const scores = [];
  for (const part of parts) {
    if (
      !part ||
      typeof part.text !== 'string' ||
      part.text.length > 256 ||
      !Number.isFinite(part.confidence) ||
      part.confidence < 0 ||
      part.confidence > 1
    )
      return;
    const word = part.text.replace(/\s+/gu, '');
    text += word;
    if (text.length > 1200) return;
    for (let i = 0; i < word.length; i++) scores.push(part.confidence);
  }
  if (looksPrivate(text) || plainWords(text) !== text) return;
  return { text, scores };
}

// Suppress automatic insertion only when a very short recording ends in loud
// speech AND the local decoder is unsure AND no two adjacent Hanzi agree.
function unclearCutoff(audio, raw, { text, scores }) {
  if (audio.length > 44 + 1.8 * 32000 || audio.length < 44 + 640) return false;
  const a = strip(raw),
    b = strip(text);
  if (
    a.length < 3 ||
    b.length < 3 ||
    !han.test(a) ||
    !han.test(b) ||
    mean(scores.slice(0, 3)) >= 0.38 ||
    mean(scores) >= 0.55
  )
    return false;
  for (let i = 1; i < a.length; i++) if (b.includes(a.slice(i - 1, i + 1))) return false;
  let energy = 0;
  for (let i = audio.length - 640; i < audio.length; i += 2) energy += (audio.readInt16LE(i) / 32768) ** 2;
  return energy / 320 > 0.004; // RMS above -24 dBFS over the last 20 ms.
}

function nearSounds(a, b, limit = 0.37, weak = false) {
  if (!a || !b || a === b || Math.abs(a.length - b.length) > 2) return false;
  // Only collapse close nasal finals if the primary decoder itself was unsure.
  const key = (s) =>
    syllables(s)
      .map((p) => (weak ? p.replace(/i(?:an|ng)$/u, 'in') : p))
      .join('');
  const x = key(a),
    y = key(b);
  if (!x || !y || !x.startsWith(y[0])) return false;
  let row = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const next = [i];
    for (let j = 1; j <= y.length; j++)
      next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + Number(x[i - 1] !== y[j - 1])));
    row = next;
  }
  return row[y.length] <= Math.max(x.length, y.length) * limit;
}

// Two independent, unique anchors must bracket the disputed words in both
// the raw and cleaned speech. Never infer missing words from a prompt.
function gap(text, left, right) {
  const before = text.indexOf(left),
    after = text.indexOf(right);
  if (
    before < 0 ||
    after < before + left.length ||
    before !== text.lastIndexOf(left) ||
    after !== text.lastIndexOf(right) ||
    after - before > 19
  )
    return;
  const start = before + left.length,
    heard = text.slice(start, after);
  if (/^[\u3400-\u9fff，,？?。 ]{0,15}$/u.test(heard)) return { start, end: after, heard };
}

const protectedMeaning = /[不没未无别非勿莫禁止否零〇二三四五六七八九十百千万亿两]/u;
// A missing causative can turn a negative into a new instruction when the
// proofreader inserts a comma before the addressee. Never add a negation.
function repairCausative(text, raw, local, evidence) {
  for (const match of local.text.matchAll(
    /([\u3400-\u9fff]{2}没)(有?)([让叫请])([你我他她][\u3400-\u9fff]{2})/gu,
  )) {
    const [, left, auxiliary, verb, right] = match;
    const index = match.index + left.length + auxiliary.length;
    if (local.scores[index] < 0.85 || mean(local.scores.slice(index - 1, index + 4)) < 0.92) continue;
    const src = gap(raw, left, right),
      out = gap(text, left, right);
    if (
      !src ||
      !out ||
      !/^(?:有|有?[让叫请])?$/u.test(src.heard) ||
      (/[让叫请]/u.test(src.heard) && !src.heard.includes(verb)) ||
      !/^有?[，, ]?$/u.test(out.heard)
    )
      continue;
    evidence?.push('没' + verb + right[0]);
    return text.slice(0, out.start) + auxiliary + verb + text.slice(out.end);
  }
  return text;
}
function repairQuestion(text, raw, local, evidence) {
  // Check short, fast question-to-question transitions, where the final
  // particle and the following pronoun can be decoded as part of a noun.
  for (const match of local.text.matchAll(
    /[吗呢吧嘛][？?](?:我|你|他|她|它|咱)(?:们)?(?:怎么|为什么|哪|是不是|到底|难道|能不能|可不可以)/gu,
  )) {
    const end = match.index + match[0].length;
    const right = local.text.slice(end, end + 3);
    if (right.length !== 3 || !han.test(right)) continue;
    for (let n = 1; n <= 5; n++) {
      const start = match.index - n;
      if (start < 3) break;
      const left = local.text.slice(start - 3, start);
      const phrase = local.text.slice(start, end);
      if (!han.test(left) || !han.test(strip(phrase)) || protectedMeaning.test(phrase)) continue;
      const scores = local.scores.slice(start, end);
      if (Math.min(...scores) < 0.85 || mean(scores) < 0.94) continue;
      const src = gap(raw, left, right),
        out = gap(text, left, right);
      if (!src || !out || protectedMeaning.test(src.heard + out.heard)) continue;
      const target = strip(phrase),
        source = strip(src.heard),
        current = strip(out.heard);
      if (
        [source, current].some((s) => s.split('一').length !== target.split('一').length) ||
        source.includes(match[0].slice(2)) ||
        current === target ||
        !nearSounds(source, target) ||
        (current !== source && !nearSounds(current, target))
      )
        continue;
      evidence?.push(target);
      return text.slice(0, out.start) + phrase.replace('?', '？') + text.slice(out.end);
    }
  }
  return text;
}

// Look for one tightly anchored substitution, never a new clause. For a
// short word we require low primary confidence at the actual disagreement.
// A chain of four or more near-homophones needs two matching syllables.
function repairPhrase(text, raw, local, weakRanges) {
  const stable = /[一第每仅只才要能必须让把请给她他它谁吗呢吧]/u;
  for (let start = 2; start <= local.text.length - 4; start++) {
    const left = local.text.slice(start - 2, start);
    if (!han.test(left) || raw.indexOf(left) < 0 || raw[raw.indexOf(left) + 2] === local.text[start])
      continue;
    for (let size = 2; size <= 7; size++) {
      const end = start + size,
        right = local.text.slice(end, end + 2);
      const phrase = local.text.slice(start, end);
      if (!han.test(phrase) || protectedMeaning.test(phrase) || stable.test(phrase)) break;
      if (right.length < 2 || !han.test(right)) continue;
      const src = gap(raw, left, right),
        out = gap(text, left, right);
      if (!src || !out || /[。？?]/u.test(src.heard + out.heard)) continue;
      const source = strip(src.heard),
        current = strip(out.heard);
      if (
        source !== current ||
        !source ||
        source.length > 7 ||
        protectedMeaning.test(source) ||
        stable.test(source) ||
        source[0] === phrase[0] ||
        source.at(-1) === phrase.at(-1)
      )
        continue;
      const a = source.replace(/的$/u, ''),
        b = phrase.replace(/的$/u, '');
      if (a === b || b.length < 2) continue;
      const weak = weakRanges.some(([i, j]) => i < src.end && j > src.start);
      const scores = local.scores.slice(start, end);
      // A short noun or verb may have lost its second syllable. Require
      // the following particle, an additional matching character, and two
      // adjacent low-confidence tokens in the original audio recognition.
      const dropped =
        a.length === 1 &&
        b.length === 2 &&
        right.startsWith('的') &&
        raw.slice(src.end, src.end + 3) === local.text.slice(end, end + 3) &&
        weakRanges.some(([i, j]) => i === src.end && j > i);
      if (a.length !== b.length && !dropped) continue;
      if (weak) {
        if (Math.min(...scores) < 0.9 || mean(scores) < 0.95 || !nearSounds(a, b, dropped ? 0.4 : 0.34, true))
          continue;
      } else {
        if (a.length < 4 || Math.min(...scores) < 0.8 || mean(scores) < 0.9 || !nearSounds(a, b, 0.24))
          continue;
        const other = syllables(b);
        if (syllables(a).filter((sound, i) => sound === other[i]).length < 2) continue;
      }
      return text.slice(0, out.start) + phrase + text.slice(out.end);
    }
  }
  return text;
}

export function reviewDictation({ text, raw, parts, audio, weakRanges = [], organized = false }) {
  const keep = { text, uncertain: false };
  if (
    !parts ||
    !text ||
    !raw ||
    text.length > 1200 ||
    raw.length > 1200 ||
    looksPrivate(raw) ||
    looksPrivate(text) ||
    plainWords(raw) !== raw ||
    plainWords(text) !== text
  )
    return keep;
  const local = localSpeech(parts);
  if (!local) return keep;
  if (unclearCutoff(audio, raw, local)) return { text, uncertain: true };
  const question = repairQuestion(text, raw, local);
  let withVerb = repairCausative(question, raw, local);
  if (organized && text !== raw) {
    // Reordering can remove the anchor words before a repair is considered.
    // Recheck only the high-confidence transitions and negated causatives
    // against the original audio transcript. Do not send these to the editor.
    const evidence = [];
    const direct = repairCausative(repairQuestion(raw, raw, local, evidence), raw, local, evidence);
    const edited = strip(withVerb).replace(/没有(?=[让叫请])/gu, '没');
    if (evidence.some((phrase) => !edited.includes(phrase))) withVerb = direct;
  }
  return { text: repairPhrase(withVerb, raw, local, weakRanges), uncertain: false };
}
