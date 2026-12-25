import { looksPrivate, safeExcerpt } from './lexicon.mjs';
import { isCommonWord, wordID } from './vocabulary.mjs';
import { matchCorrections } from './dictation-corrections.mjs';

// Scores are ranking heuristics, not probabilities. Keep the cutoffs with
// each decision so an offline review can replay a different operating point.
export const matchPolicy = Object.freeze({
  version: 1,
  recent: 0.65,
  correction: 0.65,
  maxRecent: 2,
  maxCorrections: 3,
  maxGap: 0.12,
  waitMs: 24,
});
const hour = 3600000;
const tokens = new Intl.Segmenter('zh', { granularity: 'word' });
const cache = new WeakMap();
const round = (n) => Math.round(n * 1000) / 1000;
const compact = (s) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}]/gu, '');
const generic = new Set(
  [
    'the you our are your can was how what why will has have and not for use let get add try make check look help',
    'change some just then into now give tell detailed details plan much many again tonight going like want',
    '麻烦 能不能 直接 重新 一下子 这样子 另外 目前 帮我 再看 接着 调整 修改 一下吧 详细 具体 方案 计划 告诉',
    '一个 一次 这次 那次 我想 你的 我的 做法 这个 如何 意思 好的 这篇 是否 哪里 多少 是不是 怎样',
  ]
    .join(' ')
    .split(' '),
);

function keywords(text) {
  const words = new Set();
  for (const { segment, isWordLike } of tokens.segment(text.normalize('NFKC'))) {
    if (!isWordLike || segment.length < 2 || !/\p{L}/u.test(segment)) continue;
    const word = segment.toLowerCase();
    if (isCommonWord(word) || generic.has(word)) continue;
    if (/^[a-z]{2,3}$/.test(segment)) continue;
    words.add(word);
  }
  return words;
}

// Use the same topic words for both scores. A shared request such as
// "give me a detailed plan" must not connect travel to software design.
const topic = (words) => [...words].join(' ').slice(0, 240).toWellFormed();

// Never use polished text, which may contain a name picked up from the
// screen or personal dictionary. Check the whole utterance before clipping.
function excerpts(item) {
  const raw = item.transcript;
  if (typeof raw !== 'string' || !raw || raw.length > 8000) return [];
  const known = cache.get(item);
  if (known?.raw === raw) return known.parts;
  const parts = [];
  if (safeExcerpt(raw)) {
    // Prefer intact sentences. For long turns rank each passage separately,
    // retaining only one matching passage per recording.
    for (const span of raw.split(/(?<=[。！？!?])|\n+|(?<=\.)\s+/u)) {
      const line = span.trim().replace(/\s+/gu, ' ');
      for (let start = 0; start < line.length; start += 180) {
        const text = line.slice(start, start + 200).toWellFormed();
        const words = keywords(text);
        if (words.size) parts.push({ text, words, key: compact(text) });
        if (start + 200 >= line.length) break;
      }
    }
  }
  cache.set(item, { raw, parts });
  return parts;
}

function overlap(query, passage) {
  let hits = 0,
    distinctive = false;
  for (const word of passage) {
    if (!query.has(word)) continue;
    hits++;
    if (/^[a-z][a-z\d_-]{3,}$/u.test(word) || word.length >= 4) distinctive = true;
  }
  if (!hits) return 0;
  const coverage = hits / Math.sqrt(query.size * passage.size);
  if (hits === 1) return (distinctive ? 0.42 : 0.18) + 0.36 * coverage;
  return Math.min(1, 0.5 + 0.06 * (hits - 2) + 0.5 * coverage);
}

function recentPassages(history, now, query, key) {
  const rows = [],
    seen = new Set();
  let budget = 48000;
  // Store prepends new recordings. The extra ceiling bounds work even for a
  // corrupt import with many short turns assigned the very same timestamp.
  for (const item of history.slice(0, 600)) {
    const time = Date.parse(item?.createdAt);
    if (
      !(time >= now - hour && time <= now) ||
      item.mode !== 'dictate' ||
      item.error ||
      item.retryOf ||
      !item.id ||
      item.mandarinReview === 'unclear'
    )
      continue;
    if (budget <= 0) break;
    budget -= Math.min(8000, item.transcript?.length || 0);
    for (const [passage, part] of excerpts(item).entries()) {
      if (part.key === key || seen.has(part.key)) continue;
      seen.add(part.key);
      rows.push({ item, time, passage, ...part, lexical: query ? overlap(query, part.words) : 0 });
    }
  }
  return rows.sort((a, b) => b.lexical - a.lexical || b.time - a.time).slice(0, 64);
}

function enabled(settings) {
  return (
    settings.dictationContext === true &&
    settings.cleanup === true &&
    Number.isInteger(settings.retentionDays) &&
    settings.retentionDays >= 0
  );
}

