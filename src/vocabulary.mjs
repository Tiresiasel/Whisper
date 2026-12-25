import { createHash } from 'node:crypto';
import { bounded, plainWords, hintRows, looksPrivate } from './lexicon.mjs';
import { indexGlossary, interpretWith } from './lookup.mjs';
import { personalInputs } from './personal-memory.mjs';
import { correctedTerm } from './corrections.mjs';
import { vocabularyScope } from './writing-context.mjs';

const normalize = (value) => value.trim().normalize('NFKC').toLowerCase();
export const wordID = (value) => 'freq-' + createHash('sha256').update(normalize(value)).digest('hex');
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
const common = new Set(
  `今天 明天 昨天 刚才 现在 上次 以后 之后 后面 之前 每天 今天上午 下午 上午 晚上 早上 周末
这个 那个 就是 然后 就 还有 所以 因为 可以 需要 可能 应该 一下 还是 要 是 不 想 做 看 说 帮 给 改 请 去 在
我们 他们 你们 大家 自己 你 我 他 她 它 的 地 得 了 嘛 呢 吗 嗯 啊 哦 呃 好 对 先 一些 把 将 和 与 以及
用 让 为 对于 关于 继续 处理 收到 知道 谢谢 你好 问题 这边 里面 这里 什么 怎么 怎么样 为什么 如果 但是 有 有些 很
里 中 里边 我在 正在 讨论 关注 分析 今天的 看看 请把 后 上 下 前 就是 在做 当时 完成 准备 现在是 刚刚 检查 确认 结果 保存 文件 数据 表格 文字 看看 使用 发送 进行 帮忙 不能 能够 不用 一起 希望 现在 上面 做到 东西 觉得 等下 后续
没有 有没有 不要 一点 时候 觉得 比较 再 能 然 而 时候 内容 事情 第一 第二 第三 到 都 也 来 更 这样
thank thanks hello please could would today maybe tomorrow these those about shall never gonna should think
there their here really whole right today actually going doing little alright okay first second which where when
would could should can does have every another terms next right wrong after before review report instead update
something someone because don't again send let's sounds great just that thing feedback need already through doing
later also time issue we and with for this more come from other sure been`.split(/\s+/),
);
export const isCommonWord = (word) => common.has(word);
function candidate(text) {
  if (common.has(normalize(text)) || /(?:\d{3}|^(?:sk-|ghp|xox|http|www))/i.test(text)) return false;
  if (/^[\p{Script=Han}]{2,8}$/u.test(text)) return true;
  if (!/^[\p{Script=Latin}][\p{Script=Latin}\p{M}\d-]{1,23}$/u.test(text)) return false;
  return (
    /^[A-Z]{2,10}$/.test(text) ||
    /[a-z][A-Z]/.test(text) ||
    (/^[A-Z]/.test(text) && text.length >= 4) ||
    text.length >= 6
  );
}
function discover(text, add) {
  for (const [token] of text.matchAll(/[\p{Script=Han}]+|[\p{Script=Latin}\p{M}\d_-]+/gu)) {
    if (!/\p{Script=Han}/u.test(token)) {
      if (candidate(token)) add(token);
      continue;
    }
    // Keep overlapping word spans. Different surrounding verbs must not hide
    // a recurring compound such as 供应链 (供应 + 链 in the system segmenter).
    let spans = [];
    for (const { segment } of segmenter.segment(token)) {
      if (common.has(segment)) {
        spans = [];
        continue;
      }
      spans = [segment, ...spans.map((value) => value + segment)]
        .filter((value) => value.length <= 6)
        .slice(0, 4);
      for (const value of spans) if (candidate(value)) add(value);
    }
  }
}

