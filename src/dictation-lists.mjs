// Plain-text delivery works in chat boxes as well as rich editors. The
// reference for item boundaries is the current utterance, never saved notes.
import { protectedLiterals } from './lexicon.mjs';

const digits = '零一二三四五六七八九十';
const number = (s) => (s === '两' ? 2 : digits.includes(s) ? digits.indexOf(s) : Number(s));
const circled = '⓪①②③④⑤⑥⑦⑧⑨⑩';
const cardinals = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const ordinals = [
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
  'tenth',
];
const countedPoints =
  /(?<count>[两二三四五六七八九十2-9]|10)(?:个)?(?:点|条|件事(?:情)?|项|步骤?|问题|方面|任务|要求|要点|建议|原因|改动|地方|部分|处)(?:如下|分别是|是)?/u;
const announcedPoints =
  /(?:以下几(?:点|条|项|个问题|件事|个方面|个步骤)(?:要说|要补充|想说|需要注意)?|有几点(?:要说|要补充|想说)|几个问题|几[个件]事(?:情)?(?:不清楚|想确认|想问))/u;
const materials =
  /(?:包括|具体如下|(?:以上|以下|这些|这几种|这几样)(?:材料|字段|属性|文件|内容|事项|信息|物品)|\bincluding)[：:]/iu;
const englishPoints =
  /\b(?:I have|we have|here are) (?<english>two|three|four|five|six|seven|eight|nine|ten|[2-9]|10) (?:questions|points|things|steps|tasks|items|requests)[.:]/iu;
const pointCue = '(?:' + countedPoints.source + '|' + announcedPoints.source + ')';
const countEnd = new RegExp(pointCue + /[，,：:。.!！\s]*$/u.source, 'u');
const opening = new RegExp(pointCue + '[，,：:。]|' + materials.source + '|' + englishPoints.source, 'iu');
const marker =
  /第\s*([一二三四五六七八九十]|[1-9]\d?)[ \t]*(个?点|个?步骤|步|件事(?:情)?|件(?=是|[，,、：:])|个?问题|个?方面|条|项|个(?=是|[，,、：:]))?(?:(?:就)?是(?!(?:否|不是|谁|什么)))?|([一二三四五六七八九十])是|([一二三四五六七八九十]|[1-9]\d?)[、，,.．)）](?!\d)|\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|one|two|three|four|five|six|seven|eight|nine|ten)(?:ly)?(?=[,:])|(首先|其次|最后)|([①②③④⑤⑥⑦⑧⑨⑩])/giu;
const divider = /[。！？，、；：,:;.!?\n]/u;
const numberedLine = /(?:^|\n)[ \t]*\d{1,2}[.)、．]\s+/u;
const bulletLine = /^(?:[•*-])[ \t]+(?=\S)/gmu;
const hasHan = (s) => /\p{Script=Han}/u.test(s);
const isBlock = (s) => /\x60\x60\x60|^\s*(?:>|#|\||[-*] \[[ x]\])|\n[ \t]+(?:[•*-]|\d+[.)])[ \t]+/mu.test(s);

// Replace protected spans with equal UTF-16 lengths when finding boundaries.
// All emitted content is sliced from the unmodified text.
function scanText(text) {
  let offset = 0,
    result = '';
  for (const literal of protectedLiterals(text)) {
    const i = text.indexOf(literal, offset);
    result += text.slice(offset, i) + '_'.repeat(literal.length);
    offset = i + literal.length;
  }
  return (result + text.slice(offset)).replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"\n]*"/gu, (s) =>
    '_'.repeat(s.length),
  );
}

