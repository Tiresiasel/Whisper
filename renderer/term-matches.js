import { bounded } from '../src/lexicon.mjs';

// Retain UTF-16 offsets in the original text, including letters whose lowercase
// form expands. Do not compile imported terms into regular expressions.
function fold(value) {
  const lower = value.toLowerCase();
  return lower.length === value.length ? lower : Array.from(value, (ch) => {
    const folded = ch.toLowerCase();
    return folded.length === ch.length ? folded : ch;
  }).join('');
}

export function indexTerms(words) {
  const forms = new Map(), lengths = new Map();
  function add(phrase, id) {
    const key = fold(phrase.trim());
    if (!key || forms.has(key)) return;
    forms.set(key, id);
    const prefix = key.slice(0, 3);
    if (!lengths.has(prefix)) lengths.set(prefix, new Set());
    lengths.get(prefix).add(key.length);
  }
  for (const word of words) add(word.term, word.id);
  for (const word of words) for (const alias of word.aliases || []) add(alias, word.id);
  // At a given offset prefer the longest bounded match. A canonical spelling
  // has priority over another word's alias.
  return (text) => {
    const matches = [], lower = fold(text);
    for (let i = 0; i < lower.length && forms.size; i++) {
      let end = i, id;
      for (let n = 1; n <= 3 && i + n <= lower.length; n++) {
        const group = lengths.get(lower.slice(i, i + n));
        if (!group) continue;
        for (const length of group) {
          const next = i + length;
          if (next <= end || next > lower.length) continue;
          const found = forms.get(lower.slice(i, next));
          if (found && bounded(text, i, next)) {
            end = next;
            id = found;
          }
        }
      }
      if (!id) continue;
      matches.push({ id, start: i, end });
      i = end - 1;
    }
    return matches;
  };
}

export function mentions(word, history) {
  const keys = [word.term, ...(word.aliases || [])].map((s) => fold(s.trim())).filter(Boolean);
  const hit = (value) => {
    if (!value) return false;
    const text = fold(value);
    return keys.some((key) => {
      for (let i = text.indexOf(key); i !== -1; i = text.indexOf(key, i + 1))
        if (bounded(value, i, i + key.length)) return true;
      return false;
    });
  };
  return history.filter((item) => hit(item.text) || hit(item.transcript));
}
