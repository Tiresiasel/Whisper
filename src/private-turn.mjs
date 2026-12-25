import { looksPrivate, applyAliases } from './lexicon.mjs';
import { wordCount } from './insights.mjs';

// Only the current utterance may qualify. Never relax the checks for history,
// selections, learning, or other modes. Every mention needs a conceptual use.
const keyLogin = /\bapi[ -]?key\b(?: *的?(?:登[录陆]|认证|鉴权|接入方式)|(?:-based)? +(?:login|sign[ -]?in|authentication)\b)/giu;
const keyExplanation = /(?:登[录陆]|认证|鉴权)[,、 ]*(?:就?是|也就是|即|比如)? *\bapi[ -]?key\b *这(?:种|样的?(?:一[个种])?)(?:方式|做法|方案)/giu;
function discussesKeyLogin(speech) {
  if (typeof speech !== 'string' || /[\p{Cc}\p{Cf}]/u.test(speech)) return false;
  const text = speech.normalize('NFKC');
  const rest = text.replace(keyExplanation, '\n').replace(keyLogin, '\n');
  if (rest === text || looksPrivate(rest)) return false;
  // Reject assignments, additional key/value cues, and even short strings
  // resembling credentials that the general detector might not recognize.
  return !(
    /[:=_+/@]|\d|[a-z]{16}|[a-z]{2,}-[a-z]{3,}/iu.test(rest) ||
    /(?:值|内容|用的|我的|填[写入上]?|输入|粘贴|复制|令牌|凭据|密文) *(?:为|是|叫|[a-z])|\b(?:token|pwd|key|value|credential|paste|enter)\b/iu.test(
      rest.replace(/\bbring your own key\b/giu, ' '),
    ) ||
    /\n *(?:是|为|叫|(?!(?:and|or|for|to|in|on|as|only|instead|option|flow|screen)\b)[a-z])/iu.test(rest)
  );
}

export function speechPrivacy(mode, speech, settings) {
  if (!looksPrivate(speech)) return 'standard';
  if (
    mode === 'dictate' && settings?.cleanup === true && settings.cleanupLevel === 'organize' &&
    ['api', 'chatgpt'].includes(settings.textProvider) && discussesKeyLogin(speech)
  ) return 'transient';
  return 'local';
}