// A bounded, in-memory index. History remains the single source of evidence.
// An omitted or deleted recording cannot keep supporting a suggested word.
function catalogFor(dictionary, cache) {
  if (
    cache.entries?.length === dictionary.length &&
    cache.entries.every(
      (row, i) =>
        row.term === dictionary[i].term &&
        row.aliases === dictionary[i].aliases &&
        row.id === dictionary[i].id,
    )
  )
    return cache;
  cache.entries = dictionary.map(({ term, aliases, id }) => ({ term, aliases, id }));
  cache.samples = new WeakMap();
  const manual = dictionary.map(({ term, aliases = [] }) => ({ term, aliases }));
  const spellings = new Map(),
    prefixes = new Map(),
    savedIDs = new Map();
  for (const { term, aliases = [], id } of dictionary) {
    const key = normalize(term);
    savedIDs.set(key, id);
    for (const variant of [term, ...aliases]) {
      const form = normalize(variant);
      if (!form || spellings.has(form)) continue;
      spellings.set(form, term);
      // A bucket stores lengths, avoiding a scan of all entries with the same prefix.
      const start = form.slice(0, 3);
      if (!prefixes.has(start)) prefixes.set(start, new Set());
      prefixes.get(start).add(form.length);
    }
  }
  const byTerm = new Map(manual.map((row) => [normalize(row.term), row]));
  const recentSince = Date.now() - 7 * 86400000;
  const fallback = manual
    .map((entry, index) => {
      const original = dictionary[index];
      const recent = original.importedAt && Date.parse(original.importedAt) > recentSince;
      const priority = original.source === 'auto' ? 80 : recent ? 1 + index / (manual.length + 1) : 0;
      return { entry, priority };
    })
    .sort((a, b) => b.priority - a.priority)
    .map((row) => row.entry);
  return Object.assign(cache, {
    manual,
    spellings,
    prefixes,
    savedIDs,
    byTerm,
    fallback,
    lookup: indexGlossary(manual),
  });
}
function collectWords(original, edits, { spellings, prefixes }) {
  const text = plainWords(original)
    .normalize('NFKC')
    .replace(/\b(?:sk-|gh[pousr]_|xox[baprs]-|eyJ)[\w.-]+/gi, ' ');
  const words = new Map();
  if (looksPrivate(original)) return { words };
  const lower = text.toLowerCase();
  function add(term) {
    const resolved = spellings.get(normalize(term)) || term;
    const key = normalize(resolved);
    if (!looksPrivate(resolved) && !words.has(key)) words.set(key, resolved);
  }
  // Remove matched phrases before discovering words to avoid suggesting
  // individual parts of a longer known alias, e.g. "dynamic" in "net dynamic".
  let unmatched = '',
    offset = 0;
  for (let i = 0; i < lower.length && prefixes.size; i++) {
    let best = '';
    for (let n = 1; n <= Math.min(3, lower.length - i); n++) {
      const lengths = prefixes.get(lower.slice(i, i + n));
      if (!lengths) continue;
      for (const length of lengths) {
        if (length <= best.length || length > lower.length - i) continue;
        const form = lower.slice(i, i + length);
        if (spellings.has(form) && bounded(lower, i, i + length)) best = form;
      }
    }
    if (!best) continue;
    add(best);
    unmatched += text.slice(offset, i) + ' ';
    offset = i + best.length;
    i = offset - 1;
  }
  discover(unmatched + text.slice(offset), add);
  const corrections = new Map(),
    superseded = new Set();
  for (const edit of edits || []) {
    const corrected = correctedTerm(edit.original, edit.corrected);
    if (!corrected || looksPrivate(corrected) || !text.includes(corrected)) continue;
    add(corrected);
    const key = normalize(corrected);
    corrections.set(key, corrected);
    const old = correctedTerm(edit.corrected, edit.original);
    if (old && normalize(old) !== key) superseded.add(normalize(old));
  }
  return { words, corrections, superseded };
}

