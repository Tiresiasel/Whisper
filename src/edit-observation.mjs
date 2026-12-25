import { bounded, looksPrivate, plainWords } from './lexicon.mjs';
import { wordID } from './vocabulary.mjs';

// Compare only terms already returned by the one-shot dictation read. No
// screen text, candidate list, word hash or app identifier in the result.
export function screenOverlap(before, after, terms, forgottenWords = []) {
  if (!Array.isArray(terms) || !terms.length || terms.length > 48) return;
  const visible = new Set(
    terms.filter(
      (word) =>
        typeof word === 'string' &&
        word.length >= 2 &&
        word.length <= 32 &&
        !looksPrivate(word) &&
        (!forgottenWords.length || !forgottenWords.includes(wordID(word))),
    ),
  );
  if (!visible.size) return;
  const original = plainWords(before),
    edited = plainWords(after);
  function present(text, word) {
    for (let i = text.indexOf(word); i !== -1; i = text.indexOf(word, i + 1))
      if (bounded(text, i, i + word.length)) return true;
    return false;
  }
  const counts = { kept: 0, added: 0, removed: 0 };
  for (const word of visible) {
    const first = present(original, word),
      last = present(edited, word);
    if (first && last) counts.kept++;
    else if (last) counts.added++;
    else if (first) counts.removed++;
  }
  return counts;
}

// Ordinary history views and exports must never include the private journal.
export function publicHistory({ selectedText, localEdits, editCapture, contextMatches, ...entry }) {
  return entry;
}

// The observation status is a coverage denominator, never a vote for an
// unchanged transcript. Save at most once for coverage, not on every poll.
export async function markCapture(store, item, value) {
  const { history, settings } = store.data;
  if (
    settings.recordEdits !== true ||
    settings.retentionDays === -1 ||
    !history.includes(item) ||
    item.mode !== 'dictate' ||
    item.editCapture === value
  )
    return;
  const previous = item.editCapture;
  item.editCapture = value;
  try {
    await store.save();
  } catch {
    if (item.editCapture === value) item.editCapture = previous;
    console.warn('Could not persist edit coverage');
  }
}

export function watchEdits({ store, item, read, active, screenTerms, onWord }) {
  const before = item.text;
  const journal = store.data.settings.recordEdits === true;
  const started = Date.now();
  const end = started + (journal ? 120000 : 15000);
  let cancelled = false,
    timer,
    lastSaved = before;
  function valid() {
    const { settings, history } = store.data;
    return (
      !cancelled &&
      Date.now() < end &&
      active() &&
      settings.retentionDays !== -1 &&
      (journal ? settings.recordEdits === true : settings.autoAddWords) &&
      history.includes(item) &&
      item.text === before
    );
  }
  function stop() {
    cancelled = true;
    clearTimeout(timer);
    timer = screenTerms = undefined;
    lastSaved = '';
  }
  function check(delay, previous) {
    timer = setTimeout(async () => {
      if (!valid()) return stop();
      const next = await read().catch(() => null);
      if (!valid()) return stop();
      if (!next?.text || looksPrivate(next.text)) {
        if (journal && !previous) await markCapture(store, item, 'unavailable');
        return stop();
      }
      if (journal && !previous) await markCapture(store, item, 'readable');
      if (!valid()) return stop();
      if (previous === next.text && previous !== lastSaved && previous.trim()) {
        try {
          const added = await store.correct(item.id, previous, {
            fromTarget: true,
            screenTerms,
            learnWord: Date.now() - started < 15000,
          });
          lastSaved = previous;
          if (added) onWord();
        } catch {
          console.warn('Could not persist edit snapshot');
        }
      }
      if (valid() && (journal || !previous)) check(journal ? 750 : 1400, next.text);
      else stop();
    }, delay);
    timer.unref();
  }
  check(journal ? 350 : 10500);
  return stop;
}
