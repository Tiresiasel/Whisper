// A single, confirmed dictation owns this index. It never enters the app-wide
// vocabulary, the provider options or the object used to construct history.
import { looksPrivate, mapUnprotected } from './lexicon.mjs';
import { indexSounds, plausibleName, suggestionsFor } from './phonetics.mjs';
import { visibleNames, personMatches } from './screen-names.mjs';
import { writingContext } from './writing-context.mjs';

const compact = (s) => s.toLowerCase().replace(/[ _-]/g, '');
const acronym = /^[A-Z]{2,10}$/;
const mixed = /[a-z][A-Z]|^[A-Z]{2,}[a-z]/;
// A heading in capitals isn't enough evidence to uppercase ordinary words.
// Accept consonant clusters, familiar abbreviations, or explicit spelling.
const distinctive =
  /^(?:API|CPU|GPU|URL|HTML|HTTP|JSON|PDF|CSV|SQL|XML|USB|UI|UX|AI|IDE|SDK|RNA|DNA|SAOM|GWESP|GWDSP|GOF|OLS|SEM|AIC|BIC|ANOVA|DOI|AJG|APA|CEO|CFO|CTO)$/;
function isAbbreviation(heard, term) {
  if (/[ -]/.test(heard)) return heard.split(/[ -]+/).filter((part) => part.length === 1).length >= 2;
  return distinctive.test(term) || /[BCDFGHJKLMNPQRSTVWXZ]{3}/.test(term);
}
const valid = /^(?:[A-Za-z]{2,24}(?: [A-Z][a-z]{1,15})?|[a-zA-Z]+(?:_[a-zA-Z]+){1,3}|[\u3400-\u9fff]{3,8})$/u;
const technical =
  /^[\u3400-\u9fff]{2,5}(?:模型|网络|效应|算法|变量|分析|系数|回归|矩阵|分布|检验|综述|梳理)$/u;

export function screenIndex(terms, context = {}) {
  if (!Array.isArray(terms) || terms.length > 48) return;
  const forms = new Map(),
    names = [];
  function add(key, term) {
    const old = forms.get(key);
    forms.set(key, old === undefined || old === term ? term : null);
  }
  // The app name is already part of the paste target. Only restore a
  // distinctive product spelling, never generic titles like Notes or Mail.
  const appName = context.appName;
  if (
    terms.length &&
    typeof appName === 'string' &&
    /^[A-Za-z]{4,24}$/.test(appName) &&
    (mixed.test(appName) || /^(?:Codex|Obsidian|Zotero|Notion|WeChat|Claude)$/.test(appName))
  )
    add(compact(appName), appName);
  for (const term of terms) {
    if (typeof term !== 'string' || term.length > 32 || looksPrivate(term)) return;
    if (!valid.test(term)) continue;
    if (/^[\u3400-\u9fff]/u.test(term)) {
      if (term.length === 3 || technical.test(term)) names.push({ term });
      continue;
    }
    const key = compact(term);
    if (acronym.test(term) || mixed.test(term) || term.includes('_') || term.includes(' ')) add(key, term);
    // Keep a distinct surname usable even when paired with a first name.
    const last = term.split(' ').at(-1);
    // Dutch ij is often transcribed as i or y in English surnames.
    if (/^[A-Z][a-z]+ij[a-z]+$/.test(last) && last.length >= 7) {
      add(compact(last), last);
      add(compact(last).replace('ij', 'i'), last);
      add(compact(last).replace('ij', 'y'), last);
    }
    // Do not approximate a trailing initialism ("open a" vs OpenAI).
    if (mixed.test(term) && !term.includes('_') && !/[A-Z]{2,}$/.test(term)) names.push({ term });
  }
  const people = visibleNames(terms);
  if (!forms.size && !names.length && !people) return;
  const sounds = indexSounds(names);
  // One z/zh, c/ch or s/sh substitution inside a visible technical term.
  // Never expand a person's name or a global dictionary entry. soundMatch
  // still requires identical outer characters and just one changed Hanzi.
  for (const [key, term] of [...sounds.sounds]) {
    if (!term || !technical.test(term)) continue;
    const parts = key.split('.');
    for (let i = 1; i < parts.length - 1; i++) {
      const syllable = parts[i];
      if (!/^[zcs]/.test(syllable)) continue;
      const variant = [...parts];
      variant[i] =
        syllable[1] === 'h' ? syllable[0] + syllable.slice(2) : syllable[0] + 'h' + syllable.slice(1);
      const alternate = variant.join('.');
      const old = sounds.sounds.get(alternate);
      sounds.sounds.set(alternate, old === undefined || old === term ? term : null);
    }
  }
  return { forms, sounds, people };
}

