// Transient spellings only. A sound-alike must occupy a person slot in
// this utterance and resolve to one visible name. No global aliases.
import { bounded, mapUnprotected } from './lexicon.mjs';
import { syllables } from './phonetics.mjs';

const excluded = new Set(
  `Will May June April August March Mark Page View Edit Home Help Done Next More Copy
  Save File Open Send Mail Message Chat Prompt Text Dear Thanks Hello Best Regards Professor Doctor Director
  Course Management Program Programmes School Team Today Yesterday Monday Tuesday Wednesday Thursday Friday
  Saturday Sunday Model Code Notes Account Search Tools Project Window Update New Title General Settings`.split(
    /\s+/,
  ),
);
const key = (term) =>
  term
    .toLowerCase()
    .replace(/ee/g, 'i')
    .replace(/ph/g, 'f')
    .replace(/c(?=[aou])/g, 'k')
    .replace(/y$/g, 'i');
const consonants = (term) => key(term).replace(/[aeiou]/g, '');
export function visibleNames(terms) {
  const words = new Map();
  for (const term of terms) {
    if (!/^[A-Z][a-z]{2,15}(?: [A-Z][a-z]{2,15})?$/.test(term)) continue;
    for (const part of term.split(' ')) {
      if (part.length < 4 || excluded.has(part)) continue;
      const full = key(part);
      // A final stop or nasal may be inaudible before a Mandarin particle.
      const short = full.replace(/(?<=[aeiou])[dtn]$/, '');
      words.set(part, { term: part, full, short, skeleton: consonants(part) });
    }
  }
  if (words.size) return { words: [...words.values()], exact: new Set(terms.map((s) => s.toLowerCase())) };
}

const address =
  /(?:发给|发送给|寄给|写给|抄送给?|转交给|提交给|联系|通知|转告|问问|询问|请教|回复|邀请|找一下|问一下|请问|问|找|收件人(?:是|为)?|\b(?:dear|cc|email|contact|ask|invite|send to))\s*$/iu;
const weak = /(?:应该是|可能是|还是|就是|说的?是?|指的?是?|[和与及、])\s*$/u;
const title = /^(?:老师|教授|先生|女士|同学|博士|主任|导师|本人|医生|经理|这个人|这位)/u;
const reference =
  /^(?:的|指的?|说的?|就是|是|肯定|当然|应该|明明|其实|，|,|\s){0,8}(?:这个人|这位|那个人|那位)/u;
const end =
  /^(?:$|[^\p{L}\p{N}_]|的|了|吧|呀|啊|吗|呢|嘛|来|去|和|与|或|还|再|说|帮|看|负责|确认|处理|回复|一起|跟|发邮件|写邮件|打电话|做|先|开会|讨论)/u;
const ordinary =
  /[的了吧呢吗嘛呀啊和与或]$|^(?:[那哪这几一两]位|南纬|难为|南围|单位|地位|两位|各位|各自|大家|老师|同学|自己|本人|对方|别人|那个|这个|他们|我们|你们)/u;

// Use entire syllables. Mandarin often renders /v/ as "wei", and adds
// a vowel after a final consonant. Never search arbitrary Han substrings.
function readings(word) {
  const parts = syllables(word).map((s) => s.replace(/^wei$/, 'vi').replace(/^sh/, 's'));
  if (parts.length > 2) parts[parts.length - 1] = parts.at(-1).replace(/^([dtks])e$/, '$1');
  const joined = parts.join('');
  return new Set([joined, joined.replace(/([aeiou])n(?=v)/g, '$1')]);
}

function resolve(people, heard, explicit) {
  const latin = /^[a-z]+$/i.test(heard);
  const lower = heard.toLowerCase();
  if (latin) {
    const literal = people.words.find((p) => p.term.toLowerCase() === lower);
    if (literal) return literal.term;
    // A longer visible name still makes an abbreviation ambiguous even if
    // it would be too long to qualify as the proposed completion itself.
    if (people.words.filter((p) => p.term.toLowerCase().startsWith(lower)).length > 1) return;
  }
  // Never reinterpret a literal on-screen acronym or Chinese spelling.
  if (people.exact.has(lower)) return;
  const sounds = latin ? null : readings(heard);
  const choices = people.words.filter(({ full, short, skeleton, term }) => {
    if (!latin) return sounds.has(full) || (short.length >= 4 && sounds.has(short));
    if (term.toLowerCase().startsWith(lower) && term.length - heard.length <= 2)
      return heard.length >= 4 || (explicit && /^[A-Z]{3}$/.test(heard));
    return (
      explicit &&
      /^[A-Z][a-z]{3,}$/.test(heard) &&
      Math.abs(term.length - heard.length) <= 1 &&
      skeleton.length >= 3 &&
      consonants(heard) === skeleton
    );
  });
  if (choices.length === 1) return choices[0].term;
}