export function buildVocabulary(
  { history, settings, dictionary, forgottenWords = [], examples = [] },
  cache = {},
  observed = [],
  memory,
) {
  const catalog = catalogFor(dictionary, cache);
  const pinned = (personalInputs(settings)?.alwaysWords || []).map((term) => ({ term }));
  const extra = pinned.filter((row) => !catalog.byTerm.has(normalize(row.term)));
  if (settings.retentionDays === -1 || settings.learnFrequentWords === false) {
    cache.samples = new WeakMap();
    const shortlist = hintRows(pinned, catalog.manual);
    const additional = indexGlossary(extra);
    return {
      frequent: [],
      forTarget: () => shortlist,
      interpret: (text, context, mode) => interpretWith(catalog.lookup, additional, text, context, mode),
    };
  }
  const { savedIDs, samples } = catalog;
  const forgotten = new Set(forgottenWords);
  const usage = new Map(),
    seen = new Set(),
    replaced = new Map();
  const edits = new Map();
  if (settings.learnCorrections !== false)
    for (const edit of examples) {
      if (!edits.has(edit.historyId)) edits.set(edit.historyId, []);
      edits.get(edit.historyId).push(edit);
    }
  const minimumTime = settings.retentionDays > 0 ? Date.now() - settings.retentionDays * 86400000 : 0;
  let length = 0;
  for (const entry of history) {
    if (seen.size >= 200 || length >= 180000) break;
    if (
      entry.mode !== 'dictate' ||
      (entry.mandarinReview === 'unclear' && !entry.corrected) ||
      entry.error ||
      !entry.transcript ||
      !entry.id ||
      (minimumTime && !(Date.parse(entry.createdAt) >= minimumTime))
    )
      continue;
    const recording = entry.retryOf || entry.id;
    if (seen.has(recording)) continue;
    seen.add(recording);
    const scope = vocabularyScope(entry);
    if (!scope) continue;
    const original = (entry.corrected && entry.text ? entry.text : entry.transcript).slice(0, 6000);
    length += original.length;
    const editsForItem = edits.get(entry.id);
    const edit = editsForItem?.at(-1);
    let sample = samples.get(entry);
    if (
      !sample ||
      sample.original !== original ||
      sample.edit !== edit ||
      sample.editCount !== editsForItem?.length
    ) {
      sample = {
        original,
        edit,
        editCount: editsForItem?.length,
        ...collectWords(original, editsForItem, catalog),
      };
      samples.set(entry, sample);
    }
    const { words, corrections, superseded } = sample;
    if (superseded?.size) {
      if (!replaced.has(scope)) replaced.set(scope, new Set());
      for (const old of superseded) replaced.get(scope).add(old);
    }
    for (const [key, term] of words) {
      if (!usage.has(key)) usage.set(key, { term, byApp: new Map(), total: 0 });
      const word = usage.get(key);
      word.total++;
      if (!word.byApp.has(scope))
        word.byApp.set(scope, {
          term,
          count: 0,
          occurrences: 0n,
          recent: seen.size,
          name: entry.webApp || entry.appName || entry.bundleId,
          corrected: false,
        });
      const stats = word.byApp.get(scope);
      stats.count++;
      stats.occurrences |= 1n << BigInt(seen.size);
      if (corrections?.has(key)) {
        stats.corrected = true;
        stats.term = corrections.get(key);
      }
    }
  }

  // When a shorter Han fragment never occurs independently of a longer
  // compound in this app, only suggest the complete expression.
  const redundant = [];
  for (const [key, word] of usage) {
    if (!/^[\p{Script=Han}]{3,6}$/u.test(key)) continue;
    for (const [scope, stats] of word.byApp) {
      if (stats.count < 3 || replaced.get(scope)?.has(key)) continue;
      for (let i = 0; i < key.length - 1; i++)
        for (let j = i + 2; j <= key.length; j++) {
          const sub = key.slice(i, j);
          if (sub === key || savedIDs.has(sub)) continue;
          const match = usage.get(sub)?.byApp.get(scope);
          if (match && !match.corrected && match.occurrences === stats.occurrences)
            redundant.push([sub, scope]);
        }
    }
  }
  for (const [key, scope] of redundant) usage.get(key).byApp.delete(scope);
  // Reading evidence never promotes a term globally. One app must qualify
  // independently before its spelling may enter that destination's index.
  for (const { term, scope, name, count, last } of observed) {
    if (count < 3) continue;
    const key = normalize(term);
    if (!usage.has(key)) usage.set(key, { term, byApp: new Map(), total: 0 });
    const stats = usage.get(key).byApp;
    if (stats.has(scope)) {
      const local = stats.get(scope);
      local.reading = local.count < 3 && !local.corrected;
      local.count += count;
      local.last = last;
      local.readingCount = count;
      if (local.reading) local.term = term;
    } else stats.set(scope, { term, name, count, last, readingCount: count, reading: true, recent: 201 });
  }
  const inferred = new Map(),
    frequent = [];
  for (const [key, word] of usage) {
    // Demote a learned misspelling only for the app where it was corrected.
    // A correction is a spelling hint, never an implicit replace-all alias.
    if (!savedIDs.has(key))
      for (const [scope, stats] of word.byApp) {
        if (!stats.corrected && replaced.get(scope)?.has(key)) word.byApp.delete(scope);
      }
    const eligible = [...word.byApp.values()].filter((s) => s.count >= 3 || s.corrected);
    if (!eligible.length) continue;
    const id = wordID(key),
      savedId = savedIDs.get(key);
    if (!savedId && forgotten.has(id)) continue;
    if (!savedId) inferred.set(key, word);
    const edited = eligible.find((s) => s.corrected);
    frequent.push({
      id,
      term: savedId ? word.term : (edited || eligible[0]).term,
      source: savedId
        ? 'saved'
        : edited
          ? 'correction'
          : eligible.every((s) => s.reading)
            ? 'reading'
            : 'frequent',
      savedId,
      apps: eligible.map((s) => s.name),
      count: eligible.reduce((n, s) => n + s.count, 0),
      ...(eligible.some((s) => s.readingCount)
        ? { readingCount: eligible.reduce((n, s) => n + (s.readingCount || 0), 0) }
        : {}),
    });
  }
  frequent.sort((a, b) => b.count - a.count);
  const readingLifetime = 2 * 60 * 60 * 1000;
  function forTarget(context) {
    const now = Date.now();
    const scope = vocabularyScope(context);
    const score = (word, stats) =>
      (stats?.corrected ? 10000 : 0) +
      (stats ? 100 + stats.count * 4 + 1 / stats.recent : 0) +
      Math.min(50, word?.total || 0);
    const known = [];
    // Re-rank only observed entries. The stable manual fallback is cached per dictionary.
    for (const [key, word] of usage) {
      const entry = catalog.byTerm.get(key);
      const stats = word.byApp.get(scope);
      // A reading-only observation never changes the fallback in other apps.
      if (entry && (word.total || (stats && now - stats.last <= readingLifetime)))
        known.push({ entry, score: score(word, stats) });
    }
    const suggestions = (memory?.repeated(context) || []).map((entry) => ({ entry, score: 9000 })),
      reading = [];
    for (const word of inferred.values()) {
      const stats = word.byApp.get(scope);
      if (!stats || (stats.count < 3 && !stats.corrected)) continue;
      if (stats.reading && now - stats.last > readingLifetime) continue;
      (stats.reading ? reading : suggestions).push({
        entry: { term: stats.term, aliases: [] },
        score: score(null, stats) + (stats.last || 0) / 1e15,
      });
    }
    const highest = (a, b) => b.score - a.score;
    const ranked = known
      .concat(suggestions.concat(reading.sort(highest).slice(0, 8)).sort(highest).slice(0, 16))
      .sort(highest)
      .map((row) => row.entry);
    return hintRows(pinned, ranked, catalog.fallback);
  }
  const localIndexes = new Map();
  function interpret(text, context, mode) {
    const scope = vocabularyScope(context);
    const now = Date.now();
    // Reading evidence ages out independently of store mutations and the UI cache.
    const current = localIndexes.get(scope);
    if (!current || now > current.until) {
      let until = Infinity;

      const entries = [...extra];
      for (const word of inferred.values()) {
        const stats = word.byApp.get(scope);
        if (
          stats &&
          (stats.count >= 3 || stats.corrected) &&
          (!stats.reading || now - stats.last <= readingLifetime)
        ) {
          entries.push({ term: stats.term });
          if (stats.reading) until = Math.min(until, stats.last + readingLifetime);
        }
      }
      localIndexes.set(scope, { lookup: indexGlossary(entries), until });
    }
    return interpretWith(catalog.lookup, localIndexes.get(scope).lookup, text, context, mode);
  }
  return { frequent, forTarget, interpret };
}