export function canMatch(current, data) {
  return (
    current.mode === 'dictate' &&
    !current.retryOf &&
    !current.controller?.signal.aborted &&
    enabled(current.settings) &&
    enabled(data.settings)
  );
}

export async function prepareDictations(current, data, native) {
  if (!canMatch(current, data)) return;
  const candidates = recentPassages(data.history, Date.now()).map((row) => topic(row.words));
  await native.request('prepareDictations', { candidates });
}

async function scorePassages(native, rows, query) {
  if (!rows.length) return { status: 'empty' };
  let timer;
  try {
    const result = await Promise.race([
      native.request('scoreDictations', {
        text: topic(query),
        candidates: rows.map((row) => topic(row.words)),
      }),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), matchPolicy.waitMs);
      }),
    ]);
    if (!result) return { status: 'timeout' };
    if (
      Array.isArray(result.scores) &&
      result.scores.length === rows.length &&
      result.scores.some((n) => Number.isFinite(n) && n >= 0 && n <= 1)
    )
      return { status: 'ready', scores: result.scores };
  } catch {
    // A missing local model or a restarting helper only disables semantic scoring.
  } finally {
    clearTimeout(timer);
  }
  return { status: 'unavailable' };
}

function rankPassages(rows, scores, now, forgottenWords) {
  const best = new Map();
  const forgotten = new Set(forgottenWords);
  for (const [i, { item, time, text, passage, lexical }] of rows.entries()) {
    if (time < now - hour || time > now) continue;
    const n = scores?.[i];
    const semantic = Number.isFinite(n) && n >= 0 && n <= 1 ? n : null;
    // A paraphrase with no shared words needs stronger semantic evidence.
    // A technical term the system model doesn't know can still match literally.
    const mixed = semantic === null ? 0 : semantic * 0.95 + (1 - semantic) * lexical * 0.6;
    const score = round(Math.max(lexical, mixed));
    if (best.has(item.id) && best.get(item.id).score >= score) continue;
    best.set(item.id, {
      id: item.id,
      text,
      passage,
      ageSec: Math.floor((now - time) / 1000),
      semantic: semantic === null ? null : round(semantic),
      lexical: round(lexical),
      score,
    });
  }
  const ranked = [...best.values()].sort((a, b) => b.score - a.score || a.ageSec - b.ageSec).slice(0, 6);
  if (!forgotten.size) return ranked;
  return ranked.filter(({ text }) => {
    let tails = [];
    for (const { segment, isWordLike } of tokens.segment(text)) {
      if (!isWordLike && segment !== ' ') {
        tails = [];
        continue;
      }
      tails = [segment, ...tails.map((s) => s + segment)].slice(0, 6);
      if (isWordLike && tails.some((s) => forgotten.has(wordID(s)))) return false;
    }
    return true;
  });
}

export async function retrieveDictations(current, data, native, text) {
  if (!canMatch(current, data) || !text || looksPrivate(text)) return;
  const started = performance.now(),
    history = data.history;
  const query = keywords(text.slice(0, 2400));
  const rows = query.size ? recentPassages(history, Date.now(), query, compact(text)) : [];
  const { scores, status } = await scorePassages(native, rows, query);
  // Recheck the live settings and data after IPC. Deletion and pruning replace
  // the history array. Never use results from the old array after a change.
  if (!canMatch(current, data) || history !== data.history) return;
  const now = Date.now();
  const recent = rankPassages(rows, scores, now, data.forgottenWords);
  const corrections =
    current.settings.learnCorrections === true && data.settings.learnCorrections === true
      ? matchCorrections(
          text,
          {
            ...data,
            settings: {
              ...data.settings,
              recordEdits: current.settings.recordEdits === true && data.settings.recordEdits === true,
            },
          },
          now,
        )
      : [];
  const recentDictations = [],
    spellingHints = [];
  const log = {
    policy: matchPolicy,
    status,
    candidates: rows.length,
    recent: recent.map(({ text, ...evidence }) => {
      const selected =
        evidence.score >= matchPolicy.recent &&
        evidence.score >= recent[0].score - matchPolicy.maxGap &&
        recentDictations.length < matchPolicy.maxRecent;
      if (selected) recentDictations.push(text);
      return { ...evidence, selected };
    }),
    corrections: corrections.map(({ id, heard, term, count, score }) => {
      const selected = score >= matchPolicy.correction && spellingHints.length < matchPolicy.maxCorrections;
      if (selected) spellingHints.push({ heard, term, count });
      return { id, count, score, selected };
    }),
    elapsedMs: round(performance.now() - started),
  };
  const references =
    recentDictations.length || spellingHints.length ? { recentDictations, spellingHints } : undefined;
  return { log, references };
}