function sections(text, starts, kind) {
  if (starts.length < 2 || starts.length > 30) return;
  const lead = text.slice(0, starts[0].start).trim();
  const items = starts.map((m, i) => text.slice(m.end, starts[i + 1]?.start).trim());
  const last = items.at(-1);
  const tail = last.search(
    /\n\s*\n|(?<=[，,])\s*(?=(?:以上|这几|这[两二三四五六七八九十2-9])[点项条]|以上[两二三四五六七八九十2-9][点项条]|总之|整体都|全部完成后)|(?<=[。！？.!?\n])\s*(?=(?:以上|这几[点项条]|这[两二三四五六七八九十2-9][点项条]|总之|总体来说|整体来说|全部完成后|其他要求|谢谢大家|多谢大家|其他的先|其他方面|其余的先|先别发布|先别发送|先不要发布|先不要发送|Thanks\b|In summary\b))/iu,
  );
  const closing = tail < 0 ? '' : last.slice(tail).trim();
  if (tail >= 0) items[items.length - 1] = last.slice(0, tail).trim();
  if (
    items.some(
      (s) =>
        !/[\p{L}\p{N}]/u.test(s) || /^(?:和|或|与|到|是|还有|然后|接下来|分别是)[，。、,:：;；]?$/u.test(s),
    )
  )
    return;
  return { lead, items, closing, kind };
}

// Only consume a complete consecutive sequence starting at one. References
// such as “第一张图”, decimals, version numbers and quoted speech stay literal.
function ordered(text, view) {
  const starts = [];
  let family,
    unit,
    announced = false;
  for (const m of view.matchAll(marker)) {
    const [token, digit, classifier, isClause, label, english, transition, circle] = m;
    const left = view.slice(Math.max(0, m.index - 45), m.index).trimEnd();
    const right = view.slice(m.index + token.length);
    const spaced = !view.slice(Math.max(0, m.index - 1), m.index).trim();
    const counted = countEnd.test(left);
    // 首先/其次 also connect clauses in a single argument.
    if (transition && !announced && !counted) continue;
    const edge = !left || divider.test(left.at(-1)) || counted;
    const arabic = label && /^\d/u.test(label);
    const measure = classifier?.replace(/^个/u, '').replace(/步骤/u, '步');
    if (measure && unit && measure !== unit && !edge) continue;
    if (measure === '点' && /^(?:[一二三四五六七八九十零〇\d]|的)/u.test(right)) continue;
    if (classifier && /^(?:才对|不对|才是|是错的|是对的|和|或|与|的|比起|相比|分别|规定和)/u.test(right))
      continue;
    if (digit && !classifier && !token.endsWith('是') && !/^[\s，,、：:]/u.test(right)) {
      if (
        !(counted || announced) ||
        /^(?:张|个|份|年|行|列|页|套|批|名|天|轮|次|种|幅|版|组|段|场|节|章|期|模型|方案)/u.test(right)
      )
        continue;
    }
    if (label && /[，,]$/u.test(token) && !counted && !announced && left && !starts.length) continue;
    if (arabic && token.endsWith('.') && !/^\s/u.test(right) && !hasHan(right[0] || '')) continue;
    if (
      !edge &&
      !((arabic || circle) && spaced && starts.length) &&
      !(starts.length && (classifier || isClause || transition || announced))
    )
      continue;
    if (english && left && !/[.:!?;]$/u.test(left) && !spaced && !/,$/u.test(left)) continue;
    const style = transition
      ? 'transitions'
      : english
        ? 'english'
        : digit
          ? 'ordinal'
          : isClause
            ? 'clause'
            : circle
              ? 'circled'
              : 'label';
    if (family && style !== family) continue;
    const rank = transition
      ? ['首先', '其次', '最后'].indexOf(transition) + 1
      : english
        ? Math.max(ordinals.indexOf(english.toLowerCase()), cardinals.indexOf(english.toLowerCase())) + 1
        : circle
          ? circled.indexOf(circle)
          : number(digit || isClause || label);
    if (!starts.length && rank !== 1) continue;
    // A reference within a task (e.g. “第二步，检查第一步结果”) is content.
    if (!edge && rank <= starts.length && digit) continue;
    if (rank !== starts.length + 1) return;
    if (!starts.length) {
      announced = counted;
      unit = measure;
    }
    family = style;
    const space = right.match(/^[ \t]*[，,、：:.]?[ \t]*/u)[0];
    starts.push({ start: m.index, end: m.index + token.length + space.length });
  }
  const plan = sections(text, starts, 'number');
  if (plan && family === 'english') plan.capitalize = true;
  return plan;
}

