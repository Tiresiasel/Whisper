import { indexSounds, suggestionsFor } from './phonetics.mjs';
import { applyAliases, bounded, plainWords } from './lexicon.mjs';

// This index never crosses the provider boundary. Spacing and punctuation can
// change in a transcript. Preserve the original positions for word boundaries.
const fold = (s) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
export function indexGlossary(entries) {
  const forms = new Map(),
    lengths = new Map(),
    symbols = [];
  for (const row of entries) {
    for (const variant of [row.term, ...(row.aliases || [])]) {
      const key = fold(variant);
      if (!key) {
        if (variant.trim()) symbols.push({ variant, row });
        continue;
      }
      const prefix = key.slice(0, 3);
      if (!lengths.has(prefix)) lengths.set(prefix, new Set());
      lengths.get(prefix).add(key.length);
      const previous = forms.get(key);
      if (!previous) forms.set(key, row);
      else if (Array.isArray(previous)) {
        if (!previous.includes(row)) previous.push(row);
      } else if (previous !== row) forms.set(key, [previous, row]);
    }
  }
  function matching(input, found) {
    if (!entries.length || !input) return;
    const original = plainWords(input).normalize('NFKC').toLowerCase();
    let source = '';
    const positions = [];
    for (const match of original.matchAll(/[\p{L}\p{N}]/gu)) {
      source += match[0];
      for (let i = 0; i < match[0].length; i++) positions.push(match.index + i);
    }
    for (let start = 0; start < source.length; start++) {
      for (let n = Math.min(3, source.length - start); n > 0; n--) {
        const sizes = lengths.get(source.slice(start, start + n));
        if (!sizes) continue;
        for (const size of sizes) {
          const end = start + size;
          if (end > source.length || !bounded(original, positions[start], positions[end - 1] + 1)) continue;
          const hit = forms.get(source.slice(start, end));
          if (Array.isArray(hit)) for (const row of hit) found.add(row);
          else if (hit) found.add(hit);
        }
      }
    }
    for (const { variant, row } of symbols) if (original.includes(variant.toLowerCase())) found.add(row);
  }
  return { matching, ...indexSounds(entries) };
}

export function interpretWith(manual, contextual, transcript, context = {}, mode = 'dictate') {
  const matches = new Set();
  for (const index of [manual, contextual]) index?.matching(transcript, matches);
  // Only explicit, literal aliases may replace text. Never apply a second pass.
  const text = applyAliases(transcript, matches);
  if (mode === 'ask' && context.selection) manual.matching(context.selection.slice(0, 16000), matches);
  const soundAlikes = suggestionsFor(text, [manual, contextual].filter(Boolean), matches);
  return { text, dictionary: [...matches], soundAlikes };
}