function soundMatch(heard, term, text) {
  if (/^[A-Za-z]/.test(term)) {
    const source = compact(heard);
    if (Math.abs(term.length - source.length) > 2) return false;
    // A single initial followed by a proper noun, or a compound with
    // one complete matching component. A loose sound key alone is unsafe.
    if (/^[A-Z]{2}[a-z]+$/.test(term))
      return source.startsWith(compact(term.slice(0, 3))) && source.endsWith(compact(term.slice(-2)));
    const pair = term.match(/^([A-Za-z]{4,})([A-Z][a-z]{2,})$/);
    return !!pair && (source.startsWith(compact(pair[1])) || source.endsWith(compact(pair[2])));
  }
  if (term.length === 3) return plausibleName(text, heard, term);
  // For longer Chinese technical terms only repair one homophone in the
  // term. Its first and last characters must agree.
  return (
    technical.test(term) &&
    heard[0] === term[0] &&
    heard.at(-1) === term.at(-1) &&
    [...term].filter((ch, i) => ch !== heard[i]).length === 1
  );
}

export function screenMatches(index, text, context, hit) {
  if (!index || text.length > 4000) return [];
  const { forms, sounds } = index;
  const reserved = new Map();
  for (const { term, aliases = [] } of hit.dictionary) {
    for (const word of [term, ...aliases]) {
      const key = compact(word);
      reserved.set(key, !reserved.has(key) || reserved.get(key) === term ? term : null);
    }
  }
  const matches = new Map();
  const code = writingContext(context) === 'code';
  function offer(heard, term) {
    if (!term || heard === term) return;
    const key = compact(heard);
    if (reserved.has(key) && reserved.get(key) !== term) return;
    if (heard.split(/[ -]+/).some((word) => word !== heard && reserved.has(compact(word)))) return;
    const old = matches.get(heard);
    matches.set(heard, old === undefined || old === term ? term : null);
  }
  for (const [heard, term] of personMatches(index.people, text)) offer(heard, term);
  if (forms.size)
    mapUnprotected(text, (part) => {
      for (const [run] of part.matchAll(/[a-z0-9_]+(?:[ -]+[a-z0-9_]+)*/gi)) {
        const words = [...run.matchAll(/[a-z0-9_]+/gi)];
        for (let i = 0; i < words.length; i++) {
          if (/[\d_]/.test(words[i][0])) continue;
          let key = '';
          for (let j = i; j < words.length && j < i + 10; j++) {
            key += words[j][0].toLowerCase();
            if (key.length > 32 || /[\d_]/.test(words[j][0])) break;
            const term = forms.get(key);
            if (!term) continue;
            const heard = run.slice(words[i].index, words[j].index + words[j][0].length);
            if (acronym.test(term) && !isAbbreviation(heard, term)) continue;
            if (term.includes(' ') && !heard.includes(' ')) continue;
            if (
              term.includes('_') &&
              (!code || heard.toLowerCase() !== term.replaceAll('_', ' ').toLowerCase())
            )
              continue;
            offer(heard, term);
          }
        }
      }
      return part;
    });
  if (sounds.sounds.size) {
    for (const { heard, term } of suggestionsFor(text, [sounds], hit.dictionary)) {
      if (!forms.has(compact(heard)) && soundMatch(heard, term, text)) offer(heard, term);
    }
  }
  return [...matches].filter(([, term]) => term);
}
