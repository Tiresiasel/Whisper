import { plainWords, looksPrivate, bounded } from './lexicon.mjs';
import { isFactChange, changedWords } from './corrections.mjs';
import { vocabularyScope } from './writing-context.mjs';

export const memoryLimits = { words: 8, term: 32, total: 96 };
const unsafe = /(?:[\p{Cc}\p{Cf}<>`@\\]|https?:|www\.|(?:^|\s)(?:sk-|gh[pousr]_|xox[baprs]-|eyJ)|\d{7,})/iu;

// Explicit global context is separate from all automatically learned spellings.
export function personalInputs({ alwaysWords = [] }) {
  if (!Array.isArray(alwaysWords)) return null;
  const unique = new Map();
  for (const entry of alwaysWords) {
    if (typeof entry !== 'string') return null;
    const term = entry.trim();
    if (
      !term ||
      term.length > memoryLimits.term ||
      unsafe.test(term) ||
      looksPrivate(term) ||
      !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ’'.+&#-]*$/u.test(term)
    )
      return null;
    const key = term.normalize('NFKC').toLowerCase();
    if (!unique.has(key)) unique.set(key, term);
  }
  const words = [...unique.values()];
  if (words.length > memoryLimits.words || words.join('').length > memoryLimits.total) return null;
  return { alwaysWords: words };
}

const fold = (value) => value.normalize('NFKC').toLowerCase();
const safePassage = (value) =>
  typeof value === 'string' &&
  value.length <= 4000 &&
  !looksPrivate(value) &&
  !unsafe.test(value.replace(/[\r\n\t]/g, ' ')) &&
  plainWords(value) === value;
function changeOnly(before, after) {
  if (!safePassage(before) || !safePassage(after) || before === after) return null;
  const change = changedWords(before, after);
  const original = change.original.trim(),
    corrected = change.replacement.trim();
  for (const part of [original, corrected]) {
    if (
      !/^[\p{L}][\p{L}\p{M} ’'-]{1,35}$/u.test(part) ||
      isFactChange(part) ||
      part.split(/\s+/).length > 4 ||
      (/\p{Script=Han}/u.test(part) && [...part].length > 10)
    )
      return null;
  }
  if (original === corrected) return null;
  // Do not memorize an entire rewritten sentence. A single
  // name deliberately corrected on its own can still teach a spelling.
  if (
    !change.start &&
    !change.end &&
    ((original.includes(' ') && corrected.includes(' ')) || corrected.length > 24)
  )
    return null;
  return { original, corrected };
}
function containsForm(text, form) {
  const key = fold(form);
  for (let i = text.indexOf(key); i !== -1; i = text.indexOf(key, i + 1))
    if (bounded(text, i, i + key.length)) return true;
  return false;
}

function collectEvidence({ settings, history, examples }, now) {
  const changed = new Map();
  if (settings.learnCorrections && settings.retentionDays !== -1) {
    for (const [order, row] of examples.slice(-100).entries()) {
      if (!row.historyId || !vocabularyScope(row)) continue;
      const first = changed.get(row.historyId);
      changed.set(row.historyId, { ...row, original: first?.original ?? row.original, order });
    }
  }
  const since = settings.retentionDays > 0 ? now - settings.retentionDays * 86400000 : 0;
  const edits = [],
    recordings = new Set();
  let acronyms = 0;
  if (settings.retentionDays !== -1)
    for (const item of history.slice(0, 200)) {
      const ref = item.retryOf || item.id,
        scope = vocabularyScope(item);
      if (
        !ref ||
        !scope ||
        recordings.has(ref) ||
        item.mode !== 'dictate' ||
        (item.mandarinReview === 'unclear' && !item.corrected) ||
        item.error ||
        !item.transcript ||
        (since && !(Date.parse(item.createdAt) >= since))
      )
        continue;
      recordings.add(ref);
      const sample = (item.corrected ? item.text : item.transcript)?.slice(0, 1500) || '';
      if (
        settings.learnFrequentWords &&
        recordings.size <= 32 &&
        safePassage(sample) &&
        /\p{Script=Han}/u.test(sample) &&
        /(?:^|[^A-Za-z])[A-Z]{2,8}(?![A-Za-z])/.test(sample)
      )
        acronyms++;
      const edit = changed.get(item.id);
      if (
        edit &&
        item.corrected &&
        item.text === edit.corrected &&
        vocabularyScope(edit) === scope &&
        safePassage(edit.original) &&
        safePassage(edit.corrected)
      )
        edits.push({ ...edit, scope });
    }
  return { edits: edits.sort((a, b) => b.order - a.order), acronyms };
}
function editSignals({ original: a, corrected: b }) {
  const result = [];
  const boundary = /(\p{Script=Han})[ \t]+(?=[A-Za-z])|([A-Za-z])[ \t]+(?=\p{Script=Han})/gu;
  const strip = (s) => s.replace(boundary, '$1$2');
  if (a !== b && strip(a) === strip(b) && a.length !== b.length)
    result.push(b.length > a.length ? 'space' : 'join');
  if (Math.max(a.length, b.length) <= 80 && !/[!！?？\r\n]/.test(a + b)) {
    if (a === b + '.' || a === b + '。') result.push('compact');
    if (b === a + '.' || b === a + '。') result.push('period');
  }
  const unlist = (s) => s.replace(/^[*-•] +/gm, '');
  if (a.includes('\n') && b.includes('\n') && unlist(a) === unlist(b) && a.length !== b.length)
    result.push(b.length > a.length ? 'bullets' : 'lines');
  return result;
}
function collectRules(edits) {
  const votes = new Map();
  function vote(scope, type, edit) {
    if (!votes.has(scope)) votes.set(scope, new Map());
    const family = ['space', 'join'].includes(type)
      ? 'spacing'
      : ['compact', 'period'].includes(type)
        ? 'period'
        : 'lists';
    const group = votes.get(scope);
    if (!group.has(family)) group.set(family, []);
    if (group.get(family).length < 8) group.get(family).push({ type, scope: edit.scope });
  }
  for (const edit of edits)
    for (const type of editSignals(edit)) {
      vote(edit.scope, type, edit);
      vote('', type, edit);
    }
  const rules = new Map();
  for (const [scope, groups] of votes) {
    const values = new Map();
    for (const [family, entries] of groups) {
      const chosen = entries[0].type,
        matching = entries.filter((row) => row.type === chosen);
      if (
        matching.length >= 3 &&
        matching.length / entries.length >= 0.8 &&
        (scope || new Set(matching.map((row) => row.scope)).size >= 2)
      )
        values.set(family, chosen);
      // A recent local contradiction overrides a general tendency.
      else if (scope) values.set(family, null);
    }
    rules.set(scope, values);
  }
  return rules;
}

export function buildPersonalMemory(data, now = Date.now()) {
  const { edits, acronyms } = collectEvidence(data, now);
  const byApp = new Map();
  const rules = collectRules(edits);
  for (const edit of edits) {
    if (!byApp.has(edit.scope)) byApp.set(edit.scope, new Map());
    const pair = changeOnly(edit.original, edit.corrected);
    if (!pair) continue;
    const key = fold(pair.original),
      bucket = byApp.get(edit.scope);
    if (!bucket.has(key)) bucket.set(key, { ...pair, count: 1, conflict: false });
    else {
      const current = bucket.get(key);
      if (current.corrected !== pair.corrected) current.conflict = true;
      else if (!current.conflict) current.count++;
    }
  }
  const repeated = (context) =>
    [...(byApp.get(vocabularyScope(context))?.values() || [])]
      .filter((pair) => pair.count >= 2 && !pair.conflict)
      .slice(0, 4)
      .map((pair) => ({ term: pair.corrected }));
  function relevant(text, context) {
    const bucket = byApp.get(vocabularyScope(context));
    if (!bucket || looksPrivate(text)) return [];
    const source = fold(plainWords(text));
    const pairs = [];
    for (const { original, corrected, conflict, count } of bucket.values()) {
      if (conflict || !containsForm(source, original)) continue;
      const singleName = /[a-z][A-Z]|^[A-Z]{2,8}$/.test(corrected) || fold(original) === fold(corrected);
      if (count >= 2 || singleName) pairs.push({ original, corrected });
      if (pairs.length === 3) break;
    }
    return pairs;
  }
  function conventionsFor(context) {
    const choices = new Map(rules.get(''));
    for (const [family, pref] of rules.get(vocabularyScope(context)) || []) choices.set(family, pref);
    return [...choices.values()].filter(Boolean);
  }
  const learnedRules = [...new Set([...rules.values()].flatMap((map) => [...map.values()].filter(Boolean)))];
  return {
    repeated,
    relevant,
    conventionsFor,
    acronyms: acronyms >= 3,
    summary: { edits: edits.length, acronyms: acronyms >= 3, rules: learnedRules },
  };
}
