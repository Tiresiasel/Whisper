// Local formatting, screen matches and personal vocabulary stay on this Mac.
// There is no provider, credential, network, or cross-app text access here.
import { applyAliases, looksPrivate, mapUnprotected, plainWords } from './lexicon.mjs';
import { plausibleName, parameterTerm } from './phonetics.mjs';
import { wordID } from './vocabulary.mjs';
import { personMatches } from './screen-names.mjs';
import { screenMatches } from './screen-context.mjs';
import { writingContext } from './writing-context.mjs';
import { addsList, organizeLists, singleParagraph } from './dictation-lists.mjs';
const compact = (value) => value.normalize('NFKC').toLowerCase().replace(/[\s-]/g, '');
const protectedWord = (term) => looksPrivate(term) || /[\p{Cc}\p{Cf}]/u.test(term);
function spellings(text, context, mode, { vocabulary, memory, settings, screen, forgottenWords }, feedback) {
  const hit = vocabulary.interpret(text, context, mode);
  const rules = hit.dictionary.filter((row) => !protectedWord(row.term));
  const alternatives = new Map();
  const offer = (heard, term) => {
    if (!heard || heard === term || protectedWord(term) || protectedWord(heard)) return;
    const previous = alternatives.get(heard);
    alternatives.set(heard, previous === undefined || previous === term ? term : null);
  };
  if (mode === 'dictate') {
    for (const { original, corrected } of memory.relevant(text, context)) offer(original, corrected);
    const active = new Set(vocabulary.forTarget(context).map((row) => row.term));
    if (memory.acronyms && /\p{Script=Han}/u.test(text)) {
      const caps = new Set(
        hit.dictionary
          .map((r) => r.term)
          .filter(
            (term) =>
              active.has(term) &&
              /^[A-Z]{3,8}$/.test(term) &&
              !/^(?:AND|ALL|CAN|THE|MAY|USE|FOR|TOO|NOT|YES|YOU|HAS|OUR|OUT|HOW|ARE|WAS|ONE|NEW|NOW|GET|END|ANY|LET|SET|ADD)$/.test(
                term,
              ),
          ),
      );
      for (const [heard] of text.matchAll(/[A-Za-z]{3,8}/g)) {
        if (caps.has(heard.toUpperCase())) offer(heard, heard.toUpperCase());
      }
    }
    for (const { heard, term } of hit.soundAlikes) {
      // Only known, unambiguous names with a local reason to favor this spelling.
      if (
        active.has(term) &&
        (/\p{Script=Han}/u.test(term)
          ? plausibleName(text, heard, term)
          : settings.alwaysWords?.includes(term) || /[a-z][A-Z]/u.test(term))
      )
        offer(heard, term);
    }
  }
  // Restore typography of known, distinctive names. Do not capitalize ordinary
  // words, rewrite acronyms like "IT" from "it", or touch a substring of a word.
  const names = new Map();
  for (const { term } of rules) {
    if (
      !/^[a-z][a-z -]{2,48}$/i.test(term) ||
      (!/[a-z][A-Z]/.test(term) && !settings.alwaysWords?.includes(term))
    )
      continue;
    const key = compact(term);
    names.set(key, !names.has(key) || names.get(key) === term ? term : null);
  }
  if (names.size) {
    for (const [phrase] of text.matchAll(/[a-z]+(?:[ -]+[a-z]+)*/gi)) {
      const parts = [...phrase.matchAll(/[a-z]+/gi)];
      for (let i = 0; i < parts.length; i++) {
        for (let j = i; j < parts.length && j < i + 4; j++) {
          const heard = phrase.slice(parts[i].index, parts[j].index + parts[j][0].length);
          const term = names.get(compact(heard));
          if (term) offer(heard, term);
        }
      }
    }
  }
  for (const [alias, term] of alternatives) if (term) rules.push({ term, aliases: [alias] });
  const restoredNames = new Set(),
    beforeScreen = rules.length;
  if (screen && mode === 'dictate') {
    // Personal spellings and conflicting edits take precedence. Keep all
    // changes in the same pass so a correction can never trigger another.
    for (const [heard, term] of screenMatches(screen, text, context, hit)) {
      if (alternatives.has(heard) || (forgottenWords?.length && forgottenWords.includes(wordID(term))))
        continue;
      if (protectedWord(term) || protectedWord(heard)) continue;
      rules.push({ term, aliases: [heard] });
      if (screen.people?.words.some((p) => p.term === term)) restoredNames.add(term);
    }
  }
  const result = applyAliases(text, rules);
  if (feedback && rules.length > beforeScreen)
    feedback.applied = result !== applyAliases(text, rules.slice(0, beforeScreen));
  if (!restoredNames.size) return result;
  return mapUnprotected(result, (part) =>
    part.replace(/[a-z0-9_]+/gi, (word, i) => {
      if (!restoredNames.has(word)) return word;
      const space = (ch) => (/\p{Script=Han}/u.test(ch || '') ? ' ' : '');
      return space(part[i - 1]) + word + space(part[i + word.length]);
    }),
  );
}
function preferences(settings, context, memory, editing, legacyStyle) {
  const manual = legacyStyle ?? (settings.appStyles?.[context.bundleId]?.trim() || settings.style?.trim() || '');
  const target = settings.adaptToApp === false ? 'neutral' : writingContext(context);
  const rules = new Set(manual ? [] : memory.conventionsFor(context));
  if (/no spaces?|without spaces?|不要空格|不加空格|不留空格|去掉空格/i.test(manual)) rules.add('join');
  else if (/spac(?:e|ing)|空格/i.test(manual)) rules.add('space');
  if (/no (?:final )?(?:period|full stop)|casual|compact|不[加要用]句号|去掉句号|口语/i.test(manual))
    rules.add('compact');
  else if (/period|full stop|formal|句号|正式/i.test(manual)) rules.add('period');
  if (/no bullet|plain lines|不加项目符号|分行/i.test(manual)) rules.add('lines');
  else if (/bullet|项目符号/i.test(manual)) rules.add('bullets');
  if (editing === 'organize' && /单段|不要分段|不分段|single paragraph/iu.test(manual)) rules.add('single');
  if (!manual && !rules.has('period') && ['chat', 'code'].includes(target)) rules.add('compact');
  const organize = editing === 'organize' && !rules.has('single') && !/keep line breaks/iu.test(manual);
  return { rules, target, organize };
}