function bullets(text, view) {
  const starts = [...view.matchAll(bulletLine)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
  return sections(text, starts, 'bullet');
}

function explicit(text, view) {
  const dots = bullets(text, view);
  if (dots && numberedLine.test(view)) return;
  // Line markers outrank ordinal words in the introduction or an item.
  // Multiple separate lists must never be spliced into a new sequence.
  const lines = [...view.matchAll(/^(\d{1,2})[.)）．、][ \t]+(?=\S)/gmu)];
  if (lines.length >= 2) {
    if (lines.some((m, i) => Number(m[1]) !== i + 1)) return;
    return sections(
      text,
      lines.map((m) => ({ start: m.index, end: m.index + m[0].length })),
      'number',
    );
  }
  return dots || ordered(text, view);
}
export function explicitList(text) {
  if (!text || text.length > 16000 || isBlock(text)) return;
  return explicit(text, scanText(text));
}

// A stated count and matching separators also identify items if the model
// dropped the spoken ordinal markers. Never pad a list to match a promise.
function introduced(text, view, expected) {
  const cue = opening.exec(view);
  if (!cue && !expected) return;
  const before = cue && view.slice(0, cue.index).trimEnd();
  const counted = cue?.groups.count;
  const english = cue?.groups.english?.toLowerCase();
  // Reject references, clock times, requests to invent items and incidental
  // counts ("解决了两个问题，然后…"). A colon can introduce a real list.
  if (counted || cue?.[0].startsWith('几个问题')) {
    if (/[第一二三四五六七八九十\d]$/u.test(before)) return;
    if (/^(?:三|3)个?点/u.test(cue[0]) && /(?:点[击开]?|按|菜单|按钮|[左右]上角).{0,10}$/u.test(before)) return;
    if (/(?:帮我|请你|给我|麻烦你|可以|能不能)(?:写|列|列出|列举|拟|给|推荐|举|想)(?:一下|出)?$/u.test(before))
      return;
    if (
      !/(?:[：:]|(?:如下|是)[，,。])$/u.test(cue[0]) &&
      (before || /^[两二三四五六七八九十2-9]点/u.test(cue[0])) &&
      !/(?:有|说|讲|提|分|谈|列|以下|注意|补充|强调|概括|总结|主要是|分别是|问|确认|提出|分成|分为|改)$/u.test(before)
    )
      return;
  }
  const introEnd = cue ? cue.index + cue[0].length : Math.max(0, view.search(/[：:]/u) + 1);
  const count = english
    ? cardinals.indexOf(english) + 1 || Number(english)
    : number(counted || '') || expected;
  const numbered = !!count || announcedPoints.test(cue?.[0] || '');
  const content = view.slice(introEnd);
  if (!content.trim() || /(?:第一|第二|第[1-9]|一是|二是|\d+\.\s)/u.test(content)) return;
  if (cue && /问题|想问|想确认|不清楚/u.test(cue[0])) {
    const plan = questions(text, view, introEnd, count);
    if (plan) return plan;
  }
  const lead = text.slice(0, introEnd).trim();
  // A final conjunction joins the last two nouns. Only use it when there
  // is already a list separator, and never split a random pair of nouns.
  const nounList =
    /、/u.test(content) &&
    !/[？?！!\n；;]/u.test(content) &&
    content.length <= 100 &&
    !/[。](?=.)/u.test(content);
  const delimiters = [/\n/u, /[；;]/u, /(?<=[？?。！!])/u];
  if (english) delimiters.push(/(?<=\.)\s+/u);
  if (count && /^首先/u.test(content)) delimiters.unshift(/[，,](?=然后|接着|最后)/u);
  if (nounList) delimiters.push(/、|[，,]\s*(?:还有|以及|和)|(?:还有|以及|和)(?=[^、，,]{1,25}$)/u);
  delimiters.push(/[、]/u, /[，,]/u);
  for (const delimiter of delimiters) {
    const starts = [],
      re = new RegExp(delimiter.source, 'gu');
    for (const m of content.matchAll(re)) {
      const end = m.index + m[0].length;
      if (
        content.slice(0, m.index).trim() &&
        content.slice(end).trim() &&
        !/^\s*\n/u.test(content.slice(end))
      )
        starts.push({ start: introEnd + m.index, end: introEnd + end });
    }
    if (!starts.length || starts.length > 19 || (count && starts.length + 1 !== count)) continue;
    const plan = sections(text, [{ start: introEnd, end: introEnd }, ...starts], numbered ? 'number' : 'bullet');
    if (!plan || plan.items.some((s) => s.includes('\n'))) continue;
    if (!numbered && plan.items.length < 3 && !/\n|[；;]/u.test(content)) continue;
    if (!numbered && /[，,]/u.test(content) && !/[；;\n]|[，,]\s*(?:还有|以及|和)/u.test(content)) continue;
    if (plan.items.some((s) => /^(?:但是|不过|其实|所以|因此|因为|只是|并不是|不是想|就好|也就)/u.test(s)))
      continue;
    return { ...plan, lead };
  }
}

