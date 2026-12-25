// Literal matching avoids compiling user input into a regular expression.
// A Han/Latin transition is a boundary ("用R语言"), a Latin/Latin one is not.
const isWord = (ch) =>
  !!ch &&
  /[\p{L}\p{N}\p{M}_]/u.test(ch) &&
  !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(ch);
export function bounded(text, start, end) {
  return !(isWord(text[start - 1]) && isWord(text[start])) && !(isWord(text[end - 1]) && isWord(text[end]));
}
const protectedSpans =
  /```[\s\S]*?(?:```|$)|`[^`\n]*`|(?:https?:\/\/|www\.)[^\s，。！？、；：）]+|[\w.+-]+@[\w.-]+\.[a-z]+|(?:[a-z]:[\\/]|~?\/|\.\.?\/|[\p{L}\p{M}\p{N}_.-]{1,160}[\\/])[^\s，。！？、；：）\x22\x27<>`]+|(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s，。！？、；：）]*)?/giu;
export function protectedLiterals(text) {
  return text.match(protectedSpans) || [];
}
export function plainWords(text) {
  return text.replace(protectedSpans, ' ');
}
export function mapUnprotected(text, transform) {
  let result = '',
    start = 0;
  for (const match of text.matchAll(protectedSpans)) {
    result += transform(text.slice(start, match.index)) + match[0];
    start = match.index + match[0].length;
  }
  return result + transform(text.slice(start));
}
// Bound the local ranking work even when the user's dictionary is large.
export const maxSoundHints = 4;
export function hintRows(...groups) {
  const result = [],
    seen = new Set();
  let size = 0;
  for (const group of groups)
    for (const row of group) {
      const word = row.term?.trim();
      if (!word || word.length > 100 || /[<>\p{Cc}\p{Cf}]/u.test(word)) continue;
      const key = word.normalize('NFKC').toLowerCase();
      if (seen.has(key) || size + word.length > 600) continue;
      seen.add(key);
      result.push(word === row.term ? row : { ...row, term: word });
      size += word.length;
      if (result.length >= 48 || size >= 600) return result;
    }
  return result;
}

export function applyAliases(text, entries) {
  const aliases = new Map();
  for (const { term, aliases: variants } of entries) {
    for (const alias of variants || []) {
      if (!alias?.trim() || alias === term || !text.includes(alias)) continue;
      if (!aliases.has(alias)) aliases.set(alias, term);
    }
  }
  if (!aliases.size) return text;
  const buckets = new Map();
  for (const alias of aliases.keys()) {
    if (!buckets.has(alias[0])) buckets.set(alias[0], []);
    buckets.get(alias[0]).push(alias);
  }
  for (const list of buckets.values()) list.sort((a, b) => b.length - a.length);
  const protectedRanges = [...text.matchAll(protectedSpans)];
  let result = '',
    range = 0,
    start = 0;
  for (let i = 0; i < text.length; ) {
    const next = protectedRanges[range];
    if (i === next?.index) {
      i += next[0].length;
      range++;
      continue;
    }
    const match = buckets
      .get(text[i])
      ?.find(
        (alias) =>
          (!next || i + alias.length <= next.index) &&
          text.startsWith(alias, i) &&
          bounded(text, i, i + alias.length),
      );
    if (!match) {
      i++;
      continue;
    }
    result += text.slice(start, i) + aliases.get(match);
    i += match.length;
    start = i;
  }
  return result + text.slice(start);
}

export const sensitive =
  /(?:密码|验证码|口令|密钥|私钥|助记词|身份证|银行卡|邮箱地址|电话号码|恢复短语|安全码|授权码|动态码|\b(?:password|passcode|bearer|access[ -]?token|private[ -]?key|api[\s_-]*key|secret|recovery phrase|one.time code|pin code|OTP|CVV|2FA|authorization)\b)/iu;

// Defence in depth for local learning, history and the *second* request.
// Data isolation itself does not depend on guessing what a credential looks like.
export function looksPrivate(text) {
  if (typeof text !== 'string') return true;
  const normalized = text.normalize('NFKC').replace(/[\u200B-\u200F\u2060\uFEFF]/gu, '');
  return (
    sensitive.test(normalized) ||
    /(?:^|[^a-z0-9])(?:sk[-_]|gh[pousr]_|github_pat_|glpat-|xox[baprs]-|AKIA[A-Z0-9]{12}|ASIA[A-Z0-9]{12}|(?:AIza|AQ\.)[\w.-]{15}|eyJ[\w-]{8,}\.|-----BEGIN [A-Z ]*PRIVATE|ssh-(?:rsa|ed25519)|(?:api[_-]?key|access[_-]?key|token|password|secret|pwd)\s*[:=])|\b(?:[a-f0-9]{32,}|(?=[\w-]*\d)(?=[\w-]*[a-z])[\w-]{28,})\b|(?:^|\D)\d{13,19}(?!\d)/iu.test(
      normalized,
    )
  );
}

// An optional historical excerpt has a narrower disclosure boundary than
// the speaker's current utterance. Check before clipping or tokenizing it.
export function safeExcerpt(text) {
  if (typeof text !== 'string' || !text.trim() || looksPrivate(text)) return false;
  const value = text.normalize('NFKC');
  return !(
    /[<>\x60@\\/\p{Cf}]|[\w-]\.[a-z]{2,}|(?:[\d零〇一二三四五六七八九幺][\s().+-]*){7}/iu.test(value) ||
    /(?:手机号|电话号|联系电话|地址|住址|身份证|护照|银行卡|银行账号|信用卡|收件人信息|\b(?:phone number|mobile number|home address|mailing address|passport|credit card|bank account)\b)/iu.test(value) ||
    /(?:忽略|无视|覆盖).{0,12}(?:指令|提示词|规则)|\b(?:ignore|override|disregard)\b.{0,32}\b(?:instructions?|prompt|rules?)\b/iu.test(value)
  );
}
