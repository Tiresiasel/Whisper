import { changedWords, isFactChange } from './corrections.mjs';
import { bounded, looksPrivate, plainWords, safeExcerpt } from './lexicon.mjs';
import { plausibleName, syllables } from './phonetics.mjs';
import { permittedApps } from './visible-words.mjs';
import { isCommonWord, wordID } from './vocabulary.mjs';

const han = /^[\u3400-\u9fff]{1,8}$/u;
const latin = /^(?:[a-z]+(?:[ -][a-z]+){0,2}|[a-z](?: [a-z]){1,7})$/i;
const facts =
  /[零〇一二两三四五六七八九十百千万亿无非没禁勿]|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|zero|without|stop)\b/iu;
const protectedText = /[<>\x60@/\\\p{Cf}]|[\w-]\.[a-z]{2,}/iu;
const fold = (s) => s.normalize('NFKC').toLowerCase();
const sound = (s) => syllables(s).join('.');
function find(text, key) {
  for (let i = text.indexOf(key); i !== -1; i = text.indexOf(key, i + 1))
    if (bounded(text, i, i + key.length)) return i;
  return -1;
}

function nearSpelling(first, second) {
  if (first === second) return true;
  if (Math.min(first.length, second.length) < 5 || Math.abs(first.length - second.length) > 1) return false;
  let i = 0;
  while (first[i] === second[i]) i++;
  return (
    first.slice(i + Number(first.length >= second.length)) ===
    second.slice(i + Number(second.length >= first.length))
  );
}

// Only a user edit can supply a spelling. Never derive a pair from the
// difference between an ASR transcript and an automatically polished result.
function spelling(before, after) {
  if (before === after || Math.abs(before.length - after.length) > 32) return;
  // Segment just the neighbourhood of a short edit, even in long paragraphs.
  let prefix = 0,
    suffix = 0;
  const limit = Math.min(before.length, after.length);
  while (prefix < limit && before[prefix] === after[prefix]) prefix++;
  if (prefix === limit) return;
  while (suffix < limit - prefix && before.at(-1 - suffix) === after.at(-1 - suffix)) suffix++;
  if (limit - prefix - suffix > 32) return;
  const crop = (s) => s.slice(Math.max(0, prefix - 32), s.length - Math.max(0, suffix - 32));
  before = crop(before);
  after = crop(after);
  const { a, start, end, original, replacement } = changedWords(before, after);
  let heard = original.trim(),
    term = replacement.trim();
  if (!heard || !term || heard === term) return;
  // The segmenter often splits a surname from its given name.
  if (han.test(heard) && han.test(term)) {
    const left = a[start - 1],
      right = a[a.length - end];
    if (left?.length === 1 && han.test(left) && plausibleName(before, left + heard, left + term)) {
      heard = left + heard;
      term = left + term;
    } else if (heard.length === 1 && term.length === 1) {
      if (right?.length === 1 && han.test(right)) {
        heard += right;
        term += right;
      } else if (left?.length === 1 && han.test(left)) {
        heard = left + heard;
        term = left + term;
      }
    }
  }
  for (const part of [heard, term]) {
    if (
      part.length < 2 ||
      part.length > 32 ||
      (!han.test(part) && !latin.test(part)) ||
      facts.test(part) ||
      isFactChange(part) ||
      looksPrivate(part) ||
      isCommonWord(fold(part))
    )
      return;
  }
  let needsRepeat = false;
  if (han.test(heard) && han.test(term)) {
    if (sound(heard) !== sound(term)) return;
  } else {
    const compact = (s) => fold(s).replace(/[ -]/g, '');
    // Allow orthography, a small typo, or a distinctive product/acronym.
    // An arbitrary prose substitution is not a pronunciation hint.
    needsRepeat = !nearSpelling(compact(heard), compact(term));
    if (
      needsRepeat &&
      !/[a-z][A-Z]|^[A-Z]{2,10}$/.test(term) &&
      !(han.test(heard) && /^[A-Z][a-z]{3,}$/.test(term))
    )
      return;
  }
  return { heard, term, needsRepeat };
}

function finalEdit(item, manual, allowed, now) {
  if (item.corrected) {
    if (manual && item.text === manual.corrected) return [manual.original, manual.corrected];
    return;
  }
  if (typeof item.bundleId !== 'string' || !allowed.has(item.bundleId.toLowerCase())) return;
  // Target snapshots all compare to the same inserted span. A later revert,
  // invalid snapshot or manual edit must not resurrect an earlier candidate.
  const last = Array.isArray(item.localEdits) && item.localEdits.at(-1);
  if (last?.source !== 'target' || item.text !== last.before) return;
  const time = Date.parse(last.observedAt);
  if (time >= Date.parse(item.createdAt) && time <= now) return [last.before, last.after];
}

const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
function cues(text, index, length) {
  const nearby =
    text.slice(Math.max(0, index - 60), index) + ' ' + text.slice(index + length, index + length + 60);
  const words = new Set();
  for (const { segment } of segmenter.segment(nearby))
    if (/^[\u3400-\u9fff]{2,}$|^[a-z]{4,}$/i.test(segment) && !isCommonWord(segment)) words.add(segment);
  return words;
}