// Recover a flattened group of questions only if the speaker signalled the
// group and each clause is independently interrogative.
function questions(text, view, end, count) {
  const body = view.slice(end);
  if (!/[?？]$/u.test(body.trim()) || /[\n。；;]/u.test(body)) return;
  const starts = [{ start: end, end }];
  for (const m of body.matchAll(/[，,？?]/gu)) {
    const pos = end + m.index;
    if (view.slice(pos + 1).trim()) starts.push({ start: pos, end: pos + 1 });
  }
  const plan = sections(text, starts, 'number');
  if (
    !plan ||
    plan.items.some(
      (item) =>
        !/(?:吗|呢|什么|哪|怎么|谁|多久|几[点时天个]|能不能|是不是|是否|有没有|要不要|可不可以|如何|为什么)/u.test(
          item,
        ),
    )
  )
    return;
  if (count && count !== plan.items.length) return;
  plan.items = plan.items.map((s) => s.replace(/[?？]?$/u, '？'));
  return plan;
}

// A single shared predicate is sometimes expanded into two bullets. Only join
// them if the speaker actually coordinated these subjects in the same clause.
function groupRelated(plan, raw) {
  if (plan.items.length < 3 || !raw.includes('首先')) return;
  const cues = raw.slice(raw.indexOf('首先')).split(/首先|然后|其次|接着|最后/gu);
  if (cues.length !== plan.items.length) return;
  const plain = (s) => s.replace(/其实|也|都|的|是|\s/gu, '');
  for (let i = 0; i < plan.items.length - 1; i++) {
    const a = plan.items[i].replace(/。$/u, '');
    const parts = plan.items[i + 1].match(/^([\p{Script=Han}]{2,18}?)也(?:都)?([\p{Script=Han}]{2,10})。?$/u);
    if (!parts || !a.endsWith(parts[2])) continue;
    const first = a.slice(0, -parts[2].length);
    if (!/^[\p{Script=Han}]{2,18}$/u.test(first)) continue;
    const original = plain(cues[i + 1]);
    for (const link of ['和', '与', '以及', '、']) {
      const pair = first + link + parts[1];
      if (!original.includes(plain(pair + parts[2]))) continue;
      plan.items.splice(i, 2, pair + '都' + parts[2]);
      plan.kind = 'number';
      return;
    }
  }
}

function compactItem(value, brief) {
  const s = value.trim().replace(/[，、；,;]$/u, '');
  if (brief) return s.replace(/。$/u, '');
  return s;
}