// Require two independent mathematical cues in this utterance. Never learn a
// replacement, change a quoted name, or override an explicit spelling.
function technicalTerms(text, raw, local, context) {
  if (
    !raw ||
    !/[参餐][数树术述](?:模型|方程|曲线|分布|函数)/u.test(text) ||
    !/(?:数学|回归|统计|公式|似然|方程组)/u.test(raw) ||
    !/(?:代码|拟合|推导|估计|参数化|系数)/u.test(raw) ||
    /(?:食堂|餐厅|餐饮|订餐|用餐|备餐|订单|销量|餐费|菜单|就餐|餐品|吃饭|原话|原文|口令|别改|保留拼写)/u.test(
      raw,
    )
  )
    return text;
  const terms = local.vocabulary.interpret(text, context, 'dictate').dictionary;
  return mapUnprotected(text, (part) =>
    part.replace(/([\p{Script=Han}][参餐][数树术述])(模型|方程|曲线|分布|函数)/gu, (match, head, noun) => {
      if (
        !raw.includes(match) ||
        /^(?:无|非|不|零|多|少|有|单|双)/u.test(head) ||
        ['“', '「', '『', '"', '\x60'].some((q) => raw.includes(q + match) || text.includes(q + match)) ||
        terms.some((row) => row.term.includes(head) || head.includes(row.term))
      )
        return match;
      const term = parameterTerm(head);
      if (!term || local.forgottenWords?.includes(wordID(term + noun))) return match;
      return term + noun;
    }),
  );
}
// Only local formatting depends on the destination. Do not add recipients,
// greetings, conclusions or new headings. Leave quoted/code blocks intact.
function paragraphs(text, target, rules) {
  if (target === 'neutral' || target === 'code' || /`|^\s*(?:>|#)|[“”「」]/mu.test(text)) return text;
  if (target === 'email') {
    return text
      .replace(
        /^([\p{Script=Han}]{1,12}[，,]?\s*(?:您好|你好)[！!，,。])[ \t]*(?:\n(?!\n)|(?=\S))/u,
        '$1\n\n',
      )
      .replace(
        /([。！？.!?])[ \t]*(?:\n)?(?=(?:谢谢(?:您|老师)?[。！!]?|祝好[！!。]?|(?:Thanks|Best regards|Kind regards)[!,.]?)$)/iu,
        '$1\n\n',
      );
  }
  if (/^\s*(?:[-+*•]|\d+[.)、]|第[一二三四五六七八九十][，、：])/mu.test(text)) return text;
  if (target === 'chat' && text.length <= 100 && !rules.has('lines') && !rules.has('bullets')) {
    return text
      .replace(/([。！？])\n{2,}(?=\p{Script=Han})/gu, '$1')
      .replace(/([.!?])\n{2,}(?=[A-Z])/g, '$1 ');
  }
  if (
    ['assistant', 'work', 'document', 'notes'].includes(target) &&
    text.length >= 45 &&
    !text.includes('\n')
  )
    return text.replace(
      /([。！？])[ \t]*(?=(?:另外|除此之外|还有一件事|需要注意的是|还有一点|至于|最后一点)[，、：])/gu,
      '$1\n\n',
    );
  return text;
}
function layout(text, { rules, target, organize }, raw) {
  if (rules.has('space') || rules.has('join')) {
    const gap = rules.has('space') ? ' ' : '';
    text = mapUnprotected(text, (part) =>
      part.replace(/(\p{Script=Han})[ \t]*(?=[A-Za-z])|([A-Za-z])[ \t]*(?=\p{Script=Han})/gu, '$1$2' + gap),
    );
  }
  if (organize) text = paragraphs(organizeLists(text, { rules, target }, raw), target, rules);
  if (rules.has('single')) text = singleParagraph(text);
  if (!/```/.test(text)) {
    if (rules.has('lines')) text = text.replace(/^[*•-] +/gm, '');
    if ((rules.has('bullets') || target === 'notes') && !rules.has('lines'))
      text = text.replace(/^[*•] +/gm, '- ');
    if (target === 'email')
      text = text.replace(
        /^((?:Dear|Hi|Hello) [\p{L} .'-]{1,36},|[\p{Script=Han}]{0,12}(?:您好|你好)，)[ \t]*(?:\n(?!\n)|(?=\S))/iu,
        '$1\n\n',
      );
  }
  if (
    plainWords(text) === text &&
    text.length <= 80 &&
    !/^(?:[a-z]|[A-Z][a-z]{0,2})\.$/u.test(text) &&
    !/[\n\r!?！？]|`|https?:|www\.|\.\.|^\s*(?:[-*•#]|\d+\.)\s/u.test(text)
  ) {
    if (rules.has('compact') && !/[A-Z]\.[A-Z]\.|(?:Mr|Mrs|Dr|Prof|etc)\.$/.test(text))
      text = text.replace(/([^\s。.])[。.]$/u, '$1');
    if (rules.has('period') && /[\p{L}\p{N}]$/u.test(text)) text += /\p{Script=Han}/u.test(text) ? '。' : '.';
  }
  return text;
}
export function localOutput(text, context, mode, local) {
  const { raw, feedback, screen } = local;
  if (mode === 'dictate' && local.editing === 'organize' && addsList(raw, text)) text = raw;
  let corrected = spellings(text, context, mode, local, feedback);
  // A fluent rewrite may remove the only person cue or guess a different
  // recipient. Restore the supported original in that case, never append a
  // name guessed from the screen. Explicit changes of recipient still win.
  if (
    mode === 'dictate' &&
    screen?.people &&
    raw &&
    raw !== text &&
    raw.length <= 4000 &&
    !looksPrivate(raw) &&
    !/(?:不对|改为|改成|换成|别发|撤回|算了|scratch that|instead)/iu.test(raw)
  ) {
    const mentioned = new Set(plainWords(corrected).match(/[a-z0-9_]+/gi));
    const missing = personMatches(screen.people, raw).filter(([, name]) => !mentioned.has(name));
    if (missing.length) {
      const original = {};
      const checked = spellings(raw, context, mode, local, original);
      const tokens = plainWords(checked).match(/[a-z0-9_]+/gi);
      if (original.applied && missing.some(([, name]) => tokens?.includes(name))) {
        if (feedback) feedback.applied = true;
        corrected = checked;
      }
    }
  }
  if (mode !== 'dictate') return corrected;
  // A successful custom cleanup owns its layout. Local spelling, screen
  // disambiguation, list safety and technical corrections still run.
  if (local.writingApplied)
    return local.editing === 'organize' ? technicalTerms(corrected, raw, local, context) : corrected;
  const prefs = preferences(local.settings, context, local.memory, local.editing, local.legacyStyle);
  const result = layout(corrected, prefs, raw);
  return prefs.organize ? technicalTerms(result, raw, local, context) : result;
}
