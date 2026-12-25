import { looksPrivate } from './lexicon.mjs';
// Compare two versions of a single user-edited dictation. Never infer an alias from a correction.
export function isFactChange(value) {
  return /(?:^|\s)\d+(?:[.,]\d+)?(?:\s|$)|(?:星期|周|礼拜)[一二三四五六日天]|今天|明天|昨天|早上|上午|下午|晚上|现在|必须|暂缓|拒绝|没有|确认付款|取消|延期|别|否|未|不|\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow|yesterday|no|not|never|must|cannot|won't|don't|approve|reject|cancel|yes|false|true)\b/iu.test(
    value,
  );
}
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
function parts(value) {
  return [...segmenter.segment(value)].map((x) => x.segment);
}
export function changedWords(before, after) {
  const a = parts(before),
    b = parts(after);
  let start = 0,
    end = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  while (end < a.length - start && end < b.length - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const changed = (tokens) => tokens.slice(start, tokens.length - end).join('');
  return { a, start, end, original: changed(a), replacement: changed(b) };
}
export function correctedTerm(before, after, { anchored = false } = {}) {
  if (
    typeof before !== 'string' ||
    typeof after !== 'string' ||
    !before ||
    !after ||
    before === after ||
    looksPrivate(before) ||
    looksPrivate(after) ||
    Math.max(before.length, after.length) > 4000 ||
    Math.abs(before.length - after.length) > 32
  )
    return '';
  const { a, start, end, original, replacement: term } = changedWords(before, after);
  // For passive learning require matching text on both sides in the original inserted span.
  if (anchored && (a.slice(0, start).join('').length < 2 || a.slice(a.length - end).join('').length < 2))
    return '';
  if (isFactChange(original) || isFactChange(term)) return '';
  if (!original || !term || term === original || original.length > 48 || term.length > 36) return '';
  if (!/^\p{L}[\p{L}\p{M}\p{N}’'-]+$/u.test(term) || !/^[\p{L}\p{M}\p{N} '’-]+$/u.test(original)) return '';
  if (/[\p{Script=Han}]/u.test(term) && [...term].length > 8) return '';
  if (
    /\d{4,}/.test(term) ||
    /^(?:sk-|ghp|xox|http)/i.test(term) ||
    /[@/:.]/.test(a.slice(Math.max(0, start - 1), start).join('')) ||
    /^[@/:]/.test(a[a.length - end] || '')
  )
    return '';
  if (original.trim().split(/\s+/).length > 3 || a.length - start - end > 5) return '';
  return term;
}