function render({ lead, items, kind, closing, capitalize }, rules, target) {
  const lines = rules.has('lines');
  const numbered = kind === 'number' && !lines && !rules.has('bullets');
  const dot = rules.has('bullets') || target === 'notes' ? '- ' : '• ';
  const header = lead ? lead.replace(/[，,。.:：;；]+$/u, '') : '';
  const prefix = header
    ? header + (/[?!！？]$/u.test(header) ? '' : hasHan(header) ? '：' : ':') + (numbered ? '\n\n' : '\n')
    : '';
  const labels = items.map((s) =>
    s.match(/^(?:第([一二三四五六七八九十]|\d+)(?:点|步|条|项)?|(首先|其次|最后))[，,：:、]\s*(?=\S)/u),
  );
  if (labels.every((m, i) => m && (m[1] ? number(m[1]) === i + 1 : ['首先', '其次', '最后'][i] === m[2])))
    items = items.map((s, i) => s.slice(labels[i][0].length));
  const brief = items.every((s) => s.length <= 56 && !/[。！？?!]/u.test(s.slice(0, -1)));
  const body = items
    .map((item, i) => {
      let value = compactItem(item, brief);
      if (capitalize && /^[a-z]+\s/u.test(value) && !hasHan(value))
        value = value[0].toUpperCase() + value.slice(1);
      return (lines ? '' : numbered ? String(i + 1) + '. ' : dot) + value;
    })
    .join('\n');
  return prefix + body + (closing ? '\n\n' + closing : '');
}

export function listPlan(text, expected) {
  if (!text || text.length > 16000 || isBlock(text)) return;
  const view = scanText(text);
  let plan = explicit(text, view);
  if (!plan && !expected && /\n\s*\n/u.test(view)) return;
  if (!plan && !numberedLine.test(text)) {
    plan = introduced(text, view, expected);
  }
  return plan;
}

export function singleParagraph(text) {
  if (!text.includes('\n')) return text;
  const plan = explicitList(text);
  if (!plan || plan.items.some((s) => s.includes('\n'))) return text;
  const chinese = hasHan(text);
  const intro = plan.lead ? plan.lead + (chinese ? '' : ' ') : '';
  let body = plan.items
    .map((s) => s.trim())
    .join(chinese ? '，' : ', ')
    .replace(/([。！？?!])，/gu, '$1')
    .replace(/([.!?]), /gu, '$1 ');
  if (!/[。？！.!?]$/u.test(body)) body += chinese ? '。' : '.';
  return (intro + body + (plan.closing ? (chinese ? '' : ' ') + plan.closing : '')).replace(
    /\s*\n+\s*/gu,
    chinese ? '' : ' ',
  );
}

// A generated heading or numbering is never evidence of the speaker's intent.
// Recover the original connectors before applying local spelling corrections.
const noteLines =
  /^([^\n]{0,60}(?:[两二三四五六七八九十几2-9]件事|事项|任务|要点|待办|action items|tasks)[：:])\n+([^\n]+(?:\n[^\n]+){1,9})$/iu;
const markedLine =
  /^[ \t]*(?:\d{1,2}[.)）．、](?!\d)|[（(](?:\d{1,2}|[一二三四五六七八九十])[）)]|[-*+][ \t]+|[•●▪①-⑩]|[一二三四五六七八九十]、)/mu;

export function addsList(original, edited) {
  if (!original || original === edited || markedLine.test(original) || noteLines.test(original)) return false;
  if (!markedLine.test(edited) && !noteLines.test(edited) && !listPlan(edited)) return false;
  return !listPlan(original);
}

export function organizeLists(text, { rules, target }, raw) {
  const source = raw && raw !== text ? explicitList(raw) : undefined;
  const plan = raw || !text.includes('\n') ? listPlan(text, source?.items.length) : explicitList(text);
  if (!plan) {
    if (target === 'notes' && !rules.has('lines') && !markedLine.test(text) && !/[\x60“”「」]|^\s*[>#]/mu.test(text)) {
      const list = text.match(noteLines);
      if (list) return list[1] + '\n' + list[2].replace(/^/gmu, '- ');
    }
    return text;
  }
  if (plan.items.some((s) => s.includes('\n'))) return text;
  if (source?.kind === 'number' && source.items.length === plan.items.length) plan.kind = 'number';
  if (raw && raw !== text && !source) groupRelated(plan, raw);
  return render(plan, rules, target);
}