export function personMatches(people, text) {
  if (!people) return [];
  const parts = [];
  mapUnprotected(text, (part) => {
    parts.push(part);
    return part;
  });
  const found = [],
    anchored = new Set(),
    checked = new Map();
  for (const part of parts) {
    if (
      !/(?:给|送|联系|通知|转告|问|请|回复|告诉|邮箱|找|收件人|是|[和与及、]|说|指|老师|教授|先生|女士|同学|博士|主任|导师|本人|医生|经理|个人|这位|那位|dear|cc|email|contact|ask|invite|send to)/iu.test(
        part,
      )
    )
      continue;
    for (const match of part.matchAll(/[a-z]+|[\u3400-\u9fff]/giu)) {
      const start = match.index,
        latin = /^[a-z]/i.test(match[0]);
      if (
        latin &&
        (match[0].length < 3 || match[0].length > 16 || !bounded(part, start, start + match[0].length))
      )
        continue;
      const left = part.slice(Math.max(0, start - 15), start);
      const direct = address.test(left),
        related = weak.test(left);
      for (const n of latin ? [match[0].length] : [4, 3, 2]) {
        const heard = part.slice(start, start + n);
        if (!latin && (heard.length !== n || !/^[\u3400-\u9fff]+$/u.test(heard) || ordinary.test(heard)))
          continue;
        const right = part.slice(start + n, start + n + 22).trimStart();
        const explicit =
          title.test(right) ||
          reference.test(right) ||
          /^(?:刚刚|昨天|今天|已经|也)?(?:回复了?我|给我(?:发|写|回)|告诉我|是收件人|的邮箱)/u.test(right) ||
          (/给\s*$/u.test(left) && /^(?:[发写寄回](?:邮件|消息|短信|信)|打电话)/u.test(right));
        if (!explicit && (!(direct || related) || !end.test(right))) continue;
        const id = (explicit ? '1' : '0') + heard;
        if (!checked.has(id)) {
          if (checked.size >= 96) return [];
          checked.set(id, resolve(people, heard, explicit));
        }
        const term = checked.get(id);
        if (!term) continue;
        found.push({ heard, term, part, start, linked: /[和与及、]\s*$/u.test(left) });
        if (direct || explicit || (latin && heard.toLowerCase() === term.toLowerCase())) anchored.add(term);
        break;
      }
    }
  }
  // Coordinate names only after a resolved recipient. Other weak mentions
  // must repeat a name independently confirmed in this same utterance.
  const pairs = new Map();
  for (const [i, hit] of found.entries()) {
    const { heard, term, part, start, linked } = hit;
    const prev = found[i - 1];
    if (
      linked &&
      prev?.part === part &&
      anchored.has(prev.term) &&
      /^\s*[和与及、]\s*$/u.test(part.slice(prev.start + prev.heard.length, start))
    )
      anchored.add(term);
    if (!anchored.has(term) || heard === term) continue;
    const previous = pairs.get(heard);
    if (previous && previous.term !== term) return [];
    pairs.set(heard, { term, count: (previous?.count || 0) + 1 });
  }
  // A literal alias applies to every unprotected occurrence. Each start
  // position contributed at most one candidate above, so a count is enough
  // to veto other uses (e.g. the same two characters inside a longer word).
  const accepted = [];
  for (const [heard, { term, count }] of pairs) {
    let occurrences = 0;
    for (const part of parts)
      for (let j = part.indexOf(heard); j !== -1; j = part.indexOf(heard, j + 1))
        if (bounded(part, j, j + heard.length)) occurrences++;
    if (occurrences === count) accepted.push([heard, term]);
  }
  return accepted;
}