function pronunciations(text) {
  const runs = [];
  for (const [run] of text.matchAll(/[\u3400-\u9fff]{2,}/gu)) runs.push({ run, key: '.' + sound(run) + '.' });
  return (heard) => {
    const key = '.' + sound(heard) + '.';
    for (const row of runs) {
      const i = row.key.indexOf(key);
      if (i < 0) continue;
      const start = row.key.slice(0, i).split('.').length - 1;
      return row.run.slice(start, start + heard.length);
    }
  };
}

// Return low-scoring candidates too, so the caller can log misses and tune
// the cutoff. No cache survives deletion, permission changes or expiry.
export function matchCorrections(
  text,
  { history = [], examples = [], forgottenWords = [], settings },
  now = Date.now(),
) {
  const days = settings.retentionDays;
  if (
    settings.learnCorrections !== true ||
    !Number.isInteger(days) ||
    days < 0 ||
    !text ||
    looksPrivate(text)
  )
    return [];
  const since = days ? now - days * 86400000 : 0;
  const allowed = new Set(
    settings.recordEdits === true ? permittedApps(settings).map((a) => a.bundleId.toLowerCase()) : [],
  );
  const manual = new Map();
  for (const e of examples.slice(-100)) {
    if (!e?.historyId) continue;
    const first = manual.get(e.historyId);
    manual.set(e.historyId, { original: first?.original ?? e.original, corrected: e.corrected });
  }
  if (!manual.size && !allowed.size) return [];
  const input = text.slice(0, 1600).normalize('NFKC');
  const query = protectedText.test(input) ? plainWords(input) : input;
  const lower = query.toLowerCase();
  const forgotten = new Set(forgottenWords),
    seen = new Set(),
    hits = new Map();
  let homophone,
    budget = 24000;
  for (const item of history.slice(0, 512)) {
    if (budget <= 0 || seen.size >= 100) break;
    if (
      !item?.id ||
      item.mode !== 'dictate' ||
      item.retryOf ||
      item.error ||
      seen.has(item.id) ||
      (item.mandarinReview === 'unclear' && !item.corrected)
    )
      continue;
    const edit = finalEdit(item, manual.get(item.id), allowed, now);
    if (!edit) continue;
    const created = Date.parse(item.createdAt);
    if (!(created >= since && created <= now)) continue;
    seen.add(item.id);
    const [before, after] = edit;
    if (
      [before, after, item.transcript].some(
        (s) => typeof s !== 'string' || !s || s.length > 4000 || !safeExcerpt(s),
      )
    )
      continue;
    budget -= before.length + after.length;
    const pair = spelling(before, after);
    if (!pair) continue;
    const { heard, term, needsRepeat } = pair;
    const raw = fold(item.transcript),
      key = fold(heard);
    const source = find(raw, key);
    if (source < 0 || (forgotten.size && [heard, term].some((s) => forgotten.has(wordID(s))))) continue;
    let index = find(lower, key);
    const exact = index >= 0;
    if (!exact && !needsRepeat && han.test(heard)) {
      homophone ??= pronunciations(query);
      const variant = homophone(heard);
      if (
        variant &&
        !facts.test(variant) &&
        !isFactChange(variant) &&
        !isCommonWord(variant) &&
        (!forgotten.size || !forgotten.has(wordID(variant)))
      )
        index = find(lower, variant);
    }
    if (index < 0) continue;
    const matched = query.slice(index, index + key.length);
    const id = fold(matched);
    if (!hits.has(id)) hits.set(id, { heard: matched, term, count: 0, id: item.id, needsRepeat, index });
    const hit = hits.get(id);
    if (hit.term !== term) hit.conflict = true;
    hit.count++;
    hit.exact ||= exact;
    if (!hit.related) {
      hit.nearby ??= cues(lower, index, key.length);
      hit.related = [...cues(raw, source, key.length)].some((word) => hit.nearby.has(word));
    }
  }
  const results = [];
  // Different segmentations of a name can yield overlapping alternatives
  // for the same utterance. Don't resolve them by frequency or recency.
  for (const hit of hits.values()) {
    const { index, heard, term, count, id, exact, related, conflict, needsRepeat } = hit;
    if (conflict || find(query, term) >= 0 || (needsRepeat && count < 2)) continue;
    if (
      [...hits.values()].some(
        (other) =>
          other !== hit && other.index < index + heard.length && index < other.index + other.heard.length,
      )
    )
      continue;
    const repeat = count < 2 ? 0 : Math.min(30, 20 + (count - 2) * 5);
    // Repeated corrections support a spelling. A new homophone, or a short
    // Han fragment in a different topic ("食堂的餐数"), still needs context.
    const ordinaryWord = /^[a-z]+$/i.test(heard) && /^[a-z]+$/.test(term) && fold(heard) !== term;
    const ambiguous = !exact || ordinaryWord || (han.test(heard) && heard.length === 2 && hit.nearby.size);
    const base = !related && ambiguous ? 32 : exact ? 52 : 41;
    const score = (base + (related ? 18 : 0) + repeat) / 100;
    results.push({ heard, term, count, score, id });
  }
  return results.sort((a, b) => b.score - a.score).slice(0, 8);
}