// Selection is never a provider input. A local command must cover the whole
// utterance. Anything unrecognized leaves the original selection untouched.
export function privateTurn(mode, speech, context = {}, language = 'en', settings) {
  const zh = language === 'zh';
  const answer = (text) => ({ action: 'answer', text });
  if (speechPrivacy(mode, speech, settings) === 'local')
    return mode === 'dictate'
      ? { action: 'insert', text: speech }
      : answer(zh ? '检测到敏感内容，已跳过文字处理。' : 'Sensitive speech. Skipped text processing.');
  if (mode !== 'ask' || (!context.selection && !context.hasSelection && !context.selectionTruncated))
    return null;
  const selected = context.selection;
  if (!selected?.trim() || context.selectionTruncated || selected.length > 16000 || looksPrivate(selected))
    return answer(
      zh ? '选区无法安全处理，已保留原文。' : 'Couldn’t process this selection safely. Left it unchanged.',
    );
  const command = speech
    .trim()
    .replace(/[。.!！?？]+$/u, '')
    .replace(/^(?:please\s+|请(?:帮我)?|帮我)/iu, '')
    .trim();
  const replace = (text) =>
    text?.trim() && text !== selected && text.length <= 32000 && !looksPrivate(text)
      ? { action: 'replace', text }
      : answer(zh ? '选区未改动。' : 'Selection unchanged.');
  if (
    /^(?:how many words(?: are (?:there )?in (?:this|the selection))?|word count|count(?: the)? words|(?:统计|数一下)?(?:这段(?:文字)?)?(?:有多少字|字数))$/iu.test(
      command,
    )
  ) {
    const amount = wordCount(selected);
    return answer(zh ? amount + ' 字词' : amount + (amount === 1 ? ' word' : ' words'));
  }
  const count =
    /^(?:character count|how many characters|count(?: the)? characters|字符数|统计字符数)$/iu.test(command);
  if (count) {
    const n = [...selected].length;
    return answer(zh ? n + ' 个字符' : n + (n === 1 ? ' character' : ' characters'));
  }
  const cases = command.match(
    /^(?:(?:change|convert|make|turn) (?:it |this |the selection )?(?:to |into )?|(?:把(?:这段|选中(?:的)?)(?:文字|内容)?)?(?:全部)?(?:改成|转成|转换为|改为|设为|变成))?(大写|小写|upper ?case|lower ?case|all caps|title case|首字母大写)$/iu,
  );
  if (cases) {
    if (/^(?:大写|upper|all)/iu.test(cases[1])) return replace(selected.toUpperCase());
    if (/^(?:小写|lower)/iu.test(cases[1])) return replace(selected.toLowerCase());
    return replace(selected.replace(/\b[a-z]/g, (c) => c.toUpperCase()));
  }
  if (/^(?:remove (?:extra |duplicate )spaces|去掉多余空格|合并空格)$/iu.test(command))
    return replace(selected.replace(/[ \t]{2,}/g, ' '));
  if (/^(?:remove (?:the )?line breaks|join (?:the )?lines|去掉换行|合并成一段)$/iu.test(command))
    return replace(selected.replace(/[ \t]*\r?\n\s*/g, ' '));
  if (
    /^(?:make (?:it |this )?a (?:bulleted |bullet )?list|add bullet points|改成列表|改为列表|加上项目符号)$/iu.test(
      command,
    )
  )
    return replace(selected.replace(/^(?![-*•] |\d+[.)] )(?=\S)/gm, '- '));
  const single = command.replace(
    / in the selected (?:sentence|text|passage)(?:[. ,]+keep everything else (?:exactly )?the same)?$/iu,
    '',
  );
  const edit =
    single.match(/^replace [“"]?(.{1,80}?)[”"]? with [“"]?(.{1,120}?)[”"]?$/iu) ||
    single.match(
      /^(?:把|将)[ \t]*[“「"]?(.{1,80}?)[”」"]?[ \t]*(?:替换成|替换为|换成|改成|改为)[ \t]*[“「"]?(.{1,120}?)[”」"]?$/u,
    );
  if (edit && !/[?？]/u.test(speech)) {
    const from = edit[1].trim(),
      to = edit[2].trim();
    // Treat only a simple literal replacement as an instruction. Do not append a
    // qualification, a second action or an expression of uncertainty to the text.
    const literal = /^[\p{L}\p{M}\p{N}_’'-]+(?:[ \t]+[\p{L}\p{M}\p{N}_’'-]+){0,4}$/u;
    const ambiguous =
      /\b(?:and|then|also|please|unless|except|but|or|if|not|no|never|only|maybe|actually|possibly|without|with|don't|don’t|instead|after|before|replace|when|cancel|wait|keep)\b|然后|并且|而且|之后|或[者是]?|还是|再|但|不|别|取消|如果|可能|暂时|等一|算了|是否|可以吗|先[停等缓]|替换|换成|改成|改为|顺便|以及|接着|同时|除外|除了|保留|能否|要不要/iu;
    if (
      literal.test(from) &&
      literal.test(to) &&
      !ambiguous.test(from) &&
      !ambiguous.test(to) &&
      selected.split(from).length <= 100
    )
      return replace(applyAliases(selected, [{ term: to, aliases: [from] }]));
  }
  return answer(
    zh
      ? '选中文字仅在本机处理。可尝试“改成大写”“统计字数”或“把 A 换成 B”。'
      : 'Selections stay on this Mac. Try “Make it uppercase”, “Count words” or “Replace A with B”.',
  );
}
